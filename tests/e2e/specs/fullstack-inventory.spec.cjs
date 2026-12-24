const { test, expect } = require("@playwright/test");
const {
  runtime,
  execPsql,
  loginAdminOverHttps,
  loginSalesOverHttps,
  openAdminOrderByCode,
  adminOrderHeader,
  placeStoreOrder,
  chooseOption,
  confirmAndShip,
  recordStep
} = require("../lib/spec-helpers.cjs");

const products = runtime.inventoryProducts;

/** `on_hand:reserved:avg_cost_vnd` straight from PostgreSQL; an untouched variant has no row. */
const stockOf = (product) =>
  execPsql(
    `SELECT on_hand || ':' || reserved || ':' || coalesce(avg_cost_vnd::text, '-')
     FROM inventory.stock_levels WHERE variant_id = :'variant'::uuid;`,
    { variant: product.variantId }
  ) || "none";

/** `type:quantity:on_hand_after` of every ledger line, oldest first. */
const ledgerOf = (product) =>
  execPsql(
    `SELECT movement_type || ':' || quantity || ':' || on_hand_after
     FROM inventory.stock_movements WHERE variant_id = :'variant'::uuid ORDER BY id;`,
    { variant: product.variantId }
  )
    .split("\n")
    .filter(Boolean);

const toast = (page, text) => page.getByText(text).first();

async function chooseVariant(page, openButton, product) {
  await page.getByRole("button", { name: openButton }).first().click();
  const picker = page.getByRole("dialog");
  await picker.getByLabel("Tìm theo SKU hoặc tên sản phẩm").fill(product.sku);
  return picker;
}

async function createReceipt(page, product, quantity, cost) {
  await page.goto(`${runtime.adminOrigin}/inventory/receipts/new`);
  const picker = await chooseVariant(page, "Chọn biến thể nhập kho", product);
  await picker.getByRole("checkbox", { name: `Chọn ${product.sku}` }).check();
  await picker.getByRole("button", { name: "Thêm 1 biến thể" }).click();
  await page.getByLabel("Nhà cung cấp").fill("Xưởng Kho E2E");
  await page.locator(`#qty-${product.variantId}`).fill(quantity);
  await page.locator(`#cost-${product.variantId}`).fill(cost);
  await page.getByRole("button", { name: "Tạo phiếu nhập nháp" }).click();
  await expect(page).toHaveURL(/\/inventory\/receipts\/[0-9a-f-]{36}$/);
}

async function postReceipt(page) {
  await page.getByRole("button", { name: "Chốt phiếu nhập", exact: true }).click();
  await page.getByRole("button", { name: "Xác nhận chốt phiếu" }).click();
}

async function adjust(page, product, { kind, direction, quantity, reason, loseAnswer = false }) {
  await page.goto(`${runtime.adminOrigin}/inventory/adjustments`);
  const picker = await chooseVariant(page, "Chọn biến thể", product);
  await expect(picker.getByRole("button", { name: "Chọn", exact: true })).toHaveCount(1);
  await picker.getByRole("button", { name: "Chọn", exact: true }).click();
  if (kind) await chooseOption(page, "Loại nghiệp vụ", kind);
  if (direction) await chooseOption(page, "Chiều điều chỉnh", direction);
  await page.getByLabel("Số lượng (nguyên dương)").fill(quantity);
  await page.getByLabel("Lý do điều chỉnh (tối thiểu 3 ký tự)").fill(reason);
  if (loseAnswer) await loseNextAnswer(page, "/adjustments");
  await page.getByRole("button", { name: "Lưu điều chỉnh" }).click();
}

async function count(page, product, quantity) {
  const picker = await chooseVariant(page, "Chọn biến thể", product);
  await expect(picker.getByRole("button", { name: "Chọn", exact: true })).toHaveCount(1);
  await picker.getByRole("button", { name: "Chọn", exact: true }).click();
  await page.getByLabel("Số đếm thực tế (nguyên ≥ 0)").fill(quantity);
  await page.getByRole("button", { name: "Lưu số đếm" }).click();
}

/** The one receipt line of a stock ledger; returned goods have a similar name. */
const receiptRow = (page) => page.getByRole("row").filter({ has: page.getByText("Nhập kho", { exact: true }) });

