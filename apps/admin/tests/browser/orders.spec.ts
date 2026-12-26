import { expect, test, type Page } from "@playwright/test";
import { watchContentSecurityPolicy } from "./csp-helpers";
import AxeBuilder from "@axe-core/playwright";
import { address, customerId, evidenceId, evidencePng, name, nextId, orderId, owner, payment, paymentIds, phone, readOnly,
  returnData, returnId, root, setup, shipment, shipmentId, time, uuid, variantId } from "./orders-fixture";
import { closeModal, clickSegmentedTab, getModal, selectCustomOption, slowNavigation } from "./ui-helpers";

async function selectDateTime(page: Page, label: string, isoDateTime: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(isoDateTime);
  if (!match) throw new Error(`Invalid ISO datetime: ${isoDateTime}`);
  const [, yyyy, mm, dd, hh, min] = match;
  const year = Number(yyyy);
  const month = Number(mm);

  const trigger = page.getByRole("combobox", { name: label });
  await expect(trigger).toBeVisible();
  await expect(trigger).toBeEnabled();
  await trigger.click();

  const dialogId = await trigger.getAttribute("aria-controls");
  const dialog = dialogId
    ? page.locator(`[id="${dialogId}"]`)
    : page.locator('[data-ui-picker-content="true"]').last();
  await expect(dialog).toBeVisible();

  await dialog.getByRole("button", { name: /^Chọn nhanh tháng và năm/ }).click();
  const yearSwitch = dialog.getByRole("button", { name: "Chọn nhanh năm" });
  if ((await yearSwitch.innerText()).trim() !== `Năm ${year}`) {
    await yearSwitch.click();
    while ((await dialog.getByRole("button", { name: String(year), exact: true }).count()) === 0) {
      const rangeText = (await dialog.getByRole("button", { name: "Quay lại chọn tháng" }).innerText()).trim();
      const decadeStart = Number.parseInt(rangeText, 10);
      if (year < decadeStart) {
        await dialog.getByRole("button", { name: "Thập kỷ trước" }).click();
      } else {
        await dialog.getByRole("button", { name: "Thập kỷ sau" }).click();
      }
    }
    await dialog.getByRole("button", { name: String(year), exact: true }).click();
  }
  await dialog.getByRole("button", { name: `Thg ${month}`, exact: true }).click();
  await dialog.getByRole("button", { name: `${dd}/${mm}/${yyyy}`, exact: true }).click();

  await dialog.getByRole("textbox", { name: "Giờ", exact: true }).fill(hh);
  await dialog.getByRole("textbox", { name: "Phút", exact: true }).fill(min);
  await dialog.getByRole("button", { name: "Xong", exact: true }).click();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toContainText(`${dd}/${mm}/${yyyy} ${hh}:${min}`);
}

async function fillOrder(page: Page) {
  await page.getByRole("searchbox", { name: "Tìm sản phẩm theo tên hoặc SKU" }).fill("Trà");
  await page.getByRole("button", { name: /Trà sen · 100 g/ }).click();
  await page.getByLabel("Tên người nhận").fill(name);
  await page.getByLabel("Số điện thoại nhận hàng").fill(phone);
  await selectCustomOption(page, "Tỉnh hoặc thành phố", { value: "01" });
  await selectCustomOption(page, "Phường hoặc xã", { value: "00001" }, { exact: true });
  await page.getByLabel("Địa chỉ giao hàng").fill(address);
}

test("list uses private POST search, structured GET, filters, pagination and shipment disclosure", async ({ page }) => {
  const fixture = await setup(page, { order: { shipments: [shipment], status: "shipping" } });
  await page.goto("/");
  await page.getByRole("link", { name: "Đơn hàng Tạo đơn, giao hàng và đối soát" }).click();
  await expect(page.getByRole("link", { name: "DH-001" })).toBeVisible();
  const preview = page.getByRole("button", { name: "Vận đơn", exact: true });
  await preview.click();
  const shipmentDialog = page.getByRole("dialog", { name: "Thông tin vận đơn" });
  await expect(shipmentDialog.getByText("Hãng A", { exact: true })).toBeVisible();
  await expect(shipmentDialog.getByText("Đã tạo vận đơn", { exact: true })).toBeVisible();
  await preview.click();
  await expect(shipmentDialog).toBeHidden();
  await preview.click();
  await expect(shipmentDialog.getByText("Hãng A", { exact: true })).toBeVisible();
  await expect(shipmentDialog.getByText("Đã tạo vận đơn", { exact: true })).toBeVisible();
  expect(fixture.attempts(root + "/orders/" + orderId, "GET")).toHaveLength(1);
  await preview.click();
  await expect(shipmentDialog).toBeHidden();
  await page.getByRole("button", { name: "Đang giao" }).click();
  const privateTerm = "Tên riêng kiểm thử";
  await page.getByRole("searchbox").fill(privateTerm);
  await expect.poll(() => fixture.attempts(root + "/orders/search", "POST").length).toBe(1);
  expect(fixture.attempts(root + "/orders/search", "POST")[0]).toMatchObject({
    search: "", csrf: "test-csrf", body: { q: privateTerm, status: "shipping", page: 1 }
  });
  await page.getByRole("button", { name: "Trang sau" }).click();
  await expect(page.getByRole("link", { name: "DH-002" })).toBeVisible();
  expect(fixture.attempts(root + "/orders/search", "POST").at(-1)?.body.page).toBe(2);
  await page.getByRole("button", { name: "Xóa từ khóa tìm kiếm" }).click();
  await expect(page.getByRole("link", { name: "DH-001" })).toBeVisible();
  expect(fixture.attempts(root + "/orders", "GET").every(call => !new URLSearchParams(call.search).has("q"))).toBe(true);
  // The status filter is in the address, the search term is not.
  expect(new URL(page.url()).search).toBe("?status=shipping");
  const storage = await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]));
  expect(storage).not.toContain(privateTerm);
});

