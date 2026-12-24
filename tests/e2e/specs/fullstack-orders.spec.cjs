const crypto = require("node:crypto");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const { test, expect } = require("@playwright/test");

const runtime = JSON.parse(fs.readFileSync(process.env.E2E_RUNTIME_CONFIG, "utf8"));
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
let lastUsedTotpStep = Number(runtime.owner.lastUsedTotpStep ?? -1);

function decodeBase32(input) {
  const cleaned = input.replace(/[\s=-]/g, "").toUpperCase();
  const bytes = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of cleaned) {
    const val = BASE32_ALPHABET.indexOf(ch);
    if (val < 0) throw new Error(`Invalid Base32 char: ${ch}`);
    buffer = (buffer << 5) | val;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return Buffer.from(bytes);
}

function generateTotpForStep(base32Secret, step) {
  const key = decodeBase32(base32Secret);
  const counter = Buffer.alloc(8);
  counter.writeBigInt64BE(BigInt(step), 0);
  const hmac = crypto.createHmac("sha1", key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

async function nextTotpCode(secret) {
  let nowStep = Math.floor(Date.now() / 1000 / 30);
  const targetStep = Math.max(nowStep, lastUsedTotpStep + 1);
  while (targetStep > nowStep + 1) {
    const waitMs = (nowStep + 1) * 30 * 1000 - Date.now() + 200;
    await new Promise((resolve) => setTimeout(resolve, Math.max(100, Math.min(waitMs, 5000))));
    nowStep = Math.floor(Date.now() / 1000 / 30);
  }
  lastUsedTotpStep = targetStep;
  return generateTotpForStep(secret, targetStep);
}

function execPsql(sql, vars = {}) {
  const args = [
    "exec",
    "-i",
    "-e",
    `PGPASSWORD=${runtime.pg.ownerPassword}`,
    runtime.pg.containerName,
    "psql",
    "-U",
    "tp_owner",
    "-d",
    runtime.pg.dbName,
    "-v",
    "ON_ERROR_STOP=1",
    "-At"
  ];
  for (const [k, v] of Object.entries(vars)) {
    args.push("-v", `${k}=${String(v)}`);
  }
  return execFileSync("docker", args, {
    encoding: "utf8",
    input: sql,
    stdio: ["pipe", "pipe", "pipe"]
  }).trim();
}

async function fetchCapturedEmails(recipient) {
  const url = `${runtime.smtpInspectorUrl}/messages?to=${encodeURIComponent(recipient)}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`SMTP inspector HTTP ${res.status}`);
  const data = await res.json();
  return data.messages || [];
}

async function waitForEmail(recipient, predicate, description, timeoutMs = 25_000) {
  const deadline = Date.now() + timeoutMs;
  let lastMessages = [];
  while (Date.now() < deadline) {
    lastMessages = await fetchCapturedEmails(recipient);
    const matched = lastMessages.find(predicate);
    if (matched) return matched;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error(
    `Timed out waiting for email (${description}) to ${recipient}. Captured (${lastMessages.length}): ${JSON.stringify(
      lastMessages.map((m) => ({ id: m.id, subject: m.subject, to: m.rcptTo }))
    )}`
  );
}

async function loginAdminOverHttps(adminPage) {
  await adminPage.goto(`${runtime.adminOrigin}/login`, { waitUntil: "networkidle" });
  const totpCode = await nextTotpCode(runtime.owner.totpSecret);
  await adminPage.getByLabel("Email công việc", { exact: true }).fill(runtime.owner.email);
  await adminPage.locator('input[name="password"]').fill(runtime.owner.password);
  await adminPage.getByLabel("Mã xác thực TOTP", { exact: true }).fill(totpCode);
  await adminPage.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(adminPage).not.toHaveURL(/\/login$/, { timeout: 20_000 });
}

async function openAdminOrderByCode(adminPage, orderCode) {
  await adminPage.goto(`${runtime.adminOrigin}/orders`, { waitUntil: "networkidle" });
  await adminPage.getByLabel("Tìm đơn theo mã, tên hoặc số điện thoại").fill(orderCode);
  const orderLink = adminPage.getByRole("link", { name: orderCode }).first();
  await expect(orderLink).toBeVisible({ timeout: 15_000 });
  await orderLink.click();
  await expect(adminPage.getByRole("heading", { level: 1, name: orderCode })).toBeVisible({
    timeout: 15_000
  });
}

function adminOrderHeader(adminPage, orderCode) {
  return adminPage
    .locator("#main-content header")
    .filter({ has: adminPage.getByRole("heading", { level: 1, name: orderCode }) })
    .first();
}

async function placeStoreOrder(page, { productSlug, contactName, contactPhone, contactEmail, addressLine, paymentMethod }) {
  await page.goto(`${runtime.shopOrigin}/san-pham/${productSlug}`, { waitUntil: "networkidle" });
  await expect(page.getByTestId("pdp-availability")).toContainText("Còn hàng");
  await page.getByTestId("pdp-add-to-cart").click();
  await expect(page.getByTestId("pdp-cart-feedback")).toContainText("Đã thêm");

  await page.goto(`${runtime.shopOrigin}/thanh-toan`, { waitUntil: "networkidle" });
  // The customer picks the province and the ward; the total appears once the province is known.
  await page.locator("#shipping-province").selectOption({ index: 1 });
  await expect(page.getByTestId("checkout-total-vnd")).toBeVisible();
  await page.locator("#shipping-ward").selectOption({ index: 1 });

  await page.locator("#contact-name").fill(contactName);
  await page.locator("#contact-phone").fill(contactPhone);
  await page.locator("#contact-email").fill(contactEmail);
  await page.locator("#shipping-address").fill(addressLine);

  await page.locator(`input[name="paymentMethod"][value="${paymentMethod}"]`).check();
  await page.locator("#checkout-accept-terms").check();
  await page.getByTestId("checkout-submit-btn").click();

  await expect(page).toHaveURL(/\/dat-hang-thanh-cong\/TP[0-9]{6}[A-Z0-9]{4}$/, { timeout: 20_000 });
  const orderCode = (await page.getByTestId("confirm-order-code").textContent()).trim();
  expect(orderCode).toMatch(/^TP[0-9]{6}[A-Z0-9]{4}$/);
  return orderCode;
}

test.describe.serial("P3-11 Full-Stack E2E (COD, QR -> auto-confirm, QR expiry)", () => {
  /** @type {import('@playwright/test').BrowserContext} */
  let adminContext;
  /** @type {import('@playwright/test').Page} */
  let adminPage;

  test.beforeAll(async ({ browser }) => {
    adminContext = await browser.newContext();
    adminPage = await adminContext.newPage();
    await loginAdminOverHttps(adminPage);
  });

  test.afterAll(async () => {
    if (adminContext) {
      await adminContext.close();
    }
  });

  test("Flow 1: Customer places COD order -> confirmation email captured -> visible in Admin as pending COD", async ({
    browser
  }) => {
    const shopContext = await browser.newContext();
    const page = await shopContext.newPage();
    const buyerEmail = "cod-buyer@teapremium.local";
    try {
      const orderCode = await placeStoreOrder(page, {
        productSlug: runtime.products.cod.slug,
        contactName: "Nguyễn Văn COD",
        contactPhone: "0901234561",
        contactEmail: buyerEmail,
        addressLine: "12 Lê Lợi, Quận 1",
        paymentMethod: "cod"
      });

      // COD order should NOT render a VietQR card.
      await expect(page.getByTestId("vietqr-image")).toHaveCount(0);

      // Fake SMTP must receive the customer order-placed email containing the order code.
      const email = await waitForEmail(
        buyerEmail,
        (m) =>
          (m.subject.includes(orderCode) || m.textBody.includes(orderCode) || m.htmlBody.includes(orderCode)),
        `COD order confirmation for ${orderCode}`
      );
      expect(email.rcptTo).toContain(buyerEmail);
      expect(`${email.subject}\n${email.textBody}`).toContain(orderCode);

      // Admin verifies the COD order over HTTPS + TOTP session.
      await openAdminOrderByCode(adminPage, orderCode);
      const orderHeader = adminOrderHeader(adminPage, orderCode);
      await expect(orderHeader).toContainText("Chờ xác nhận");
      await expect(orderHeader).toContainText("Chưa thanh toán");
      await expect(adminPage.locator("#order-payments")).toContainText("Thu hộ COD");
    } finally {
      await shopContext.close();
    }
  });

  test("Flow 2 (AC-P3-03): Customer places VietQR order -> Admin records full payment -> auto-confirmed + email + customer lookup", async ({
    browser
  }) => {
    const shopContext = await browser.newContext();
    const page = await shopContext.newPage();
    const buyerEmail = "qr-buyer@teapremium.local";
    const buyerPhone = "0901234562";
    try {
      const orderCode = await placeStoreOrder(page, {
        productSlug: runtime.products.qr.slug,
        contactName: "Trần Thị VietQR",
        contactPhone: buyerPhone,
        contactEmail: buyerEmail,
        addressLine: "45 Đồng Khởi, Quận 1",
        paymentMethod: "bank_transfer"
      });

      // Confirmation page must render local VietQR PNG data URL & exact transfer content.
      const qrImg = page.getByTestId("vietqr-image");
      await expect(qrImg).toBeVisible();
      const qrSrc = await qrImg.getAttribute("src");
      expect(qrSrc).toMatch(/^data:image\/png;base64,/);
      await expect(page.getByTestId("vietqr-transfer-content")).toHaveText(orderCode);

      const placedEmail = await waitForEmail(
        buyerEmail,
        (m) =>
          (m.subject.includes(orderCode) || m.textBody.includes(orderCode) || m.htmlBody.includes(orderCode)),
        `QR order placed email for ${orderCode}`
      );

      // Admin records full bank_transfer payment -> order auto-transitions to confirmed + paid.
      await openAdminOrderByCode(adminPage, orderCode);
      const orderHeader = adminOrderHeader(adminPage, orderCode);
      const paymentSection = adminPage.locator("#order-payments");
      await expect(paymentSection).toContainText("Chuyển khoản");
      await paymentSection.getByRole("button", { name: "Ghi nhận thanh toán" }).click();
      const paymentModal = adminPage.getByRole("dialog", { name: "Ghi nhận thanh toán" });
      await expect(paymentModal).toBeVisible();
      const methodTrigger = paymentModal.getByRole("combobox", { name: "Cách giao dịch" });
      await methodTrigger.click();
      const methodListboxId = await methodTrigger.getAttribute("aria-controls");
      const methodListbox = methodListboxId
        ? adminPage.locator(`[id="${methodListboxId}"]`)
        : adminPage.locator('[data-ui-select-content="true"] [role="listbox"]').last();
      await methodListbox.locator('[role="option"][data-value="bank_transfer"]').click();
      await expect(methodTrigger).toHaveAttribute("aria-expanded", "false");
      await paymentModal.locator('input[name="bankReference"]').fill(`VCB-E2E-${orderCode}`);
      await paymentModal.getByRole("button", { name: "Ghi nhận khoản thu" }).click();

      await expect(paymentModal).toBeHidden({ timeout: 15_000 });
      await expect(adminPage.getByText("Đã ghi nhận khoản thu.")).toBeVisible({ timeout: 15_000 });
      await expect(orderHeader).toContainText("Đã xác nhận", { timeout: 15_000 });
      await expect(orderHeader).toContainText("Đã thanh toán", { timeout: 15_000 });

      // Fake SMTP must receive a second distinct email for payment received / auto-confirmation.
      const paymentEmail = await waitForEmail(
        buyerEmail,
        (m) =>
          m.id !== placedEmail.id &&
          m.subject !== placedEmail.subject &&
          (m.subject.includes(orderCode) || m.textBody.includes(orderCode) || m.htmlBody.includes(orderCode)),
        `payment-received auto-confirm email for ${orderCode}`
      );
      expect(paymentEmail.rcptTo).toContain(buyerEmail);
      expect(paymentEmail.subject).not.toBe(placedEmail.subject);

      // Customer checks /tra-cuu-don with orderCode + phone and sees confirmed & paid.
      await page.goto(`${runtime.shopOrigin}/tra-cuu-don`, { waitUntil: "networkidle" });
      await page.locator("#lookup-code").fill(orderCode);
      await page.locator("#lookup-phone").fill(buyerPhone);
      await page.getByTestId("lookup-submit-btn").click();
      await expect(page.getByTestId("lookup-order-result")).toBeVisible();
      await expect(page.getByTestId("lookup-status-label")).toContainText("Đã xác nhận");
      await expect(page.getByTestId("lookup-order-result")).toContainText("Đã thanh toán");
    } finally {
      await shopContext.close();
    }
  });

  test("Flow 3 (AC-P3-02): Overdue unpaid VietQR order auto-cancels -> releases stock -> product back in stock -> cancellation email sent", async ({
    browser
  }) => {
    const shopContext = await browser.newContext();
    const page = await shopContext.newPage();
    const buyerEmail = "expire-buyer@teapremium.local";
    const expireProduct = runtime.products.expire;
    try {
      const orderCode = await placeStoreOrder(page, {
        productSlug: expireProduct.slug,
        contactName: "Lê Văn Quá Hạn",
        contactPhone: "0901234563",
        contactEmail: buyerEmail,
        addressLine: "88 Hai Bà Trưng, Quận 1",
        paymentMethod: "bank_transfer"
      });

      await expect(page.getByTestId("vietqr-image")).toBeVisible();

      const placedEmail = await waitForEmail(
        buyerEmail,
        (m) =>
          (m.subject.includes(orderCode) || m.textBody.includes(orderCode) || m.htmlBody.includes(orderCode)),
        `initial order email for ${orderCode}`
      );

      // Verify stock reservation is active and available stock is 0 (on_hand=1, reserved=1).
      const stockBeforeExpiry = execPsql(
        `SELECT on_hand || ':' || reserved FROM inventory.stock_levels WHERE variant_id = :'variant_id'::uuid;`,
        { variant_id: expireProduct.variantId }
      );
      expect(stockBeforeExpiry).toBe("1:1");

      // Wait for Storefront revalidateTag outbox delivery so product page reflects out_of_stock.
      await expect
        .poll(
          async () => {
            await page.goto(`${runtime.shopOrigin}/san-pham/${expireProduct.slug}`, { waitUntil: "networkidle" });
            return (await page.getByTestId("pdp-availability").textContent())?.trim() || "";
          },
          { timeout: 15_000, intervals: [500, 1000] }
        )
        .toContain("Hết hàng");
      await expect(page.getByTestId("pdp-add-to-cart")).toHaveCount(0);

      // Backdate payment_due_at directly on ephemeral PG17 (NO HTTP fake-clock endpoint).
      const updatedCount = execPsql(
        `WITH u AS (
           UPDATE sales.orders
           SET payment_due_at = now() - interval '5 minutes'
           WHERE code = :'order_code'
           RETURNING 1
         ) SELECT count(*) FROM u;`,
        { order_code: orderCode }
      );
      expect(updatedCount).toBe("1");

      // Wait for real ExpireUnpaidOrdersJob (poll interval 2s in CI) to cancel the overdue order.
      await expect
        .poll(
          () =>
            execPsql(
              `SELECT status || ':' || coalesce(status_reason, '') FROM sales.orders WHERE code = :'order_code';`,
              { order_code: orderCode }
            ),
          { timeout: 20_000, intervals: [500, 1000] }
        )
        .toBe("cancelled:payment_expired");

      // Verify reservation released & stock_levels.reserved back to 0.
      const resState = execPsql(
        `SELECT r.status || ':' || coalesce(r.close_reason, '')
         FROM inventory.reservations r
         JOIN sales.order_lines ol ON ol.id = r.order_line_id
         JOIN sales.orders o ON o.id = ol.order_id
         WHERE o.code = :'order_code';`,
        { order_code: orderCode }
      );
      expect(resState).toBe("released:payment_expired");

      const stockAfterExpiry = execPsql(
        `SELECT on_hand || ':' || reserved FROM inventory.stock_levels WHERE variant_id = :'variant_id'::uuid;`,
        { variant_id: expireProduct.variantId }
      );
      expect(stockAfterExpiry).toBe("1:0");

      // Verify cancellation is visible in Admin UI with payment_expired reason.
      await openAdminOrderByCode(adminPage, orderCode);
      await expect(adminOrderHeader(adminPage, orderCode)).toContainText("Đã hủy");
      await expect(adminPage.locator("#order-history")).toContainText("payment_expired");

      // Verify cancellation email delivered to customer via fake SMTP.
      const cancelEmail = await waitForEmail(
        buyerEmail,
        (m) =>
          m.id !== placedEmail.id &&
          m.subject !== placedEmail.subject &&
          (m.subject.includes(orderCode) || m.textBody.includes(orderCode) || m.htmlBody.includes(orderCode)),
        `cancellation email for expired order ${orderCode}`
      );
      expect(cancelEmail.rcptTo).toContain(buyerEmail);
      expect(cancelEmail.subject).not.toBe(placedEmail.subject);

      // Verify Storefront product returns to in_stock and can be added to cart again!
      await expect
        .poll(
          async () => {
            await page.goto(`${runtime.shopOrigin}/san-pham/${expireProduct.slug}`, { waitUntil: "networkidle" });
            return (await page.getByTestId("pdp-availability").textContent())?.trim() || "";
          },
          { timeout: 15_000, intervals: [500, 1000] }
        )
        .toContain("Còn hàng");

      await page.getByTestId("pdp-add-to-cart").click();
      await expect(page.getByTestId("pdp-cart-feedback")).toContainText("Đã thêm");
    } finally {
      await shopContext.close();
    }
  });
});
