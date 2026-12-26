const crypto = require("node:crypto");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { expect } = require("@playwright/test");

const runtime = JSON.parse(fs.readFileSync(process.env.E2E_RUNTIME_CONFIG, "utf8"));
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
// The server accepts each TOTP step once. Both spec files sign the Owner in, so the last step lives in a file.
const totpStepPath = path.join(path.dirname(process.env.E2E_RUNTIME_CONFIG), "last-totp-step");

function lastUsedTotpStep() {
  const seeded = Number(runtime.owner.lastUsedTotpStep ?? -1);
  return fs.existsSync(totpStepPath) ? Math.max(seeded, Number(fs.readFileSync(totpStepPath, "utf8"))) : seeded;
}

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
  const targetStep = Math.max(nowStep, lastUsedTotpStep() + 1);
  while (targetStep > nowStep + 1) {
    const waitMs = (nowStep + 1) * 30 * 1000 - Date.now() + 200;
    await new Promise((resolve) => setTimeout(resolve, Math.max(100, Math.min(waitMs, 5000))));
    nowStep = Math.floor(Date.now() / 1000 / 30);
  }
  fs.writeFileSync(totpStepPath, String(targetStep));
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

async function loginSalesOverHttps(page) {
  await page.goto(`${runtime.adminOrigin}/login`, { waitUntil: "networkidle" });
  await page.getByLabel("Email công việc", { exact: true }).fill(runtime.sales.email);
  await page.locator('input[name="password"]').fill(runtime.sales.password);
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(page).not.toHaveURL(/\/login$/, { timeout: 20_000 });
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

/** Gives a browser context its own address, as a separate customer has (see lib/https-proxy.mjs). */
async function actAsNewVisitor(context) {
  const ip = `10.${crypto.randomInt(256)}.${crypto.randomInt(256)}.${crypto.randomInt(1, 255)}`;
  await context.setExtraHTTPHeaders({ "x-e2e-visitor-ip": ip });
}

async function placeStoreOrder(page, { productSlug, contactName, contactPhone, contactEmail, addressLine, paymentMethod }) {
  await actAsNewVisitor(page.context());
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

async function chooseOption(page, label, option) {
  await page.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option }).click();
}

/** Confirms an order over the phone and hands its goods to a carrier. */
async function confirmAndShip(page, orderCode) {
  await openAdminOrderByCode(page, orderCode);
  await page.getByRole("button", { name: "Xác nhận đơn" }).click();
  const confirm = page.getByRole("dialog", { name: "Xác nhận đơn hàng" });
  await confirm.getByLabel("Đã gọi xác nhận với khách").check();
  await confirm.getByLabel("Ghi chú cuộc gọi").fill("Khách đồng ý nhận hàng");
  await confirm.getByRole("button", { name: "Xác nhận", exact: true }).click();
  await expect(adminOrderHeader(page, orderCode)).toContainText("Đã xác nhận");
  await page.getByRole("button", { name: "Tạo vận đơn" }).click();
  await page.getByLabel("Hãng vận chuyển").fill("Hãng E2E");
  await page.getByRole("button", { name: "Lưu vận đơn" }).click();
}

/** Records one shipment step; without a status it takes the one the form offers first. */
async function recordStep(page, status, submit, reason) {
  await page.getByRole("button", { name: "Cập nhật trạng thái vận đơn" }).click();
  if (status) await chooseOption(page, "Trạng thái vận đơn mới", status);
  if (reason) await page.getByLabel(reason.label).fill(reason.text);
  await page.getByRole("dialog").getByRole("button", { name: submit }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

module.exports = {
  runtime,
  execPsql,
  waitForEmail,
  loginAdminOverHttps,
  loginSalesOverHttps,
  openAdminOrderByCode,
  adminOrderHeader,
  actAsNewVisitor,
  placeStoreOrder,
  chooseOption,
  confirmAndShip,
  recordStep
};