test("mobile selects existing customer and retries creation with unchanged key and body", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const fixture = await setup(page, { createFailure: "lost" });
  await page.goto("/orders/new");
  await page.getByRole("searchbox", { name: "Tìm khách theo số điện thoại hoặc tên" }).fill(phone);
  await page.getByRole("button", { name: name + " · " + phone }).click();
  await fillOrder(page);
  expect(await page.locator("body").evaluate(node => node.scrollWidth)).toBeLessThanOrEqual(390);
  const axe = await new AxeBuilder({ page }).include("#main-content").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(axe.violations).toEqual([]);
  await page.getByRole("button", { name: "Tạo đơn", exact: true }).click();
  await expect(page.getByRole("button", { name: "Thử lại yêu cầu cũ" })).toBeVisible();
  await expect(page.getByLabel("Địa chỉ giao hàng")).toHaveValue(address);
  await expect(page.getByLabel("Địa chỉ giao hàng")).toBeDisabled();
  await page.getByRole("link", { name: "Về danh sách đơn" }).click();
  await page.getByRole("link", { name: "Tạo đơn hàng" }).click();
  await expect(page.getByRole("button", { name: "Tạo đơn", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Thử lại yêu cầu cũ" })).toBeVisible();
  expect(fixture.attempts(root + "/orders", "POST")).toHaveLength(1);
  await page.getByRole("button", { name: "Thử lại yêu cầu cũ" }).click();
  await expect(page).toHaveURL("/orders/" + nextId);
  const [first, second] = fixture.attempts(root + "/orders", "POST");
  expect(first.key).toMatch(/^[0-9a-f-]{36}$/);
  expect(first.mode).toBeUndefined();
  expect(second).toEqual({ ...first, mode: "replay-only" });
  expect(first.body).toMatchObject({ customerId, lines: [{ variantId, quantity: 1 }] });
  expect(fixture.attempts(root + "/customers/search", "POST")[0]).toMatchObject({ search: "", csrf: "test-csrf", body: { q: phone } });
  expect(fixture.calls.some(call => /\/products\/.*\/variants/.test(call.path))).toBe(false);
  await expect(page.getByText(/Đã tạo đơn DH-002/)).toBeVisible();
});

test("ward follows the province, is required, and can be typed when it is not listed", async ({ page }) => {
  const fixture = await setup(page);
  await page.goto("/orders/new");
  await page.getByRole("button", { name: "Khách mới" }).click();
  await page.getByLabel("Họ tên khách mới").fill(name);
  await page.getByLabel("Số điện thoại khách mới").fill(phone);
  const wardTrigger = page.getByRole("combobox", { name: "Phường hoặc xã", exact: true });
  const typedWard = page.getByLabel("Tên phường hoặc xã");
  await expect(wardTrigger).toBeDisabled();
  await expect(wardTrigger).toHaveText("Chọn tỉnh hoặc thành phố trước");
  await expect(typedWard).toHaveCount(0);

  await page.getByRole("searchbox", { name: "Tìm sản phẩm theo tên hoặc SKU" }).fill("Trà");
  await page.getByRole("button", { name: /Trà sen · 100 g/ }).click();
  await page.getByLabel("Tên người nhận").fill(name);
  await page.getByLabel("Số điện thoại nhận hàng").fill(phone);
  await page.getByLabel("Địa chỉ giao hàng").fill(address);
  await selectCustomOption(page, "Tỉnh hoặc thành phố", { value: "01" });
  await expect(wardTrigger).toBeEnabled();
  await expect(wardTrigger).toHaveText("Chọn phường hoặc xã");
  await expect(typedWard).toHaveCount(0);

  const submit = page.getByRole("button", { name: "Tạo đơn", exact: true });
  await submit.click();
  await expect(page.getByText("Chọn phường hoặc xã.")).toBeVisible();
  expect(fixture.attempts(root + "/orders", "POST")).toHaveLength(0);

  await selectCustomOption(page, "Phường hoặc xã", { value: "manual" }, { exact: true });
  await typedWard.fill("Phường Mới");
  await submit.click();
  await expect(page).toHaveURL("/orders/" + nextId);
  const [created] = fixture.attempts(root + "/orders", "POST");
  expect(created.body.shipping).toMatchObject({ provinceCode: "01", wardCode: null, wardNameText: "Phường Mới" });
});

test("new customer preserves draft on a definite rejection and uses a new key on correction", async ({ page }) => {
  const fixture = await setup(page, { createFailure: "rejected" });
  await page.goto("/orders/new");
  await page.getByRole("button", { name: "Khách mới" }).click();
  await page.getByLabel("Họ tên khách mới").fill(name);
  await page.getByLabel("Số điện thoại khách mới").fill(phone);
  await fillOrder(page);
  await page.getByLabel("Giảm giá (₫)").fill("22500");
  await page.getByLabel("Lý do giảm giá").fill("Khách sỉ");
  await page.getByRole("button", { name: "Tạo đơn", exact: true }).click();
  await expect(page.getByText("Mức giảm này cần chủ shop duyệt.")).toBeVisible();
  await expect(page.getByLabel("Họ tên khách mới")).toHaveValue(name);
  await expect(page.getByLabel("Địa chỉ giao hàng")).toHaveValue(address);
  await expect(page.getByRole("checkbox", { name: "Nhập đơn lịch sử đã giao" })).toHaveCount(0);
  await page.getByLabel("Giảm giá (₫)").fill("5000");
  await page.getByRole("button", { name: "Tạo đơn", exact: true }).click();
  await expect(page).toHaveURL("/orders/" + nextId);
  const [first, second] = fixture.attempts(root + "/orders", "POST");
  expect(second.key).not.toBe(first.key);
  expect(second.body).toMatchObject({ discountVnd: 5000, newCustomer: { fullName: name, phone } });
  expect(second.body.customerId).toBeUndefined();
});

test("editing an order shows agreed prices and resends an approved special price unchanged", async ({ page }) => {
  const line = { id: uuid(301), variantId, productId: uuid(4), sku: "TRA-01", productName: "Trà sen", variantName: "100 g", quantity: 1,
    listPriceVnd: 150000, unitPriceVnd: 120000, priceSource: "sale" as const, priceOverrideReason: null, lineTotalVnd: 120000, returnedQuantity: 0 };
  const special = { ...line, id: uuid(302), variantId: uuid(303), sku: "TRA-02", productName: "Trà nhài", unitPriceVnd: 90000,
    priceSource: "override" as const, priceOverrideReason: "Chủ shop duyệt", lineTotalVnd: 90000 };
  const fixture = await setup(page, { order: { lines: [line, special] }, editConflicts: [] });
  await page.goto("/orders/" + orderId);
  await page.getByRole("button", { name: "Sửa đơn", exact: true }).click();
  await expect(page.getByText(/Giá đã chốt trong đơn: 120\.000/)).toBeVisible();
  await expect(page.getByText(/Giá đã chốt trong đơn: 90\.000/)).toBeVisible();
  await expect(page.getByText("Giá niêm yết:")).toHaveCount(0);

  await page.getByLabel("Số lượng · TRA-01").fill("2");
  await page.getByRole("button", { name: "Lưu thay đổi đơn" }).click();
  await expect.poll(() => fixture.attempts(root + "/orders/" + orderId, "PATCH").length).toBe(1);
  expect(fixture.attempts(root + "/orders/" + orderId, "PATCH")[0].body.lines).toEqual([
    { variantId, quantity: 2 },
    { variantId: special.variantId, quantity: 1, unitPriceVnd: 90000, priceOverrideReason: "Chủ shop duyệt" }
  ]);
});

test("the owner can change the line price while raising the quantity and sees the referral warning", async ({ page }) => {
  const line = { id: uuid(301), variantId, productId: uuid(4), sku: "TRA-01", productName: "Trà sen", variantName: "100 g", quantity: 1,
    listPriceVnd: 150000, unitPriceVnd: 120000, priceSource: "sale" as const, priceOverrideReason: null, lineTotalVnd: 120000, returnedQuantity: 0 };
  const message = "Khách không còn được giảm giá và người giới thiệu không được thưởng cho đơn này.";
  const fixture = await setup(page, { permissions: owner, roles: ["owner"], order: { lines: [line], warnings: [{ code: "referral_removed_min_order", message }] }, editConflicts: [] });
  await page.goto("/orders/" + orderId);
  await page.getByRole("button", { name: "Sửa đơn", exact: true }).click();
  await page.getByLabel("Số lượng · TRA-01").fill("10");
  await page.getByLabel("Giá tay (₫) · TRA-01").fill("147000");
  await page.getByLabel("Lý do sửa giá · TRA-01").fill("Mua thêm sau khuyến mãi");
  await page.getByRole("button", { name: "Lưu thay đổi đơn" }).click();
  await expect.poll(() => fixture.attempts(root + "/orders/" + orderId, "PATCH").length).toBe(1);
  expect(fixture.attempts(root + "/orders/" + orderId, "PATCH")[0].body.lines).toEqual([
    { variantId, quantity: 10, unitPriceVnd: 147000, priceOverrideReason: "Mua thêm sau khuyến mãi" }
  ]);
  await expect(page.getByText(message)).toBeVisible();
});

for (const width of [390, 1280]) {
  test(`staff see why a product cannot be put on an order at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const variant = { id: uuid(401), name: "50 g", sku: "TRA-02", status: "active", priceVnd: 90000 };
    const fixture = await setup(page, {
      extraProducts: [
        { id: uuid(410), name: "Trà nháp", status: "draft", variants: [variant] },
        { id: uuid(411), name: "Trà cũ", status: "archived", variants: [{ ...variant, id: uuid(402), sku: "TRA-03" }] },
        { id: uuid(412), name: "Trà lẻ", status: "active", variants: [
          { ...variant, id: uuid(403), sku: "TRA-04", status: "inactive" },
          { ...variant, id: uuid(404), sku: "TRA-05", priceVnd: null }
        ] }
      ],
      createRefusals: [
        { status: 409, problem: { code: "out_of_stock", errors: { [variantId]: [JSON.stringify({ variantId, sku: "TRA-01", available: 2 })] } } },
        { status: 409, problem: { code: "out_of_stock", errors: { [variantId]: [JSON.stringify({ variantId, sku: "TRA-01", available: 0 })] } } },
        { status: 422, problem: { code: "variant_not_sellable", data: { items: [{ variantId, sku: "TRA-01", reason: "product_not_active" }] } } }
      ]
    });
    await page.goto("/orders/new");
    await page.getByRole("searchbox", { name: "Tìm khách theo số điện thoại hoặc tên" }).fill(phone);
    await page.getByRole("button", { name: name + " · " + phone }).click();

    const search = page.getByRole("searchbox", { name: "Tìm sản phẩm theo tên hoặc SKU" });
    await search.fill("Trà");
    for (const [sku, reason] of [["TRA-02", "Chưa mở bán"], ["TRA-03", "Đã ngừng bán"], ["TRA-04", "Biến thể đang tắt"], ["TRA-05", "Chưa có giá bán"]]) {
      const choice = page.getByRole("button", { name: new RegExp(sku) });
      await expect(choice).toBeDisabled();
      await expect(choice).toContainText(reason);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await search.fill("");
    await fillOrder(page);

    const create = page.getByRole("button", { name: "Tạo đơn", exact: true });
    await create.click();
    await expect(page.getByText("TRA-01: chỉ còn bán thêm được 2.")).toBeVisible();
    await expect(page.locator("#main-content")).not.toContainText("{");
    const axe = await new AxeBuilder({ page }).include("#main-content").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(axe.violations).toEqual([]);
    await create.press("Enter");
    await expect(page.getByText("TRA-01: đã hết hàng.")).toBeVisible();
    await create.press("Enter");
    await expect(page.getByText("TRA-01: sản phẩm chưa mở bán hoặc đã ngừng bán.")).toBeVisible();
    await create.press("Enter");
    await expect(page).toHaveURL("/orders/" + nextId);
    expect(fixture.attempts(root + "/orders", "POST")).toHaveLength(4);
  });
}

test("emptying the discount while editing removes it", async ({ page }) => {
  const fixture = await setup(page, { order: { discountVnd: 20000, discountNote: "Khách quen", totalVnd: 130000 }, editConflicts: [] });
  await page.goto("/orders/" + orderId);
  await page.getByRole("button", { name: "Sửa đơn", exact: true }).click();
  await expect(page.getByLabel("Giảm giá (₫)")).toHaveValue("20000");
  await page.getByLabel("Giảm giá (₫)").fill("");
  await page.getByRole("button", { name: "Lưu thay đổi đơn" }).click();
  await expect.poll(() => fixture.attempts(root + "/orders/" + orderId, "PATCH").length).toBe(1);
  expect(fixture.attempts(root + "/orders/" + orderId, "PATCH")[0].body).toEqual({ rowVersion: "v1", discountVnd: 0 });
});

test("rowVersion conflict keeps the draft, then confirms, cancels, and reorders", async ({ page }) => {
  const fixture = await setup(page);
  await page.goto("/orders/" + orderId);
  await page.getByRole("button", { name: "Sửa đơn", exact: true }).click();
  await page.getByLabel("Ghi chú nội bộ").fill("Nháp giữ lại");
  await page.getByRole("button", { name: "Lưu thay đổi đơn" }).click();
  await page.getByRole("button", { name: "Tải phiên bản mới" }).click();
  await expect(page.getByLabel("Ghi chú nội bộ")).toHaveValue("Nháp giữ lại");
  await page.getByRole("button", { name: "Lưu thay đổi đơn" }).click();
  await expect(page.getByText("Nháp giữ lại", { exact: true })).toBeVisible();
  const [conflict, retry] = fixture.attempts(root + "/orders/" + orderId, "PATCH");
  expect(conflict.body).toEqual({ rowVersion: "v1", internalNote: "Nháp giữ lại" });
  expect(retry.body).toEqual({ rowVersion: "v2", internalNote: "Nháp giữ lại" });
  await page.getByText("Xác nhận đơn", { exact: true }).click();
  await page.getByLabel("Đã gọi xác nhận với khách").check();
  await page.getByLabel("Ghi chú cuộc gọi").fill("Đã gọi khách");
  await page.getByRole("button", { name: "Xác nhận", exact: true }).click();
  await expect(page.getByText("Đã xác nhận", { exact: true })).toBeVisible();
  expect(fixture.attempts(root + "/orders/" + orderId + "/confirm", "POST")[0].body)
    .toMatchObject({ callConfirmed: true, callNote: "Đã gọi khách" });
  await page.getByText("Hủy đơn", { exact: true }).click();
  await page.getByLabel("Lý do hủy đơn").fill("Khách xin hủy");
  await page.getByRole("button", { name: "Xác nhận hủy đơn" }).click();
  await page.getByText("Tạo lại đơn", { exact: true }).click();
  await page.getByRole("button", { name: "Tạo đơn mới từ đơn này" }).click();
  await page.getByRole("button", { name: "Thử lại yêu cầu cũ" }).click();
  await expect(page).toHaveURL("/orders/" + nextId);
  const reorder = fixture.attempts(root + "/orders/" + orderId + "/reorder", "POST");
  expect(reorder).toHaveLength(2);
  expect(reorder[0].key).toBeTruthy();
  expect(reorder[0].mode).toBeUndefined();
  expect(reorder[1]).toEqual({ ...reorder[0], mode: "replay-only" });
});

test("audit, financial controls and direct routes follow permissions", async ({ page }) => {
  const fixture = await setup(page, { permissions: readOnly, order: { payments: [payment], netPaidVnd: 150000 } });
  await page.goto("/orders/new");
  await expect(page.getByRole("heading", { name: "Không có quyền truy cập" })).toBeVisible();
  await page.goto("/orders/settlements");
  await expect(page.getByRole("heading", { name: "Không có quyền truy cập" })).toBeVisible();
  await page.goto("/orders/" + orderId);
  await expect(page.getByRole("heading", { name: "DH-001" })).toBeVisible();
  for (const title of ["Nhật ký thay đổi", "Ghi nhận thanh toán", "Hủy khoản thu", "Ghi nhận hoàn tiền", "Tạo phiếu đổi trả"]) {
    await expect(page.getByText(title, { exact: true })).toHaveCount(0);
  }
  expect(fixture.calls.filter(call => ["/audit", "/payments/awaiting", "/returns"].some(suffix => call.path.endsWith(suffix)))).toEqual([]);
});

test("payment retries without duplicates, then owner can void and view scoped audit", async ({ page }) => {
  const fixture = await setup(page, { permissions: owner, roles: ["owner"] });
  await page.goto("/orders/" + orderId);
  await page.getByText("Ghi nhận thanh toán", { exact: true }).click();
  const paymentModal = getModal(page, "Ghi nhận thanh toán");
  await selectCustomOption(paymentModal, "Cách giao dịch", { value: "cash" });
  await paymentModal.getByRole("button", { name: "Ghi nhận khoản thu" }).click();
  await paymentModal.getByRole("button", { name: "Thử lại yêu cầu cũ" }).click();
  await expect(paymentModal).toBeHidden();
  await page.getByRole("button", { name: "Ghi nhận thanh toán", exact: true }).click();
  await expect(paymentModal).toBeVisible();
  await expect(paymentModal.getByRole("button", { name: "Ghi nhận khoản thu" })).toBeDisabled();
  await selectCustomOption(paymentModal, "Cách giao dịch", { value: "cash" });
  await expect(paymentModal.getByRole("spinbutton", { name: "Số tiền (₫)", exact: true })).toHaveValue("");
  await expect(paymentModal.getByRole("button", { name: "Ghi nhận khoản thu" })).toBeDisabled();
  await closeModal(paymentModal);
  const [first, second] = fixture.attempts(root + "/orders/" + orderId + "/payments", "POST");
  expect(first.key).toBeTruthy();
  expect(first.mode).toBeUndefined();
  expect(second).toEqual({ ...first, mode: "replay-only" });
  await page.getByText("Hủy khoản thu", { exact: true }).click();
  await page.getByLabel("Lý do hủy khoản thu").fill("Nhập nhầm khoản");
  await page.getByRole("button", { name: "Xác nhận hủy khoản thu" }).click();
  await expect(page.getByText("Đã hủy khoản thu", { exact: true })).toBeVisible();
  await page.getByText("Xem nhật ký thay đổi", { exact: true }).click();
  await expect(page.getByText("status · pending → confirmed")).toBeVisible();
  const audit = new URLSearchParams(fixture.attempts(root + "/audit", "GET")[0].search);
  expect(audit.get("entityType")).toBe("sales.orders");
  expect(audit.get("entityId")).toBe(orderId);
});

test("shipment lifecycle and packing slip follow price visibility and COD", async ({ page }) => {
  const fixture = await setup(page, { order: { status: "confirmed" } });
  await page.goto("/orders/" + orderId);
  await page.getByLabel("Ẩn giá trên phiếu").check();
  const opening = page.waitForEvent("popup");
  await page.getByRole("link", { name: "Mở phiếu đóng gói", exact: true }).click();
  const slip = await opening;
  await expect(slip).toHaveURL(root + "/orders/" + orderId + "/packing-slip?hidePrices=true");
  await expect(slip.getByRole("heading", { name: /COD/ })).toBeVisible();
  await slip.close();
  await page.getByText("Tạo vận đơn", { exact: true }).click();
  await page.getByLabel("Hãng vận chuyển").fill("Hãng A");
  await page.getByRole("button", { name: "Lưu vận đơn" }).click();
  await page.getByText("Sửa mã và phí vận đơn", { exact: true }).click();
  await page.getByLabel("Mã vận đơn mới").fill("TRACK-NEW");
  await page.getByRole("button", { name: "Lưu mã và phí" }).click();
  await expect(page.getByText("TRACK-NEW", { exact: true })).toBeVisible();
  await page.getByText("Cập nhật trạng thái vận đơn", { exact: true }).click();
  const progressModal = getModal(page, "Cập nhật trạng thái vận đơn");
  await selectCustomOption(progressModal, "Trạng thái vận đơn mới", { value: "failed" });
  await progressModal.getByLabel("Lý do giao thất bại").fill("Không liên lạc được");
  await progressModal.getByRole("button", { name: "Lưu trạng thái vận đơn" }).click();
  await expect(progressModal).toBeHidden();
  await page.getByRole("button", { name: "Cập nhật trạng thái vận đơn" }).click();
  await expect(progressModal).toBeVisible();
  await progressModal.getByRole("button", { name: "Xác nhận hàng đã về kho" }).click();
  await expect(page.locator("#order-shipments").getByText("Đã nhận hàng hoàn", { exact: true })).toBeVisible();
  expect(fixture.attempts(root + "/shipments/" + shipmentId + "/events", "POST").map(call => call.body.status)).toEqual(["failed", "returned"]);
});

test("mất hàng khi giao: bắt buộc lý do, tìm lại được thì nhập kho", async ({ page }) => {
  const fixture = await setup(page, { order: { status: "delivery_failed", failedAt: time, shipments: [{ ...shipment, status: "failed", failedAt: time }] } });
  await page.goto("/orders/" + orderId);
  const progress = page.getByRole("button", { name: "Cập nhật trạng thái vận đơn" });
  await progress.click();
  const modal = getModal(page, "Cập nhật trạng thái vận đơn");
  await expect(modal.getByRole("button", { name: "Xác nhận hàng đã về kho" })).toBeVisible();
  await selectCustomOption(modal, "Trạng thái vận đơn mới", { value: "lost" });
  await expect(modal.getByText(/Hàng không nhập lại kho/)).toBeVisible();
  await expect(modal.getByLabel("Phí hoàn hàng (₫)")).toHaveCount(0);
  await modal.getByRole("button", { name: "Ghi nhận mất hàng" }).click();
  expect(fixture.attempts(root + "/shipments/" + shipmentId + "/events", "POST")).toHaveLength(0);
  await modal.getByLabel("Lý do mất hàng").fill("Hãng báo thất lạc");
  await modal.getByRole("button", { name: "Ghi nhận mất hàng" }).click();
  await expect(modal).toBeHidden();
  await expect(page.locator("#order-shipments").getByText("Mất hàng", { exact: true }).first()).toBeVisible();

  await progress.click();
  await expect(modal).toBeVisible();
  await modal.getByRole("button", { name: "Xác nhận hàng đã về kho" }).click();
  await expect(modal).toBeHidden();
  await expect(progress).toHaveCount(0);
  expect(fixture.attempts(root + "/shipments/" + shipmentId + "/events", "POST").map(call => [call.body.status, call.body.note]))
    .toEqual([["lost", "Hãng báo thất lạc"], ["returned", undefined]]);
});

test("kiện thay thế bị mất thì gửi lại được hoặc chuyển sang hoàn tiền", async ({ page }) => {
  await setup(page, { returnDetail: { ...returnData({ resolution: "replacement" }), shipments: [{ id: shipmentId, status: "lost" }] },
    order: { status: "delivered", deliveredAt: time } });
  await page.goto("/orders/" + orderId);
  await page.getByRole("button", { name: /^DT-001 ·/ }).click();
  await expect(page.getByRole("button", { name: "Gửi hàng thay thế", exact: true })).toBeVisible();
});

test("return evidence, approval, receiving and positive owner refund use approved contracts", async ({ page }) => {
  const checkPolicy = watchContentSecurityPolicy(page);
  const fixture = await setup(page, { permissions: owner, roles: ["owner"],
    order: { status: "delivered", deliveredAt: time, netPaidVnd: 150000, paidVnd: 150000 } });
  await page.route("https://fixture.r2.cloudflarestorage.com/**", route => route.fulfill({
    headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "PUT, GET", "access-control-allow-headers": "content-type" },
    contentType: "image/png", body: evidencePng
  }));
  await page.goto("/orders/" + orderId);
  await page.getByText("Tạo phiếu đổi trả", { exact: true }).click();
  await page.getByLabel("Mô tả tình trạng").fill("Hàng bị lỗi");
  await page.getByLabel("Trà sen · TRA-01").fill("1");
  await page.getByLabel("Ảnh hoặc video bằng chứng").setInputFiles({ name: "gia-lap.png", mimeType: "image/png", buffer: evidencePng });
  await expect(page.getByText("gia-lap.png", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Lưu phiếu đổi trả" }).click();
  await expect(page.getByText("Đã tạo phiếu đổi trả DT-001")).toBeVisible();
  const returnPanel = page.getByRole("article", { name: "Chi tiết phiếu DT-001" });
  await expect(returnPanel).toBeVisible();
  await returnPanel.getByRole("button", { name: "Xem bằng chứng 1" }).click();
  const preview = returnPanel.getByAltText("Ảnh bằng chứng 1");
  await expect(preview).toHaveAttribute("src", /^blob:/);
  await expect.poll(() => preview.evaluate(image => (image as HTMLImageElement).naturalWidth)).toBe(1);
  await returnPanel.getByText("Duyệt phiếu", { exact: true }).click();
  await page.getByLabel("Có thể nhập lại · TRA-01").check();
  await page.getByRole("button", { name: "Duyệt đổi trả" }).click();
  await returnPanel.getByText("Nhận hàng gốc về kho", { exact: true }).click();
  await page.getByRole("button", { name: "Xác nhận đã nhận hàng gốc" }).click();
  await expect(returnPanel.getByText("Đã nhận hàng gốc về kho", { exact: true })).toBeVisible();
  await returnPanel.getByText("Hoàn tiền cho phiếu", { exact: true }).click();
  const refundModal = getModal(page, "Hoàn tiền cho phiếu đổi trả");
  await refundModal.getByRole("spinbutton", { name: "Số tiền (₫)", exact: true }).fill("50000");
  await refundModal.getByLabel("Lý do hoàn tiền").fill("Hàng lỗi");
  await refundModal.getByRole("button", { name: "Ghi nhận khoản hoàn" }).click();
  await expect(returnPanel.getByText("Đã xử lý", { exact: true })).toBeVisible();
  expect(fixture.attempts(root + "/returns", "POST")[0]).toMatchObject({ csrf: "test-csrf", body: { evidenceAssetIds: [evidenceId] } });
  expect(fixture.attempts(root + "/returns/" + returnId + "/approve", "POST")[0].body).toMatchObject({ rowVersion: "r1", resolution: "refund" });
  expect(fixture.attempts(root + "/orders/" + orderId + "/refunds", "POST")[0]).toMatchObject({ body: { kind: "return", returnRequestId: returnId, amountVnd: 50000 } });
  checkPolicy();
});

test("zero-value return closes without a positive refund", async ({ page }) => {
  const fixture = await setup(page, { permissions: owner, roles: ["owner"], returnDetail: returnData(),
    order: { status: "delivered", deliveredAt: time, totalVnd: 0, netPaidVnd: 0 } });
  await page.goto("/orders/" + orderId);
  await page.getByRole("button", { name: /^DT-001 ·/ }).click();
  await expect(page.getByText("Hoàn tiền cho phiếu", { exact: true })).toHaveCount(0);
  await page.getByText("Chốt phiếu hoàn 0 ₫", { exact: true }).click();
  await page.getByRole("button", { name: "Xác nhận chốt 0 ₫" }).click();
  await expect(page.getByRole("article", { name: "Chi tiết phiếu DT-001" }).getByText("Đã xử lý", { exact: true })).toBeVisible();
  expect(fixture.attempts(root + "/returns/" + returnId + "/resolve", "POST")[0]).toMatchObject({ body: { rowVersion: "r1" } });
  expect(fixture.attempts(root + "/orders/" + orderId + "/refunds", "POST")).toEqual([]);
});

test("sales sends replacement and can record its delivery without finance controls", async ({ page }) => {
  const fixture = await setup(page, { returnDetail: returnData({ resolution: "replacement" }), order: { status: "delivered", deliveredAt: time } });
  await page.goto("/orders/" + orderId);
  await page.getByRole("button", { name: /^DT-001 ·/ }).click();
  await page.getByText("Gửi hàng thay thế", { exact: true }).click();
  await page.getByLabel("Hãng vận chuyển").fill("Hãng A");
  await page.getByRole("button", { name: "Tạo vận đơn thay thế" }).click();
  const shipmentsSection = page.locator("#order-shipments");
  await expect(shipmentsSection.getByText("Hãng A", { exact: true })).toBeVisible();
  await expect(shipmentsSection.getByText("Gửi hàng thay thế", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Gửi hàng thay thế", exact: true })).toHaveCount(0);
  await page.getByText("Cập nhật trạng thái vận đơn", { exact: true }).click();
  const progressModal = getModal(page, "Cập nhật trạng thái vận đơn");
  await selectCustomOption(progressModal, "Trạng thái vận đơn mới", { value: "delivered" });
  await progressModal.getByRole("button", { name: "Lưu trạng thái vận đơn" }).click();
  await expect.poll(() => fixture.attempts(root + "/shipments/" + shipmentId + "/events", "POST").length).toBe(1);
  expect(fixture.attempts(root + "/returns/" + returnId + "/shipments", "POST")[0].body).toMatchObject({ rowVersion: "r1", carrierName: "Hãng A" });
  await expect(page.getByText("Chốt phiếu hoàn 0 ₫", { exact: true })).toHaveCount(0);
});

test("COD batch enforces one carrier and replays gross, fee and net from the server", async ({ page }) => {
  const fixture = await setup(page, { settleFailure: true });
  await page.goto("/orders/settlements");
  await page.getByLabel("Chọn COD-1").check();
  await expect(page.getByLabel("Chọn COD-4")).toBeDisabled();
  await page.getByLabel("Chọn COD-2").check();
  await page.getByLabel("Chọn COD-3").check();
  await page.getByRole("button", { name: "Đối soát lô đã chọn" }).click();
  const settleModal = getModal(page, "Đối soát lô COD");
  await settleModal.getByLabel("Phí đối soát (₫)").fill("300001");
  await expect(settleModal.getByRole("button", { name: "Xác nhận đối soát", exact: true })).toBeDisabled();
  await settleModal.getByLabel("Phí đối soát (₫)").fill("15000");
  await settleModal.getByRole("button", { name: "Xác nhận đối soát", exact: true }).click();
  await expect(settleModal.getByRole("button", { name: "Thử lại yêu cầu cũ" })).toBeVisible();
  await closeModal(settleModal);
  await expect(page.getByLabel("Chọn COD-1")).toBeDisabled();
  await clickSegmentedTab(page.getByRole("main"), "Đơn hàng", { exact: true });
  await clickSegmentedTab(page.getByRole("main"), "Đối soát", { exact: true });
  await page.getByRole("button", { name: "Mở hộp thoại đối soát" }).click();
  await settleModal.getByRole("button", { name: "Thử lại yêu cầu cũ" }).click();
  await expect(page.getByRole("heading", { name: "Kết quả đối soát vừa ghi nhận" })).toBeVisible();
  await expect(page.getByText("3 khoản đã đối soát", { exact: true })).toBeVisible();
  await expect(page.locator("dd").filter({ hasText: /285\.000.*₫/ })).toBeVisible();
  const [first, second] = fixture.attempts(root + "/cod-settlements", "POST");
  expect(first.body).toMatchObject({ carrierName: "Hãng A", paymentIds: paymentIds.slice(0, 3), feeVnd: 15000 });
  expect(first.key).toBeTruthy();
  expect(first.mode).toBeUndefined();
  expect(second).toEqual({ ...first, mode: "replay-only" });
});

test("owner can backfill a delivered historical order using the Vietnam time offset", async ({ page }) => {
  const fixture = await setup(page, { permissions: owner, roles: ["owner"] });
  await page.goto("/orders/new");
  await page.getByRole("button", { name: "Khách mới" }).click();
  await page.getByLabel("Họ tên khách mới").fill(name);
  await page.getByLabel("Số điện thoại khách mới").fill(phone);
  await fillOrder(page);
  await page.getByRole("checkbox", { name: "Nhập đơn lịch sử đã giao" }).check();
  await selectDateTime(page, "Đã giao lúc (giờ Việt Nam)", "2026-11-20T10:20");
  await expect(page.getByRole("checkbox", { name: "Xác nhận đơn ngay" })).toHaveCount(0);
  await page.getByRole("button", { name: "Tạo đơn", exact: true }).click();
  await expect(page).toHaveURL("/orders/" + nextId);
  expect(fixture.attempts(root + "/orders", "POST")[0].body).toMatchObject({
    isBackfilled: true, deliveredAt: "2026-11-20T10:20:00+07:00", confirmNow: false
  });
});

test("sales can reject a requested return with the stated reason and version", async ({ page }) => {
  const fixture = await setup(page, { returnDetail: returnData({ status: "requested", resolution: null }),
    order: { status: "delivered", deliveredAt: time } });
  await page.goto("/orders/" + orderId);
  await page.getByRole("button", { name: /^DT-001 ·/ }).click();
  await page.getByText("Từ chối phiếu", { exact: true }).click();
  await page.getByLabel("Lý do từ chối").fill("Bằng chứng chưa phù hợp");
  await page.getByRole("button", { name: "Xác nhận từ chối" }).click();
  await expect(page.getByRole("article", { name: "Chi tiết phiếu DT-001" }).getByText("Đã từ chối", { exact: true })).toBeVisible();
  expect(fixture.attempts(root + "/returns/" + returnId + "/reject", "POST")[0].body)
    .toEqual({ rowVersion: "r1", note: "Bằng chứng chưa phù hợp" });
});

test("F1 merges other lines and requires a decision again after a second 409", async ({ page }) => {
  const line = (id: number, sku: string, quantity: number) => ({
    id: uuid(id + 50), variantId: id === 5 ? variantId : uuid(id), productId: uuid(4),
    sku, productName: sku, variantName: null, quantity, listPriceVnd: 150000, unitPriceVnd: 150000,
    priceSource: "list" as const, priceOverrideReason: null, lineTotalVnd: 150000 * quantity, returnedQuantity: 0
  });
  const a = line(5, "TRA-A", 1);
  const b = line(61, "TRA-B", 1);
  const c = line(62, "TRA-C", 1);
  const d = line(63, "TRA-D", 4);
  const fixture = await setup(page, {
    order: { lines: [a, b, c] },
    editConflicts: [[a, { ...b, quantity: 5 }, d], [{ ...a, quantity: 6 }, { ...b, quantity: 7 }, d]]
  });
  await page.goto("/orders/" + orderId);
  await page.getByRole("button", { name: "Sửa đơn", exact: true }).click();
  await page.getByRole("spinbutton", { name: "Số lượng · TRA-A" }).fill("2");
  const save = page.getByRole("button", { name: "Lưu thay đổi đơn" });
  await save.click();
  await page.getByRole("button", { name: "Tải phiên bản mới" }).click();
  const review = page.getByRole("region", { name: "Đối chiếu thay đổi" });
  await expect(review.getByText("TRA-B × 5")).toBeVisible();
  await expect(review.getByText("TRA-D × 4")).toBeVisible();
  await expect(review.getByText(/TRA-C/)).toHaveCount(0);
  await save.click();
  await page.getByRole("button", { name: "Tải phiên bản mới" }).click();
  await expect(save).toBeDisabled();
  await selectCustomOption(page, "Xung đột · TRA-A", { value: "local" });
  await expect(review.getByText("TRA-B × 7")).toBeVisible();
  await save.click();
  await expect.poll(() => fixture.attempts(root + "/orders/" + orderId, "PATCH").length).toBe(3);
  const [, merged, final] = fixture.attempts(root + "/orders/" + orderId, "PATCH");
  expect(merged.body).toMatchObject({ rowVersion: "v2", lines: [
    { variantId: a.variantId, quantity: 2 }, { variantId: b.variantId, quantity: 5 }, { variantId: d.variantId, quantity: 4 }
  ] });
  expect(final.body).toMatchObject({ rowVersion: "v3", lines: [
    { variantId: a.variantId, quantity: 2 }, { variantId: b.variantId, quantity: 7 }, { variantId: d.variantId, quantity: 4 }
  ] });
});

test("F2 reload and tab closure retain only the reconciliation marker", async ({ page, context }) => {
  const fixture = await setup(page, { createFailure: "lost" });
  await page.goto("/orders/new");
  await page.getByRole("button", { name: "Khách mới" }).click();
  await page.getByLabel("Họ tên khách mới").fill(name);
  await page.getByLabel("Số điện thoại khách mới").fill(phone);
  await fillOrder(page);
  await page.getByRole("button", { name: "Tạo đơn", exact: true }).click();
  await expect(page.getByRole("button", { name: "Thử lại yêu cầu cũ" })).toBeVisible();
  const state = await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]));
  expect(state).toContain("create-order");
  for (const privateValue of [name, phone, address, fixture.attempts(root + "/orders", "POST")[0].key!]) expect(state).not.toContain(privateValue);
  await page.reload();
  await expect(page.getByRole("button", { name: "Tạo đơn", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Kết thúc đối chiếu" })).toBeDisabled();
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto("/orders/new");
  await expect(reopened.getByRole("button", { name: "Tạo đơn", exact: true })).toBeDisabled();
  expect(fixture.attempts(root + "/orders", "POST")).toHaveLength(1);
});

test("F3 retries a pending return across navigation without treating a similar return as the result", async ({ page }) => {
  const fixture = await setup(page, { permissions: owner, roles: ["owner"], returnFailure: true,
    returnDetail: returnData({ code: "DT-SIMILAR" }), order: { status: "delivered", deliveredAt: time } });
  await page.goto("/orders/" + orderId);
  await page.getByText("Tạo phiếu đổi trả", { exact: true }).click();
  const returnModal = getModal(page, "Tạo phiếu đổi trả");
  await returnModal.getByLabel("Mô tả tình trạng").fill("Hàng lỗi");
  await returnModal.getByLabel("Trà sen · TRA-01").fill("1");
  await returnModal.getByLabel("Áp dụng ngoại lệ khi quá hạn hoặc thiếu bằng chứng").check();
  await returnModal.getByLabel("Lý do ngoại lệ").fill("Kiểm thử nghiệp vụ");
  await returnModal.getByRole("button", { name: "Lưu phiếu đổi trả" }).click();
  await expect(returnModal.getByRole("button", { name: "Thử lại yêu cầu cũ" })).toBeVisible();
  await closeModal(returnModal);
  await page.getByRole("link", { name: "Về danh sách đơn" }).click();
  await page.getByRole("link", { name: "DH-001" }).click();
  await expect(page.getByRole("button", { name: /^DT-SIMILAR ·/ })).toBeVisible();
  await page.getByRole("button", { name: "Đối chiếu phiếu đổi trả" }).click();
  await expect(returnModal.getByRole("button", { name: "Lưu phiếu đổi trả" })).toBeDisabled();
  expect(fixture.attempts(root + "/returns", "POST")).toHaveLength(1);
  await returnModal.getByRole("button", { name: "Thử lại yêu cầu cũ" }).click();
  await expect(page.getByText("Đã tạo phiếu đổi trả DT-001")).toBeVisible();
  const [original, replay] = fixture.attempts(root + "/returns", "POST");
  expect(original.key).toBeTruthy();
  expect(original.mode).toBeUndefined();
  expect(replay).toEqual({ ...original, mode: "replay-only" });
});

test("F5 reconciles a 100-item COD batch after 409 and confirms the revised 99", async ({ page }) => {
  const items = Array.from({ length: 100 }, (_, index) => ({
    paymentId: uuid(1000 + index), orderId: uuid(2000 + index), orderCode: "BATCH-" + (index + 1),
    amountVnd: 100000, carrierName: "Hãng A", trackingCode: "TEST", deliveredAt: time, createdAt: time
  }));
  const removed = items[0].paymentId;
  const fixture = await setup(page, { codItems: items, codRemoveOnConflict: removed });
  await page.goto("/orders/settlements");
  for (let pageNo = 0; pageNo < 5; pageNo++) {
    for (const item of items.slice(pageNo * 20, (pageNo + 1) * 20)) await page.getByLabel("Chọn " + item.orderCode, { exact: true }).check();
    if (pageNo < 4) await page.getByRole("button", { name: "Trang sau" }).click();
  }
  await page.getByRole("button", { name: "Đối soát lô đã chọn" }).click();
  const settleModal = getModal(page, "Đối soát lô COD");
  await settleModal.getByLabel("Phí đối soát (₫)").fill("15000");
  await settleModal.getByLabel("Mã phiên của hãng").fill("REF-100");
  await settleModal.getByRole("button", { name: "Xác nhận đối soát", exact: true }).click();
  await expect(settleModal.getByText(/Đã đối chiếu 99 khoản còn đủ điều kiện, bỏ 1 khoản/)).toBeVisible();
  expect(fixture.attempts(root + "/cod-settlements", "POST")).toHaveLength(1);
  await expect(settleModal.getByLabel("Mã phiên của hãng")).toHaveValue("REF-100");
  await expect(settleModal.getByLabel("Phí đối soát (₫)")).toHaveValue("15000");
  await settleModal.getByRole("button", { name: "Xác nhận lô đã đối chiếu" }).click();
  await expect.poll(() => fixture.attempts(root + "/cod-settlements", "POST").length).toBe(2);
  const [original, revised] = fixture.attempts(root + "/cod-settlements", "POST");
  expect(original.body.paymentIds).toHaveLength(100);
  expect(revised.body.paymentIds).toEqual(items.slice(1).map(item => item.paymentId));
  expect(revised.body).toMatchObject({ feeVnd: 15000, reference: "REF-100" });
  expect(revised.key).not.toBe(original.key);
});

test("F6 web transfer requires payment to confirm and delivered backfill can reorder", async ({ page }) => {
  await setup(page, { order: { origin: "web", paymentMethod: "bank_transfer", paymentStatus: "partially_paid" } });
  await page.goto("/orders/" + orderId);
  await expect(page.getByRole("heading", { name: "DH-001" })).toBeVisible();
  await expect(page.getByText("Xác nhận đơn", { exact: true })).toHaveCount(0);
  await page.context().unrouteAll();
  await setup(page, { order: { status: "delivered", isBackfilled: true } });
  await page.reload();
  await expect(page.getByText("Tạo lại đơn", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sửa đơn", exact: true })).toHaveCount(0);
});

for (const width of [360, 390]) {
  test("F8 focused fields clear the mobile sticky submit at " + width + "px", async ({ page }) => {
    await page.setViewportSize({ width, height: 640 });
    await setup(page);
    await page.goto("/orders/new");
    const addressField = page.getByLabel("Địa chỉ giao hàng");
    await addressField.scrollIntoViewIfNeeded();
    await addressField.focus();
    await addressField.press("A");
    await expect(addressField).toBeFocused();
    const submit = page.getByRole("button", { name: "Tạo đơn", exact: true });
    await expect(submit).toHaveCSS("position", "static");
    await expect(addressField).toBeInViewport();
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Ghi chú giao hàng")).toBeFocused();
    await expect(submit).toHaveCSS("position", "static");
    expect(await submit.evaluate(button => button.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
  });
}

test("N1 replay rejects a different actor before dispatch", async ({ page }) => {
  const fixture = await setup(page, { createFailure: "lost" });
  await page.goto("/orders/new");
  await page.getByRole("button", { name: "Khách mới" }).click();
  await page.getByLabel("Họ tên khách mới").fill(name);
  await page.getByLabel("Số điện thoại khách mới").fill(phone);
  await fillOrder(page);
  await page.getByRole("button", { name: "Tạo đơn", exact: true }).click();
  await expect(page.getByRole("button", { name: "Thử lại yêu cầu cũ" })).toBeVisible();
  await page.context().addCookies([{ name: "fixture-actor", value: uuid(102), url: new URL("/", page.url()).href }]);
  await page.route("**/admin/auth/csrf", async route => {
    const cookie = await route.request().headerValue("cookie");
    await route.fulfill({ json: { token: "other-token", actorId: cookie?.includes(uuid(102)) ? uuid(102) : uuid(101) } });
  });
  await page.getByRole("button", { name: "Thử lại yêu cầu cũ" }).click();
  await expect(page.getByRole("button", { name: "Kết thúc đối chiếu" })).toBeVisible({ timeout: 3000 });
  expect(fixture.attempts(root + "/orders", "POST")).toHaveLength(1);
});

test("N2 a rejected payment replay remains blocked across navigation", async ({ page }) => {
  const fixture = await setup(page);
  const url = "/orders/" + orderId;
  await page.goto(url);
  await page.getByText("Ghi nhận thanh toán", { exact: true }).click();
  const paymentModal = getModal(page, "Ghi nhận thanh toán");
  await selectCustomOption(paymentModal, "Cách giao dịch", { value: "cash" });
  await paymentModal.getByRole("button", { name: "Ghi nhận khoản thu" }).click();
  await expect(paymentModal.getByRole("button", { name: "Thử lại yêu cầu cũ" })).toBeVisible();
  await page.route("**" + url + "/payments", route => route.fulfill({ status: 403, json: { code: "forbidden" } }));
  const rejected = page.waitForResponse(response => response.url().endsWith(url + "/payments") && response.status() === 403);
  await paymentModal.getByRole("button", { name: "Thử lại yêu cầu cũ" }).click();
  await rejected;
  await closeModal(paymentModal);
  await page.getByRole("link", { name: "Về danh sách đơn" }).click();
  await page.getByRole("link", { name: "DH-001" }).click();
  await page.getByRole("button", { name: "Đối chiếu khoản thu" }).click();
  await expect(paymentModal.getByRole("button", { name: "Ghi nhận khoản thu" })).toBeDisabled({ timeout: 3000 });
  expect(fixture.attempts(root + url + "/payments", "POST")).toHaveLength(1);
});

test("N3 a payment marker survives tab closure and blocks a peer tab", async ({ page, context }) => {
  const url = "/orders/" + orderId;
  const fixture = await setup(page);
  const peer = await context.newPage();
  await page.goto(url);
  await peer.goto(url);
  for (const tab of [page, peer]) {
    await tab.getByText("Ghi nhận thanh toán", { exact: true }).click();
    await selectCustomOption(getModal(tab, "Ghi nhận thanh toán"), "Cách giao dịch", { value: "cash" });
  }
  await page.getByRole("button", { name: "Ghi nhận khoản thu" }).click();
  await expect(page.getByRole("button", { name: "Thử lại yêu cầu cũ" })).toBeVisible();
  await expect(peer.getByRole("button", { name: "Ghi nhận khoản thu" })).toBeDisabled({ timeout: 3000 });
  await page.close();
  const reopened = await context.newPage();
  await reopened.goto(url);
  await reopened.getByRole("button", { name: "Đối chiếu khoản thu" }).click();
  await expect(reopened.getByRole("button", { name: "Ghi nhận khoản thu" })).toBeDisabled();
  expect(fixture.attempts(root + url + "/payments", "POST")).toHaveLength(1);
});

test("N4 shipment PATCH carries the version and only dirty fields", async ({ page }) => {
  const fixture = await setup(page, { order: { shipments: [shipment], status: "shipping" } });
  await page.goto("/orders/" + orderId);
  await page.getByText("Sửa mã và phí vận đơn", { exact: true }).click();
  await page.getByLabel("Phí giao thực trả mới (₫)").fill("10000");
  await page.getByRole("button", { name: "Lưu mã và phí" }).click();
  const path = root + "/shipments/" + shipmentId;
  await expect.poll(() => fixture.attempts(path, "PATCH").length).toBe(1);
  expect(fixture.attempts(path, "PATCH")[0].body).toEqual({ rowVersion: "s1", shippingCostVnd: 10000 });
});

test("N5 delayed in_transit event stays blocked until the old event is reconciled", async ({ page }) => {
  const fixture = await setup(page, { delayShipmentEvent: true,
    order: { shipments: [{ ...shipment, status: "in_transit" }], status: "shipping" } });
  const path = root + "/shipments/" + shipmentId + "/events";
  await page.goto("/orders/" + orderId);
  await page.getByText("Cập nhật trạng thái vận đơn", { exact: true }).click();
  const progressModal = getModal(page, "Cập nhật trạng thái vận đơn");
  const submit = progressModal.getByRole("button", { name: "Lưu trạng thái vận đơn" });
  const refresh = progressModal.getByRole("button", { name: "Tải lại để đối chiếu" });
  const acknowledge = progressModal.getByRole("button", { name: "Kết thúc đối chiếu" });
  await progressModal.getByLabel("Ghi chú trạng thái").fill("Mốc cập nhật đầu");
  await submit.click();
  await refresh.click();
  await expect(submit).toBeDisabled();
  await expect(acknowledge).toBeDisabled();
  await expect(progressModal.getByRole("button", { name: "Thử lại yêu cầu cũ" })).toHaveCount(0);
  expect(fixture.attempts(path, "POST")).toHaveLength(1);

  fixture.commitLostShipmentEvent();
  await refresh.click();
  await closeModal(progressModal);
  await page.getByRole("button", { name: /Lịch sử vận đơn/ }).click();
  await expect(page.getByText(/Mốc cập nhật đầu/)).toBeVisible();
  await page.getByRole("button", { name: "Cập nhật trạng thái vận đơn" }).click();
  await expect(progressModal).toBeVisible();
  await refresh.click();
  await selectCustomOption(progressModal, "Kết quả đã đối chiếu", { value: "committed" });
  await progressModal.getByRole("checkbox", { name: /Tôi đã xác minh kết quả/ }).check();
  await acknowledge.click();
  await progressModal.getByLabel("Ghi chú trạng thái").fill("Mốc cập nhật tiếp theo");
  await submit.click();
  await expect(page.getByText(/Mốc cập nhật tiếp theo/)).toBeVisible();
  expect(fixture.attempts(path, "POST").map(call => call.body.status)).toEqual(["in_transit", "in_transit"]);
});


test("N1 a cookie change after CSRF issuance keeps the original request blocked", async ({ page, context }) => {
  await setup(page);
  const url = "/orders/" + orderId;
  const path = root + url + "/payments";
  await page.goto(url);
  await page.getByText("Ghi nhận thanh toán", { exact: true }).click();
  const paymentModal = getModal(page, "Ghi nhận thanh toán");
  await selectCustomOption(paymentModal, "Cách giao dịch", { value: "cash" });
  await paymentModal.getByRole("button", { name: "Ghi nhận khoản thu" }).click();
  await expect(paymentModal.getByRole("button", { name: "Thử lại yêu cầu cũ" })).toBeVisible();
  await page.route("**/admin/auth/csrf", async route => {
    await context.addCookies([{ name: "fixture-actor", value: uuid(102), url: new URL("/", page.url()).href }]);
    await route.fulfill({ json: { token: "issued-for-original-actor", actorId: uuid(101) } });
  });
  const received: { token: string | null; cookie: string | null }[] = [];
  await page.route("**" + path, async route => {
    received.push({
      token: await route.request().headerValue("x-csrf-token"), cookie: await route.request().headerValue("cookie")
    });
    // The HTTP integration test exercises this principal check in the real middleware.
    await route.fulfill({ status: 400, json: { code: "csrf_invalid" } });
  });
  await paymentModal.getByRole("button", { name: "Thử lại yêu cầu cũ" }).click();
  await expect(paymentModal.getByRole("button", { name: "Kết thúc đối chiếu" })).toBeVisible();
  expect(received).toEqual([{ token: "issued-for-original-actor", cookie: expect.stringContaining(uuid(102)) }]);
});

test("N1 concurrent Orders writes use the token from their own CSRF response", async ({ page }) => {
  const fixture = await setup(page, { order: { shipments: [shipment], status: "shipping" } });
  const url = "/orders/" + orderId;
  await page.goto(url);
  await page.getByText("Ghi nhận thanh toán", { exact: true }).click();
  const paymentModal = getModal(page, "Ghi nhận thanh toán");
  await selectCustomOption(paymentModal, "Cách giao dịch", { value: "cash" });
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();
  let issued = 0;
  await page.route("**/admin/auth/csrf", async route => {
    const number = ++issued;
    if (number === 1) { first.resolve(); await second.promise; }
    await route.fulfill({ json: { token: "csrf-" + number, actorId: uuid(101) } });
    if (number === 2) second.resolve();
  });
  await paymentModal.getByRole("button", { name: "Ghi nhận khoản thu" }).click();
  await first.promise;
  await closeModal(paymentModal);
  await page.getByText("Cập nhật trạng thái vận đơn", { exact: true }).click();
  const shipmentModal = getModal(page, "Cập nhật trạng thái vận đơn");
  await shipmentModal.getByRole("button", { name: "Lưu trạng thái vận đơn" }).click();
  await expect.poll(() => fixture.attempts(root + url + "/payments", "POST")[0]?.csrf).toBe("csrf-1");
  await expect.poll(() => fixture.attempts(root + "/shipments/" + shipmentId + "/events", "POST")[0]?.csrf).toBe("csrf-2");
});

test("N2 a 401 replay keeps reconciliation after login is restored", async ({ page }) => {
  const fixture = await setup(page);
  const url = "/orders/" + orderId;
  const paymentsPath = root + url + "/payments";
  await page.goto(url);
  await page.getByText("Ghi nhận thanh toán", { exact: true }).click();
  const paymentModal = getModal(page, "Ghi nhận thanh toán");
  await selectCustomOption(paymentModal, "Cách giao dịch", { value: "cash" });
  await paymentModal.getByRole("button", { name: "Ghi nhận khoản thu" }).click();
  await expect(paymentModal.getByRole("button", { name: "Thử lại yêu cầu cũ" })).toBeVisible();
  await page.route("**" + paymentsPath, route => route.fulfill({ status: 401, json: { code: "unauthenticated" } }));
  const mePattern = "**/admin/auth/me";
  await page.route(mePattern, route => route.fulfill({ status: 401, json: { code: "unauthenticated" } }));
  await paymentModal.getByRole("button", { name: "Thử lại yêu cầu cũ" }).click();
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
  await page.unroute(mePattern);
  await page.goto(url);
  await page.getByRole("button", { name: "Đối chiếu khoản thu" }).click();
  await expect(paymentModal.getByRole("button", { name: "Ghi nhận khoản thu" })).toBeDisabled();
  await expect(paymentModal.getByRole("button", { name: "Kết thúc đối chiếu" })).toBeDisabled();
  expect(fixture.attempts(paymentsPath, "POST")).toHaveLength(1);
});

test("N2 refund and reorder retain the original request after navigation", async ({ page }) => {
  const fixture = await setup(page, { permissions: owner, roles: ["owner"], refundFailure: true,
    order: { status: "delivered", netPaidVnd: 150000 } });
  const url = "/orders/" + orderId;
  await page.goto(url);
  const returnToOrder = async () => {
    await page.getByRole("link", { name: "Về danh sách đơn" }).click();
    await page.getByRole("link", { name: "DH-001" }).click();
  };
  const retry = page.getByRole("button", { name: "Thử lại yêu cầu cũ" });
  await page.getByText("Ghi nhận hoàn tiền", { exact: true }).click();
  const refundModal = getModal(page, "Ghi nhận hoàn tiền");
  await refundModal.getByRole("spinbutton", { name: "Số tiền (₫)", exact: true }).fill("10000");
  await refundModal.getByLabel("Lý do hoàn tiền").fill("Điều chỉnh kiểm thử");
  await refundModal.getByRole("button", { name: "Ghi nhận khoản hoàn" }).click();
  await expect(retry).toBeVisible();
  await closeModal(refundModal);
  await returnToOrder();
  await page.getByRole("button", { name: "Đối chiếu khoản hoàn" }).click();
  await retry.click();
  await expect(refundModal).toBeHidden();
  await expect(page.getByText("Đã ghi nhận khoản hoàn.", { exact: true })).toBeVisible();
  const [originalRefund, repeatedRefund] = fixture.attempts(root + url + "/refunds", "POST");
  expect(originalRefund.mode).toBeUndefined();
  expect(repeatedRefund).toEqual({ ...originalRefund, mode: "replay-only" });
  expect(originalRefund.key).toBeTruthy();

  await page.getByText("Tạo lại đơn", { exact: true }).click();
  const reorderModal = getModal(page, "Tạo lại đơn hàng");
  await reorderModal.getByRole("button", { name: "Tạo đơn mới từ đơn này" }).click();
  await expect(retry).toBeVisible();
  await closeModal(reorderModal);
  await returnToOrder();
  await page.getByRole("button", { name: "Đối chiếu tạo lại đơn" }).click();
  await retry.click();
  await expect(page.getByRole("heading", { name: "DH-002" })).toBeVisible();
  const [originalReorder, repeatedReorder] = fixture.attempts(root + url + "/reorder", "POST");
  expect(originalReorder.mode).toBeUndefined();
  expect(repeatedReorder).toEqual({ ...originalReorder, mode: "replay-only" });
  expect(originalReorder.key).toBeTruthy();
});

test("N3 storage failure and unavailable cross-tab locking prevent dispatch", async ({ page, context }) => {
  const fixture = await setup(page);
  const url = "/orders/" + orderId;
  await page.addInitScript(() => {
    const set = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("tra-hien:pending-order-write:")) throw new DOMException("test quota", "QuotaExceededError");
      return set.call(this, key, value);
    };
  });
  await page.goto(url);
  await page.getByText("Ghi nhận thanh toán", { exact: true }).click();
  const paymentModal = getModal(page, "Ghi nhận thanh toán");
  await selectCustomOption(paymentModal, "Cách giao dịch", { value: "cash" });
  await paymentModal.getByRole("button", { name: "Ghi nhận khoản thu" }).click();
  await expect(paymentModal.getByText(/Trình duyệt chưa thể lưu hoặc điều phối/)).toBeVisible();

  const peer = await context.newPage();
  await peer.addInitScript(() => Object.defineProperty(navigator, "locks", { value: undefined }));
  await peer.goto(url);
  await peer.getByRole("button", { name: "Đối chiếu khoản thu" }).click();
  await expect(peer.getByRole("button", { name: "Ghi nhận khoản thu" })).toBeDisabled();
  expect(fixture.attempts(root + url + "/payments", "POST")).toHaveLength(0);
});

test("N3 retention expiry moves a pending replay to manual reconciliation", async ({ page }) => {
  const fixture = await setup(page);
  const url = "/orders/" + orderId;
  await page.goto(url);
  await page.getByText("Ghi nhận thanh toán", { exact: true }).click();
  const paymentModal = getModal(page, "Ghi nhận thanh toán");
  await selectCustomOption(paymentModal, "Cách giao dịch", { value: "cash" });
  await paymentModal.getByRole("button", { name: "Ghi nhận khoản thu" }).click();
  const retry = paymentModal.getByRole("button", { name: "Thử lại yêu cầu cũ" });
  await expect(retry).toBeVisible();
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + 48 * 60 * 60 * 1000;
  });
  await retry.click();
  await expect(paymentModal.getByRole("button", { name: "Kết thúc đối chiếu" })).toBeDisabled();
  expect(fixture.attempts(root + url + "/payments", "POST")).toHaveLength(1);
});

test("N3 retention expiring during CSRF retrieval prevents mutation dispatch", async ({ page }) => {
  const fixture = await setup(page);
  const url = "/orders/" + orderId;
  await page.goto(url);
  await page.getByText("Ghi nhận thanh toán", { exact: true }).click();
  const paymentModal = getModal(page, "Ghi nhận thanh toán");
  await selectCustomOption(paymentModal, "Cách giao dịch", { value: "cash" });
  await paymentModal.getByRole("button", { name: "Ghi nhận khoản thu" }).click();
  const retry = paymentModal.getByRole("button", { name: "Thử lại yêu cầu cũ" });
  await expect(retry).toBeVisible();
  await page.route("**/admin/auth/csrf", async route => {
    await page.evaluate(() => {
      const now = Date.now;
      Date.now = () => now() + 48 * 60 * 60 * 1000;
    });
    await route.fulfill({ json: { token: "csrf-after-deadline", actorId: uuid(101) } });
  });
  await retry.click();
  await expect(paymentModal.getByRole("button", { name: "Kết thúc đối chiếu" })).toBeDisabled();
  expect(fixture.attempts(root + url + "/payments", "POST")).toHaveLength(1);
});

test("N4 resolving a same-field conflict preserves the independent change", async ({ page }) => {
  const fixture = await setup(page, { order: { shipments: [shipment], status: "shipping" },
    shipmentConflict: { trackingCode: "REMOTE-TRACKING", shippingCostVnd: 20000 } });
  await page.goto("/orders/" + orderId);
  await page.getByText("Sửa mã và phí vận đơn", { exact: true }).click();
  await page.getByLabel("Phí giao thực trả mới (₫)").fill("10000");
  const save = page.getByRole("button", { name: "Lưu mã và phí" });
  await save.click();
  await page.getByRole("button", { name: "Tải phiên bản mới" }).click();
  await expect(save).toBeDisabled();
  await expect(page.getByLabel("Mã vận đơn mới")).toHaveValue("REMOTE-TRACKING");
  await page.getByRole("button", { name: "Giữ giá trị đã nhập" }).click();
  await save.click();
  const path = root + "/shipments/" + shipmentId;
  await expect.poll(() => fixture.attempts(path, "PATCH").map(call => call.body)).toEqual([
    { rowVersion: "s1", shippingCostVnd: 10000 }, { rowVersion: "s2", shippingCostVnd: 10000 }
  ]);
  await expect(page.getByText("REMOTE-TRACKING", { exact: true })).toBeVisible();
});

test("N3 simultaneous submits in two tabs reserve one pending operation", async ({ page, context }) => {
  const fixture = await setup(page);
  const url = "/orders/" + orderId;
  const path = root + url + "/payments";
  const peer = await context.newPage();
  const release = Promise.withResolvers<void>();
  let dispatched = 0;
  await context.route("**" + path, async route => {
    dispatched++;
    await release.promise;
    await route.fallback();
  });
  for (const tab of [page, peer]) {
    await tab.goto(url);
    await tab.getByText("Ghi nhận thanh toán", { exact: true }).click();
    await selectCustomOption(getModal(tab, "Ghi nhận thanh toán"), "Cách giao dịch", { value: "cash" });
  }
  const buttons = [page, peer].map(tab => tab.getByRole("button", { name: "Ghi nhận khoản thu" }));
  await Promise.all(buttons.map(button => button.evaluate(element => (element as HTMLButtonElement).form!.requestSubmit())));
  try {
    await expect.poll(() => dispatched).toBe(1);
    await expect(page.getByRole("textbox", { name: "Ghi chú thu tiền" })).toBeDisabled();
    await expect(peer.getByRole("textbox", { name: "Ghi chú thu tiền" })).toBeDisabled();
  } finally { release.resolve(); }
  await expect.poll(() => fixture.attempts(path, "POST").length).toBe(1);
  expect(dispatched).toBe(1);
});

test("F3 an unresolved return remains blocked after logout and reopening", async ({ page, context }) => {
  const fixture = await setup(page, { permissions: owner, roles: ["owner"], returnFailure: true,
    order: { status: "delivered", deliveredAt: time } });
  const url = "/orders/" + orderId;
  await page.goto(url);
  await page.getByText("Tạo phiếu đổi trả", { exact: true }).click();
  const returnModal = getModal(page, "Tạo phiếu đổi trả");
  await returnModal.getByLabel("Mô tả tình trạng").fill("Mô tả riêng của phiếu");
  await returnModal.getByLabel("Trà sen · TRA-01").fill("1");
  await returnModal.getByLabel("Áp dụng ngoại lệ khi quá hạn hoặc thiếu bằng chứng").check();
  await returnModal.getByLabel("Lý do ngoại lệ").fill("Lý do ngoại lệ riêng");
  await returnModal.getByRole("button", { name: "Lưu phiếu đổi trả" }).click();
  await expect(returnModal.getByRole("button", { name: "Thử lại yêu cầu cũ" })).toBeVisible();
  await closeModal(returnModal);

  let signedOut = false;
  await context.route("**/admin/auth/me", route => signedOut
    ? route.fulfill({ status: 401, json: { code: "unauthenticated" } }) : route.fallback());
  await context.route("**/admin/auth/logout", async route => {
    signedOut = true;
    await route.fulfill({ status: 204 });
  });
  await page.getByRole("button", { name: /Tài khoản Nhân viên kiểm thử/ }).click();
  await page.getByRole("menuitem", { name: "Đăng xuất" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Xác nhận đăng xuất" }).click();
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
  const state = await page.evaluate(() => JSON.stringify([Object.entries(localStorage), Object.entries(sessionStorage)]));
  const [request] = fixture.attempts(root + "/returns", "POST");
  expect(state).toContain("create-return");
  for (const value of [request.key, request.body.description, request.body.overrideReason]) expect(state).not.toContain(value);

  await page.close();
  signedOut = false;
  const reopened = await context.newPage();
  await reopened.goto(url);
  await reopened.getByRole("button", { name: "Đối chiếu phiếu đổi trả" }).click();
  await expect(reopened.getByRole("button", { name: "Lưu phiếu đổi trả" })).toBeDisabled();
  expect(fixture.attempts(root + "/returns", "POST")).toHaveLength(1);
});

test("expired payment replay keeps its marker and requires manual reconciliation", async ({ page }) => {
  await setup(page);
  const url = "/orders/" + orderId;
  const paymentPath = root + url + "/payments";
  const writes: { key: string | null; mode: string | null; body: unknown }[] = [];
  await page.route("**" + paymentPath, async route => {
    const request = route.request();
    writes.push({
      key: await request.headerValue("idempotency-key"),
      mode: await request.headerValue("idempotency-mode"),
      body: request.postDataJSON()
    });
    if (writes.length === 1) await route.abort();
    else await route.fulfill({ status: 409, json: { code: "idempotency_reconciliation_required" } });
  });
  await page.goto(url);
  await page.getByText("Ghi nhận thanh toán", { exact: true }).click();
  const paymentModal = getModal(page, "Ghi nhận thanh toán");
  await selectCustomOption(paymentModal, "Cách giao dịch", { value: "cash" });
  await paymentModal.getByRole("button", { name: "Ghi nhận khoản thu" }).click();
  const retry = paymentModal.getByRole("button", { name: "Thử lại yêu cầu cũ" });
  await expect(retry).toBeVisible();
  const markers = () => page.evaluate(() => Object.entries(localStorage).filter(([key]) => key.includes(":payment:")));
  const before = await markers();
  expect(before).toHaveLength(1);
  await page.evaluate(() => {
    const now = Date.now;
    Date.now = () => now() + (48 * 60 * 60 - 60) * 1000;
  });
  await retry.click();
  const acknowledge = paymentModal.getByRole("button", { name: "Kết thúc đối chiếu" });
  await expect(acknowledge).toBeDisabled();
  await expect(retry).toHaveCount(0);
  expect(writes[0].key).toBeTruthy();
  expect(writes[0].mode).toBeNull();
  expect(writes).toEqual([writes[0], { ...writes[0], mode: "replay-only" }]);
  expect(await markers()).toEqual(before);
  await page.reload();
  await page.getByRole("button", { name: "Đối chiếu khoản thu" }).click();
  await expect(paymentModal.getByRole("button", { name: "Ghi nhận khoản thu" })).toBeDisabled();
  await expect(acknowledge).toBeDisabled();
  expect(writes).toHaveLength(2);
});

test("P3-03 displays paymentDueAt and extends payment for eligible web bank_transfer orders across reload", async ({ page }) => {
  const initialDue = "2026-11-21T03:00:00Z";
  const extendedDue = "2026-11-22T03:00:00Z";
  const formatVn = (iso: string) =>
    new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" }).format(new Date(iso));

  const fixture = await setup(page, {
    order: {
      origin: "web",
      salesChannel: "web",
      paymentMethod: "bank_transfer",
      status: "pending",
      paymentStatus: "unpaid",
      paymentDueAt: initialDue,
      isExpiring: true
    }
  });

  await page.goto("/orders/" + orderId);
  await expect(page.getByRole("heading", { name: "Hạn thanh toán" })).toBeVisible();
  await expect(page.getByText(formatVn(initialDue), { exact: true })).toBeVisible();
  await expect(page.getByText("Sắp hết hạn thanh toán", { exact: true })).toBeVisible();

  await page.getByText("Gia hạn thanh toán", { exact: true }).click();
  await page.getByLabel("Số giờ gia hạn (1–72)").fill("24");
  await page.getByLabel("Lý do gia hạn thanh toán").fill("Khách hẹn chuyển khoản vào sáng mai");
  await page.getByRole("button", { name: "Xác nhận gia hạn" }).click();

  await expect(page.getByText(formatVn(extendedDue), { exact: true })).toBeVisible();
  await expect(page.getByText("Sắp hết hạn thanh toán", { exact: true })).toHaveCount(0);

  const calls = fixture.attempts(root + "/orders/" + orderId + "/extend-payment", "POST");
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    csrf: "test-csrf",
    body: { rowVersion: "v1", hours: 24, reason: "Khách hẹn chuyển khoản vào sáng mai" }
  });

  await page.reload();
  await expect(page.getByText(formatVn(extendedDue), { exact: true })).toBeVisible();
});

test("P3-03 hides extend-payment when actor lacks orders.write or order is ineligible", async ({ page }) => {
  const initialDue = "2026-11-21T03:00:00Z";
  await setup(page, {
    permissions: readOnly,
    order: {
      origin: "web",
      salesChannel: "web",
      paymentMethod: "bank_transfer",
      status: "pending",
      paymentStatus: "unpaid",
      paymentDueAt: initialDue
    }
  });
  await page.goto("/orders/" + orderId);
  await expect(page.getByRole("heading", { name: "Hạn thanh toán" })).toBeVisible();
  await expect(page.getByText("Gia hạn thanh toán", { exact: true })).toHaveCount(0);

  await page.context().unrouteAll();
  await setup(page, {
    order: {
      origin: "web",
      salesChannel: "web",
      paymentMethod: "bank_transfer",
      status: "pending",
      paymentStatus: "partially_paid",
      paidVnd: 50000,
      remainingToPayVnd: 100000,
      paymentDueAt: initialDue
    }
  });
  await page.reload();
  await expect(page.getByText("Gia hạn thanh toán", { exact: true })).toBeVisible();

  await page.context().unrouteAll();
  await setup(page, {
    order: {
      origin: "admin",
      salesChannel: "phone",
      paymentMethod: "bank_transfer",
      status: "pending",
      paymentStatus: "unpaid",
      paymentDueAt: null
    }
  });
  await page.reload();
  await expect(page.getByRole("heading", { name: "Hạn thanh toán" })).toHaveCount(0);
  await expect(page.getByText("Gia hạn thanh toán", { exact: true })).toHaveCount(0);
});

test("the order list refreshes every minute and keeps what is being typed", async ({ page }) => {
  await page.clock.install();
  const fx = await setup(page);
  const reads = () => fx.calls.filter(call => call.path === root + "/orders" && call.method === "GET").length;
  await page.goto("/orders");
  await expect(page.getByText("DH-001").first()).toBeVisible();
  const before = reads();
  const from = page.getByRole("searchbox").first();
  await from.focus();
  await page.clock.fastForward(61_000);
  await expect.poll(reads).toBeGreaterThan(before);
  await from.fill("Nguyễn");
  await expect(from).toHaveValue("Nguyễn");
  await expect(from).toBeFocused();
});

test("order filters and page stay in the address, the searched person never does", async ({ page }) => {
  const fixture = await setup(page);
  const lists = () => fixture.calls.filter(call => call.path === root + "/orders" && call.method === "GET").map(call => new URLSearchParams(call.search));
  await page.goto("/orders");
  await page.getByRole("button", { name: "Chờ xác nhận", exact: true }).click();
  await expect(page).toHaveURL(/\/orders\?status=pending$/);
  await page.getByRole("button", { name: "Trang sau" }).click();
  await expect(page).toHaveURL(/\/orders\?status=pending&page=2$/);

  await page.reload();
  await expect(page.getByRole("button", { name: "Chờ xác nhận", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => lists().at(-1)?.get("page")).toBe("2");
  expect(lists().at(-1)?.get("status")).toBe("pending");

  await page.getByRole("searchbox").fill(phone);
  await expect.poll(() => fixture.attempts(root + "/orders/search", "POST").at(-1)?.body.q).toBe(phone);
  await expect(page).toHaveURL(/\/orders\?status=pending$/);

  // The menu link shows the whole list again.
  await page.getByRole("button", { name: "Tất cả", exact: true }).click();
  await expect(page).toHaveURL(/\/orders$/);
});

test("opening an order from page 2 while a search is being typed is not cancelled", async ({ page }) => {
  await setup(page);
  await slowNavigation(page, `/orders/${nextId}`);
  await page.goto("/orders?page=2");
  const link = page.locator(`a[href="/orders/${nextId}"]:visible`).first();
  await expect(link).toBeVisible();
  await page.getByRole("searchbox").fill("Lan");
  await link.click();
  await expect(page).toHaveURL(new RegExp(`/orders/${nextId}$`));
});

test("a page number past the end of the order list shows the last page", async ({ page }) => {
  await setup(page);
  await page.goto("/orders?status=pending&page=9");
  await expect(page).toHaveURL(/\/orders\?status=pending&page=2$/);
  await expect(page.getByText("Trang 2 / 2", { exact: true })).toBeVisible();
});

test("an order waiting for COD money warns before a payment is typed in and does not fill the amount", async ({ page }) => {
  const waiting = { ...payment, method: "cod" as const, status: "awaiting_settlement" as const, receivedAt: null, amountVnd: 150000 };
  await setup(page, { permissions: owner, roles: ["owner"], order: { status: "delivered", payments: [waiting], remainingToPayVnd: 150000 } });
  await page.goto("/orders/" + orderId);
  await page.getByRole("button", { name: "Ghi nhận thanh toán", exact: true }).click();
  const modal = getModal(page, "Ghi nhận thanh toán");
  await expect(modal.getByRole("alert").filter({ hasText: "đang chờ hãng vận chuyển trả 150.000" })).toBeVisible();
  await expect(modal.getByRole("link", { name: "Mở màn Đối soát" })).toHaveAttribute("href", "/orders/settlements?type=cod");
  await expect(modal.getByRole("spinbutton", { name: "Số tiền (₫)", exact: true })).toHaveValue("");
  await expect(modal.getByLabel("Mã giao dịch ngân hàng")).toHaveAttribute("maxlength", "128");
});