/** One line of the operating cost breakdown in this month's profit report, as the owner reads it. */
async function profitLine(page, label) {
  await page.goto(`${runtime.adminOrigin}/finance`);
  await page.getByRole("button", { name: /Chi tiết cấu phần Chi phí vận hành/ }).click();
  return page.locator("#pnl-operating-breakdown-body dl > div").filter({ hasText: label });
}

/** Lets the server finish the next matching request, then hides its answer from the page, once. */
async function loseNextAnswer(page, urlPart) {
  await page.evaluate((part) => {
    const send = window.fetch;
    window.fetch = async (...args) => {
      const answer = await send(...args);
      const { pathname } = new URL(answer.url);
      if (!pathname.startsWith("/api/v1/admin/") || !pathname.endsWith(part)) return answer;
      window.fetch = send;
      throw new TypeError("Failed to fetch");
    };
  }, urlPart);
}

test.describe.serial("Warehouse full-stack E2E (Admin UI -> API -> PostgreSQL)", () => {
  /** @type {import('@playwright/test').BrowserContext} */
  let ownerContext;
  /** @type {import('@playwright/test').Page} */
  let owner;
  /** @type {import('@playwright/test').BrowserContext} */
  let salesContext;
  /** @type {import('@playwright/test').Page} */
  let sales;
  const problems = [];

  test.beforeAll(async ({ browser }) => {
    ownerContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    salesContext = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    owner = await ownerContext.newPage();
    sales = await salesContext.newPage();
    for (const page of [owner, sales]) {
      page.on("pageerror", (error) => problems.push(`${page.url()} ${error.message}`));
      page.on("response", (response) => {
        if (response.status() >= 500) problems.push(`${response.status()} ${response.url()}`);
      });
    }
    await loginAdminOverHttps(owner);
    await loginSalesOverHttps(sales);
  });

  test.afterAll(async () => {
    await ownerContext?.close();
    await salesContext?.close();
  });

  test("Receipts: two receipts give the weighted cost, and a lost answer never posts twice (AC-P1-04)", async ({ page }) => {
    const product = products.receipt;
    await page.goto(`${runtime.shopOrigin}/san-pham/${product.slug}`);
    await expect(page.getByTestId("pdp-availability")).not.toContainText("Còn hàng");

    await createReceipt(owner, product, "10", "100.000");
    expect(stockOf(product)).toBe("none");
    await postReceipt(owner);
    await expect(toast(owner, "Đã chốt phiếu nhập")).toBeVisible();
    expect(stockOf(product)).toBe("10:0:100000");

    await createReceipt(owner, product, "99", "1.000");
    await owner.getByRole("button", { name: "Hủy phiếu nháp" }).click();
    await owner.getByRole("button", { name: "Xác nhận hủy phiếu" }).click();
    await expect(toast(owner, "Đã hủy phiếu nhập nháp")).toBeVisible();
    await expect(owner.getByRole("button", { name: "Chốt phiếu nhập", exact: true })).toHaveCount(0);

    await createReceipt(owner, product, "10", "130.000");
    await loseNextAnswer(owner, "/post");
    await postReceipt(owner);
    await expect(toast(owner, "Thao tác phiếu nhập thất bại")).toBeVisible();
    await postReceipt(owner);
    await expect(toast(owner, "Đã chốt phiếu nhập")).toBeVisible();
    await expect(owner.getByText("Chốt lúc")).toBeVisible();
    await expect(owner.getByRole("button", { name: "Chốt phiếu nhập", exact: true })).toHaveCount(0);
    expect(stockOf(product)).toBe("20:0:115000");
    expect(ledgerOf(product)).toEqual(["receipt:10:10", "receipt:10:20"]);

    await owner.goto(`${runtime.adminOrigin}/inventory`);
    await owner.getByRole("searchbox").first().fill(product.sku);
    const row = owner.getByRole("row").filter({ hasText: product.sku });
    await expect(row).toContainText("20");
    await expect(row).toContainText("115.000");

    await expect(async () => {
      await page.goto(`${runtime.shopOrigin}/san-pham/${product.slug}`);
      await expect(page.getByTestId("pdp-availability")).toContainText("Còn hàng", { timeout: 1_000 });
    }).toPass({ timeout: 25_000 });
  });

  test("Adjustments: decrease, damage and increase land in the ledger; a lost answer is repeated once", async () => {
    const product = products.receipt;
    await adjust(owner, product, { quantity: "2", reason: "Đếm thiếu hai chiếc" });
    await expect(toast(owner, "Đã ghi nhận điều chỉnh kho")).toBeVisible();
    await adjust(owner, product, { kind: "Vỡ / hỏng trong kho", quantity: "1", reason: "Vỡ khi xếp kệ" });
    await expect(toast(owner, "Đã ghi nhận điều chỉnh kho")).toBeVisible();

    await adjust(owner, product, { direction: "Tăng tồn kho (+)", quantity: "3", reason: "Tìm thấy ba chiếc", loseAnswer: true });
    await owner.getByRole("button", { name: "Thử lại yêu cầu cũ" }).click();
    await expect(toast(owner, "Đã ghi nhận điều chỉnh kho")).toBeVisible();

    await adjust(owner, product, { quantity: "21", reason: "Giảm quá số tồn" });
    await expect(toast(owner, "Không thể lưu điều chỉnh kho")).toBeVisible();

    expect(stockOf(product)).toBe("20:0:115000");
    expect(ledgerOf(product).slice(2)).toEqual(["adjustment:-2:18", "damage:-1:17", "adjustment:3:20"]);

    await owner.goto(`${runtime.adminOrigin}/inventory/${product.variantId}/movements`);
    await expect(owner.getByText("Vỡ khi xếp kệ").first()).toBeVisible();
    await expect(owner.getByText("Tìm thấy ba chiếc")).toHaveCount(1);
  });

  test("One-of-a-kind goods never go above one piece (BR-INV-09)", async () => {
    const product = products.unique;
    await createReceipt(owner, product, "2", "500.000");
    await postReceipt(owner);
    await expect(toast(owner, "Thao tác phiếu nhập thất bại")).toBeVisible();
    await expect(owner.locator("li").filter({ hasText: product.sku }).getByRole("alert")).toContainText(/độc bản/i);
    expect(stockOf(product)).toBe("none");

    await owner.locator(`#qty-${product.variantId}`).fill("1");
    await owner.getByRole("button", { name: "Lưu bản nháp" }).click();
    await expect(toast(owner, "Đã lưu bản nháp phiếu nhập")).toBeVisible();
    await postReceipt(owner);
    await expect(toast(owner, "Đã chốt phiếu nhập")).toBeVisible();
    await adjust(owner, product, { direction: "Tăng tồn kho (+)", quantity: "1", reason: "Thử tăng hàng độc bản" });
    await expect(toast(owner, "Không thể lưu điều chỉnh kho")).toBeVisible();
    expect(stockOf(product)).toBe("1:0:500000");
  });

  test("Opening stock: the dry run writes nothing, bad rows are explained, and a file applies once (BR-INV-06)", async () => {
    const product = products.opening;
    const csv = (rows) => ({
      name: "ton-dau-ky.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(["sku,quantity,unit_cost_vnd", ...rows].join("\n"), "utf8")
    });
    const file = owner.getByLabel("Tệp tồn đầu kỳ (.csv, .xlsx)");
    const apply = owner.getByRole("button", { name: "Áp dụng nhập tồn đầu kỳ" });
    await owner.goto(`${runtime.adminOrigin}/inventory/opening-import`);
    await file.setInputFiles(csv([`${product.sku},7,200000`, "KHONG-CO-01,1,1000", `${products.receipt.sku},5,1000`]));
    await owner.getByRole("button", { name: "Chạy thử", exact: true }).click();
    await expect(toast(owner, "Chạy thử hoàn tất với dòng lỗi")).toBeVisible();
    await expect(owner.getByText("Không tìm thấy SKU.").first()).toBeVisible();
    await expect(owner.getByText("SKU đã có biến động kho.").first()).toBeVisible();
    await expect(apply).toBeDisabled();

    await file.setInputFiles(csv([`${product.sku},7,200000`]));
    await owner.getByRole("button", { name: "Chạy thử", exact: true }).click();
    await expect(apply).toBeEnabled();
    expect(stockOf(product)).toBe("none");
    await apply.click();
    await owner.getByRole("dialog").getByRole("button", { name: /áp dụng/i }).click();
    await expect(toast(owner, "Đã áp dụng nhập tồn đầu kỳ")).toBeVisible();
    expect(stockOf(product)).toBe("7:0:200000");

    await file.setInputFiles(csv([`${product.sku},7,200000`]));
    await owner.getByRole("button", { name: "Chạy thử", exact: true }).click();
    await expect(owner.getByText("SKU đã có biến động kho.").first()).toBeVisible();
    expect(ledgerOf(product)).toEqual(["opening:7:7"]);
  });

  test("Stocktake: two people count together, stock moves meanwhile, and approval applies the difference once (BR-INV-10)", async () => {
    const [first, second] = [products.count, products.opening];
    await createReceipt(owner, first, "10", "300.000");
    await postReceipt(owner);
    await expect(toast(owner, "Đã chốt phiếu nhập")).toBeVisible();

    await owner.goto(`${runtime.adminOrigin}/inventory/stocktakes`);
    await owner.getByRole("button", { name: "Tạo phiên kiểm kê" }).click();
    await owner.getByRole("dialog").getByLabel("Ghi chú phiên kiểm kê (tùy chọn)").fill("Kiểm kê hai người");
    await owner.getByRole("dialog").getByRole("button", { name: /^Tạo phiên/ }).click();
    await expect(owner).toHaveURL(/\/inventory\/stocktakes\/[0-9a-f-]{36}$/);
    await sales.goto(owner.url());
    await expect(sales.getByRole("heading", { level: 1 })).toContainText("Phiên kiểm kê");

    await count(owner, first, "9");
    await expect(toast(owner, "Đã lưu số đếm kiểm kê.")).toBeVisible();
    // The other person's page is now behind; their own count must still be saved, beside the first one.
    await count(sales, second, "9");
    await expect(toast(sales, "Đã lưu số đếm kiểm kê.")).toBeVisible();
    await expect(sales.getByRole("row").filter({ hasText: first.sku })).toContainText("-1");
    await expect(sales.getByRole("row").filter({ hasText: second.sku })).toContainText("+2");

    // Correcting one's own count from the page that is now behind is not a conflict either.
    await owner.getByRole("row").filter({ hasText: first.sku }).getByRole("button", { name: /Đếm lại/ }).click();
    await owner.getByLabel("Số đếm thực tế (nguyên ≥ 0)").fill("8");
    await owner.getByRole("button", { name: "Lưu số đếm" }).click();
    await expect(owner.getByRole("row").filter({ hasText: first.sku })).toContainText("-2");
    await expect(owner.getByRole("row").filter({ hasText: second.sku })).toContainText("+2");

    // Goods leave after the count: the difference applies to the current balance.
    await adjust(sales, first, { quantity: "3", reason: "Xuất mẫu sau khi đếm" });
    await expect(toast(sales, "Đã ghi nhận điều chỉnh kho")).toBeVisible();

    await owner.reload();
    await owner.getByRole("button", { name: "Gửi duyệt" }).click();
    await owner.getByRole("button", { name: "Xác nhận gửi duyệt" }).click();
    await expect(toast(owner, "Đã gửi duyệt phiên kiểm kê")).toBeVisible();
    await sales.goto(owner.url());
    await expect(sales.getByText("inventory.approve")).toBeVisible();
    await expect(sales.getByRole("button", { name: "Duyệt kiểm kê" })).toHaveCount(0);

    await loseNextAnswer(owner, "/approve");
    await owner.getByRole("button", { name: "Duyệt kiểm kê" }).click();
    await owner.getByRole("button", { name: "Xác nhận duyệt kiểm kê" }).click();
    await expect(toast(owner, "Không thể duyệt phiên kiểm kê")).toBeVisible();
    await owner.reload();
    await expect(owner.getByText("Đã duyệt").first()).toBeVisible();
    expect(stockOf(first)).toBe("5:0:300000");
    expect(ledgerOf(first)).toEqual(["receipt:10:10", "adjustment:-3:7", "stocktake:-2:5"]);
    expect(ledgerOf(second)).toEqual(["opening:7:7", "stocktake:2:9"]);
  });

  test("Orders: reserved goods are protected, shipping takes them out, and a failed delivery brings them back", async ({ page }) => {
    const product = products.count;
    const orderCode = await placeStoreOrder(page, {
      productSlug: product.slug,
      contactName: "Nguyễn Văn Kho",
      contactPhone: "0901234571",
      contactEmail: "kho-buyer@teapremium.local",
      addressLine: "20 Lê Lợi, Quận 1",
      paymentMethod: "cod"
    });
    expect(stockOf(product)).toBe("5:1:300000");
    await adjust(owner, product, { quantity: "5", reason: "Thử giảm cả hàng đang giữ" });
    await expect(toast(owner, "Không thể lưu điều chỉnh kho")).toBeVisible();

    await openAdminOrderByCode(owner, orderCode);
    await owner.getByRole("button", { name: "Xác nhận đơn" }).click();
    const confirm = owner.getByRole("dialog", { name: "Xác nhận đơn hàng" });
    await confirm.getByRole("button", { name: "Xác nhận", exact: true }).click();
    await expect(confirm.getByRole("alert")).toContainText("Đã gọi xác nhận với khách");

    await confirmAndShip(owner, orderCode);
    // Goods leave the balance as soon as the shipment exists, not at pick-up.
    await expect.poll(() => stockOf(product)).toBe("4:0:300000");
    const shipments = owner.locator("#order-shipments");
    await recordStep(owner, "Đã lấy hàng", "Lưu trạng thái vận đơn");
    expect(stockOf(product)).toBe("4:0:300000");
    await recordStep(owner, "Giao thất bại", "Lưu trạng thái vận đơn", { label: "Lý do giao thất bại", text: "Khách không nghe máy" });
    await recordStep(owner, null, "Xác nhận hàng đã về kho");
    await expect(shipments.getByText("Đã nhận hàng hoàn", { exact: true })).toBeVisible();
    expect(stockOf(product)).toBe("5:0:300000");
    expect(ledgerOf(product).slice(3)).toEqual(["sale:-1:4", "return_restock:1:5"]);

    await owner.goto(`${runtime.adminOrigin}/inventory/${product.variantId}/movements`);
    await owner.getByRole("row").filter({ hasText: "Bán hàng" }).getByRole("link", { name: "Đơn hàng" }).click();
    await expect(owner.getByRole("heading", { level: 1, name: orderCode })).toBeVisible();
  });

  test("Cost correction: the average follows the right cost, goods already gone go to this month's costs (BR-INV-14)", async () => {
    const product = products.count;
    const ledger = ledgerOf(product);
    await owner.goto(`${runtime.adminOrigin}/inventory/${product.variantId}/movements`);
    await receiptRow(owner).click({ button: "right" });
    await owner.getByRole("menuitem", { name: "Sửa giá vốn" }).click();
    const dialog = owner.getByRole("dialog", { name: "Sửa giá vốn đã nhập" });
    await dialog.getByLabel("Giá vốn đúng (VND)").fill("330.000");
    await dialog.getByRole("button", { name: "Tính thử" }).click();
    // Three samples and two missing pieces left the shop; the sold piece came back.
    const figures = dialog.getByRole("region", { name: "Kết quả tính thử" });
    await expect(figures).toContainText("330.000 đ");
    await expect(figures).toContainText("150.000 đ");
    expect(stockOf(product)).toBe("5:0:300000");

    await dialog.getByLabel("Lý do sửa").fill("Nhập nhầm giá trên hóa đơn");
    await loseNextAnswer(owner, "/cost-corrections");
    await dialog.getByRole("button", { name: "Ghi giá vốn mới" }).click();
    await expect(dialog.getByText(/giá vốn chỉ được sửa một lần/)).toBeVisible();
    await dialog.getByRole("button", { name: "Thử lại yêu cầu cũ" }).click();
    await expect(toast(owner, "Đã sửa giá vốn")).toBeVisible();
    await expect(receiptRow(owner)).toContainText("Đã sửa: 330.000 đ");

    expect(stockOf(product)).toBe("5:0:330000");
    expect(ledgerOf(product)).toEqual(ledger);
    expect(
      execPsql(
        `SELECT old_unit_cost_vnd || ':' || new_unit_cost_vnd || ':' || expensed_vnd
         FROM inventory.cost_corrections WHERE variant_id = :'variant'::uuid;`,
        { variant: product.variantId }
      )
    ).toBe("300000:330000:150000");
    await expect(await profitLine(owner, "Sửa giá vốn (phần hàng đã xuất kho)")).toContainText("150.000");
  });

  test("Lost parcel: its cost enters the report without touching stock, and leaves it when the goods turn up (BR-SHP-06)", async ({ page }) => {
    const product = products.count;
    const orderCode = await placeStoreOrder(page, {
      productSlug: product.slug,
      contactName: "Trần Thị Kho",
      contactPhone: "0901234572",
      contactEmail: "kho-buyer-2@teapremium.local",
      addressLine: "22 Lê Lợi, Quận 1",
      paymentMethod: "cod"
    });
    await confirmAndShip(owner, orderCode);
    await expect.poll(() => stockOf(product)).toBe("4:0:330000");
    await recordStep(owner, "Giao thất bại", "Lưu trạng thái vận đơn", { label: "Lý do giao thất bại", text: "Kho hãng không tìm thấy kiện" });
    await recordStep(owner, "Mất hàng", "Ghi nhận mất hàng", { label: "Lý do mất hàng", text: "Hãng xác nhận thất lạc" });
    const shipments = owner.locator("#order-shipments");
    await expect(shipments.getByText("Mất hàng", { exact: true }).first()).toBeVisible();
    await expect(adminOrderHeader(owner, orderCode)).toContainText("Giao thất bại");
    const ledger = ledgerOf(product);
    expect(ledger.at(-1)).toBe("sale:-1:4");
    expect(stockOf(product)).toBe("4:0:330000");
    await expect(await profitLine(owner, "Hàng mất khi giao")).toContainText("330.000");

    await openAdminOrderByCode(owner, orderCode);
    await recordStep(owner, null, "Xác nhận hàng đã về kho");
    await expect(shipments.getByText("Đã nhận hàng hoàn", { exact: true })).toBeVisible();
    expect(stockOf(product)).toBe("5:0:330000");
    expect(ledgerOf(product)).toEqual([...ledger, "return_restock:1:5"]);
    await expect(await profitLine(owner, "Hàng mất khi giao")).not.toContainText("330.000");
  });

  test("Sales staff never see costs or the owner's tools", async () => {
    await sales.goto(`${runtime.adminOrigin}/inventory`);
    await expect(sales.getByRole("row").filter({ hasText: products.receipt.sku })).toBeVisible();
    await expect(sales.getByText("Giá vốn BQ")).toHaveCount(0);
    await expect(sales.getByRole("link", { name: "Tồn đầu kỳ" })).toHaveCount(0);
    await sales.goto(`${runtime.adminOrigin}/inventory/${products.count.variantId}/movements`);
    await receiptRow(sales).click({ button: "right" });
    await expect(sales.getByRole("menuitem", { name: /Sao chép mã bút toán/ })).toBeVisible();
    await expect(sales.getByRole("menuitem", { name: "Sửa giá vốn" })).toHaveCount(0);
    await expect(sales.getByText("Đã sửa:")).toHaveCount(0);
    await sales.keyboard.press("Escape");
    await sales.goto(`${runtime.adminOrigin}/inventory/opening-import`);
    await expect(sales.getByLabel("Tệp tồn đầu kỳ (.csv, .xlsx)")).toHaveCount(0);
  });

  test("The books balance: every ledger sums to its stock and reservations match (BR-INV-13)", async () => {
    expect(
      execPsql(`SELECT s.variant_id FROM inventory.stock_levels s
        WHERE s.on_hand <> (SELECT coalesce(sum(m.quantity), 0) FROM inventory.stock_movements m WHERE m.variant_id = s.variant_id)
           OR s.reserved <> (SELECT coalesce(sum(r.quantity), 0) FROM inventory.reservations r WHERE r.variant_id = s.variant_id AND r.status = 'active');`)
    ).toBe("");
    expect(problems).toEqual([]);
  });
});
