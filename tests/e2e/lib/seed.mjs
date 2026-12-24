import crypto from "node:crypto";
import https from "node:https";
import { execFileSync } from "node:child_process";
import { currentTotpStep, generateTotpForStep } from "./totp.mjs";

const OWNER_EMAIL = "owner@teapremium.local";
const INITIAL_PASSWORD = "InitE2ePassword!2026";
const OWNER_PASSWORD = "FinalE2ePassword!2026";
const SALES_EMAIL = "sales@teapremium.local";
const SALES_PASSWORD = "SalesE2ePassword!2026";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Runs `dotnet <apiDll> bootstrap-owner` inside a real POSIX PTY so BootstrapOwnerConsole's
 * Console.IsInputRedirected guard passes naturally without weakening production code.
 */
function bootstrapOwnerWithPty({ apiDllPath, appConnectionString, repoRoot }) {
  const pyScript = [
    "import os, pty, select, subprocess, sys, time",
    "cmd = sys.argv[1:]",
    "email = os.environ['E2E_BOOTSTRAP_EMAIL']",
    "pw = os.environ['E2E_BOOTSTRAP_PW']",
    "master, slave = pty.openpty()",
    "proc = subprocess.Popen(cmd, stdin=slave, stdout=slave, stderr=slave, close_fds=True)",
    "os.close(slave)",
    "buf = b''",
    "sent = [False, False, False]",
    "deadline = time.time() + 60",
    "while time.time() < deadline:",
    "    r, _, _ = select.select([master], [], [], 0.2)",
    "    if r:",
    "        try:",
    "            chunk = os.read(master, 4096)",
    "        except OSError:",
    "            break",
    "        if not chunk:",
    "            break",
    "        buf += chunk",
    "        text = buf.decode('utf-8', errors='replace')",
    "        if not sent[0] and 'Owner email:' in text:",
    "            os.write(master, (email + '\\n').encode('utf-8'))",
    "            sent[0] = True",
    "        if sent[0] and not sent[1] and 'Owner password (hidden):' in text:",
    "            os.write(master, (pw + '\\n').encode('utf-8'))",
    "            sent[1] = True",
    "        if sent[1] and not sent[2] and 'Confirm password (hidden):' in text:",
    "            os.write(master, (pw + '\\n').encode('utf-8'))",
    "            sent[2] = True",
    "    if proc.poll() is not None:",
    "        break",
    "rc = proc.wait(timeout=15)",
    "os.close(master)",
    "sys.stdout.write(buf.decode('utf-8', errors='replace'))",
    "sys.exit(rc)"
  ].join("\n");

  const out = execFileSync("python3", ["-c", pyScript, "dotnet", apiDllPath, "bootstrap-owner"], {
    cwd: repoRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      ASPNETCORE_ENVIRONMENT: "CI",
      ConnectionStrings__Default: appConnectionString,
      E2E_BOOTSTRAP_EMAIL: OWNER_EMAIL,
      E2E_BOOTSTRAP_PW: INITIAL_PASSWORD
    }
  });
  if (!out.includes("Owner created") && !out.includes("Owner already exists")) {
    throw new Error(`Unexpected bootstrap-owner output: ${out}`);
  }
}

/**
 * Minimal HTTPS client trusting ONLY our ephemeral self-signed cert (zero TLS bypass)
 * and maintaining a cookie jar for Admin HTTPS API calls.
 */
function createAdminHttpsClient({ adminHttpsPort, certPem }) {
  const cookies = new Map();
  const agent = new https.Agent({ ca: certPem, keepAlive: false });

  function updateCookies(setCookieHeaders) {
    if (!setCookieHeaders) return;
    for (const raw of setCookieHeaders) {
      const pair = raw.split(";")[0];
      const eq = pair.indexOf("=");
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const val = pair.slice(eq + 1).trim();
      if (!val || /expires=Thu, 01 Jan 1970/i.test(raw) || /max-age=0/i.test(raw)) {
        cookies.delete(name);
      } else {
        cookies.set(name, val);
      }
    }
  }

  function cookieHeader() {
    return Array.from(cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
  }

  function rawRequest(method, reqPath, body, extraHeaders = {}) {
    return new Promise((resolve, reject) => {
      const payload = body !== undefined ? JSON.stringify(body) : null;
      const headers = {
        Host: `admin.e2e.local:${adminHttpsPort}`,
        Accept: "application/json",
        ...extraHeaders
      };
      const jar = cookieHeader();
      if (jar) headers.Cookie = jar;
      if (payload !== null) {
        headers["Content-Type"] = "application/json";
        headers["Content-Length"] = Buffer.byteLength(payload);
      }

      const req = https.request(
        {
          host: "127.0.0.1",
          port: adminHttpsPort,
          servername: "admin.e2e.local",
          path: reqPath,
          method,
          headers,
          agent
        },
        (res) => {
          updateCookies(res.headers["set-cookie"]);
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            const text = Buffer.concat(chunks).toString("utf8");
            let json = null;
            if (text) {
              try {
                json = JSON.parse(text);
              } catch {
                json = null;
              }
            }
            resolve({ status: res.statusCode || 0, text, json });
          });
        }
      );
      req.on("error", reject);
      if (payload !== null) req.write(payload);
      req.end();
    });
  }

  async function api(method, reqPath, body, extraHeaders = {}) {
    const headers = { ...extraHeaders };
    if (method !== "GET" && method !== "HEAD") {
      const csrf = await rawRequest("GET", "/api/v1/admin/auth/csrf");
      if (csrf.status !== 200 || !csrf.json?.token) {
        throw new Error(`Failed to fetch admin CSRF token: status=${csrf.status} body=${csrf.text}`);
      }
      headers["X-CSRF-TOKEN"] = csrf.json.token;
    }
    const res = await rawRequest(method, reqPath, body, headers);
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Admin API ${method} ${reqPath} failed: status=${res.status} body=${res.text}`);
    }
    return res.json;
  }

  return {
    api,
    clearCookies: () => cookies.clear()
  };
}

/**
 * Seeds minimal, isolated E2E reference data:
 * 1. Bootstraps owner via real CLI + completes password change & RFC 6238 TOTP onboarding over HTTPS.
 * 2. Seeds provinces/wards + 1 public catalog cover asset in ephemeral PG17.
 * 3. Configures site/payment/orders/shipping/notify settings via Admin HTTPS API.
 * 4. Creates 1 category, 1 product type, 1 material, and 3 published products (COD, QR, QR-Expiry) + posts real stock receipt.
 */
export async function seedE2eEnvironment({
  repoRoot,
  apiDllPath,
  pg,
  adminHttpsPort,
  certPem,
  adminImportManifestSha
}) {
  // 1. Bootstrap owner via real CLI (uses tp_app).
  bootstrapOwnerWithPty({
    apiDllPath,
    appConnectionString: pg.appConnectionString,
    repoRoot
  });

  // 2. Seed minimal provinces/wards + matching trusted administrative_data_imports digest + 1 public cover asset row.
  const coverAssetId = crypto.randomUUID();
  const importId = crypto.randomUUID();
  const provinces = [
    { code: "01", name: "Hà Nội", isActive: true, sortOrder: 2 },
    { code: "79", name: "TP Hồ Chí Minh", isActive: true, sortOrder: 1 }
  ];
  const wards = [
    { code: "01001", provinceCode: "01", name: "Phường Trúc Bạch", isActive: true },
    { code: "79001", provinceCode: "79", name: "Phường Bến Nghé", isActive: true }
  ];
  const catalogDigestPayload = JSON.stringify([
    "vn-admin-catalog/1",
    provinces.map((p) => [p.code, p.name, p.isActive, p.sortOrder]),
    wards.map((w) => [w.code, w.provinceCode, w.name, w.isActive])
  ]);
  const catalogSha = crypto.createHash("sha256").update(catalogDigestPayload, "utf8").digest("hex");
  const csvSha = crypto.createHash("sha256").update("e2e-csv", "utf8").digest("hex");
  const planSha = crypto.createHash("sha256").update("e2e-plan", "utf8").digest("hex");

  pg.execPsql(
    `
INSERT INTO platform.provinces (code, name, is_active, sort_order)
VALUES
  ('79', 'TP Hồ Chí Minh', true, 1),
  ('01', 'Hà Nội', true, 2)
ON CONFLICT (code) DO NOTHING;

INSERT INTO platform.wards (code, province_code, name, is_active)
VALUES
  ('79001', '79', 'Phường Bến Nghé', true),
  ('01001', '01', 'Phường Trúc Bạch', true)
ON CONFLICT (code) DO NOTHING;

INSERT INTO platform.administrative_data_imports (
  id, dataset_version, release_order, effective_on, operation, manifest,
  manifest_sha256, csv_sha256, plan_sha256, catalog_sha256, receipt, applied_at
)
VALUES (
  :'import_id', 'e2e-vn-admin-1', 1, '2026-01-01', 'import', '{}'::jsonb,
  :'manifest_sha', :'csv_sha', :'plan_sha', :'catalog_sha', '{}'::jsonb, now()
);

INSERT INTO media.assets (id, storage_key, mime_type, byte_size, width, height, default_alt, purpose)
VALUES (:'asset_id', 'e2e/am-tu-sa-cover.webp', 'image/webp', 2048, 1200, 900, 'Ấm tử sa thủ công Trà Hiên E2E', 'catalog');
`,
    {
      asset_id: coverAssetId,
      import_id: importId,
      manifest_sha: adminImportManifestSha,
      csv_sha: csvSha,
      plan_sha: planSha,
      catalog_sha: catalogSha
    }
  );

  // 3. Complete real HTTPS Admin onboarding (change-password + TOTP setup/verify).
  const admin = createAdminHttpsClient({ adminHttpsPort, certPem });

  await admin.api("POST", "/api/v1/admin/auth/login", {
    email: OWNER_EMAIL,
    password: INITIAL_PASSWORD,
    totpCode: null
  });

  await admin.api("POST", "/api/v1/admin/auth/change-password", {
    currentPassword: INITIAL_PASSWORD,
    newPassword: OWNER_PASSWORD
  });
  admin.clearCookies();

  await admin.api("POST", "/api/v1/admin/auth/login", {
    email: OWNER_EMAIL,
    password: OWNER_PASSWORD,
    totpCode: null
  });

  const totpSetup = await admin.api("POST", "/api/v1/admin/auth/totp/setup");
  const totpSecret = totpSetup.sharedKey;
  if (!totpSecret) {
    throw new Error("Admin TOTP setup did not return sharedKey.");
  }

  // Avoid step boundary rollover while verifying with (step - 1) so seeding login can immediately use (step).
  const secondsIntoWindow = Math.floor(Date.now() / 1000) % 30;
  if (secondsIntoWindow >= 27) {
    await sleep((30 - secondsIntoWindow + 0.5) * 1000);
  }
  const enrollStep = currentTotpStep() - 1;
  const enrollCode = generateTotpForStep(totpSecret, enrollStep);
  await admin.api("POST", "/api/v1/admin/auth/totp/verify", { code: enrollCode });
  admin.clearCookies();

  const seedLoginStep = enrollStep + 1;
  const seedLoginCode = generateTotpForStep(totpSecret, seedLoginStep);
  await admin.api("POST", "/api/v1/admin/auth/login", {
    email: OWNER_EMAIL,
    password: OWNER_PASSWORD,
    totpCode: seedLoginCode
  });

  // 4. Configure Settings via Admin API.
  async function putSettings(group, values) {
    const current = await admin.api("GET", `/api/v1/admin/settings/${group}`);
    await admin.api("PUT", `/api/v1/admin/settings/${group}`, {
      version: current.version,
      values
    });
  }

  await putSettings("site", {
    "site.name": "Trà Hiên"
  });
  await putSettings("payment", {
    "payment.methods_enabled": ["cod", "bank_transfer"],
    "payment.bank": {
      bin: "970436",
      bank_name: "Vietcombank",
      account_number: "0123456789",
      account_name: "TRA HIEN E2E"
    }
  });
  await putSettings("orders", {
    "orders.bank_transfer_hold_hours": 24,
    "orders.auto_confirm_on_full_payment": true,
    "orders.cod_requires_call": true
  });
  await putSettings("shipping", {
    "shipping.flat_fee_vnd": 30000,
    "shipping.free_threshold_vnd": 2000000
  });
  await putSettings("notify", {
    "notify.shop_emails": ["shop-ops@teapremium.local"]
  });

  // 5. Create Category, ProductType, Material via Admin API.
  const category = await admin.api("POST", "/api/v1/admin/categories", {
    name: "Ấm Tử Sa E2E",
    slug: "am-tu-sa-e2e",
    status: "visible",
    sortOrder: 1,
    seoTitle: "Ấm Tử Sa Thủ Công Trà Hiên E2E",
    seoDescription: "Bộ sưu tập ấm tử sa thủ công tinh xảo Trà Hiên dùng cho kiểm thử toàn trình thanh toán và kho hàng."
  });

  const productType = await admin.api("POST", "/api/v1/admin/product-types", {
    code: "am_tra_e2e",
    name: "Ấm trà E2E",
    skuPrefix: "AT",
    sortOrder: 1,
    isActive: true
  });

  const material = await admin.api("POST", "/api/v1/admin/materials", {
    name: "Đất Tử Sa Chu Nê E2E",
    slug: "chu-ne-e2e",
    kind: "clay",
    skuCode: "CN",
    summary: "Đất tử sa chu nê giàu khoáng chất phục vụ kiểm thử E2E.",
    seoTitle: "Chất Liệu Đất Tử Sa Chu Nê E2E",
    seoDescription: "Khám phá chất liệu đất tử sa chu nê thủ công giữ nhiệt tốt và nâng hương trà tự nhiên tại Trà Hiên."
  });
  await admin.api("POST", `/api/v1/admin/materials/${material.id}/publish`, {
    rowVersion: material.rowVersion
  });

  // 6. Create & publish 3 dedicated products (COD, QR, QR-Expiry).
  async function createAndPublishProduct({ name, slug, sku, variantName, priceVnd, isUniquePiece = false }) {
    let product = await admin.api("POST", "/api/v1/admin/products", {
      productTypeId: productType.id,
      name,
      slug,
      shortDescription: `${name} chế tác thủ công tinh xảo cho trải nghiệm thưởng trà thuần khiết.`,
      descriptionHtml: `<p>${name} được chế tác thủ công tại xưởng gốm truyền thống với kết cấu đất mịn, giữ hương trà tự nhiên và dòng chảy đều đặn. Sản phẩm được kiểm tra chất lượng nghiêm ngặt trước khi đóng gói giao đến người yêu trà trên toàn quốc.</p>`,
      primaryCategoryId: category.id,
      categoryIds: [category.id],
      materialId: material.id,
      seoTitle: `${name} | Trà Hiên`,
      seoDescription: `${name} thủ công cao cấp tại Trà Hiên — hỗ trợ thanh toán COD hoặc chuyển khoản VietQR tự động xác nhận và giao hàng toàn quốc.`,
      defaultVariant: {
        sku,
        name: variantName,
        priceVnd,
        isUniquePiece,
        weightG: 350,
        lowStockThreshold: 1,
        status: "active"
      }
    });

    product = await admin.api("POST", `/api/v1/admin/products/${product.id}/media`, {
      rowVersion: product.rowVersion,
      assetId: coverAssetId,
      altText: `${name} Trà Hiên`
    });
    const attached = product.media[0];
    product = await admin.api("POST", `/api/v1/admin/products/${product.id}/media/${attached.id}/cover`, {
      rowVersion: product.rowVersion
    });
    product = await admin.api("POST", `/api/v1/admin/products/${product.id}/publish`, {
      rowVersion: product.rowVersion
    });

    const variant = product.variants[0];
    return {
      productId: product.id,
      slug: product.slug,
      name: product.name,
      variantId: variant.id,
      sku: variant.sku,
      priceVnd
    };
  }

  const codProduct = await createAndPublishProduct({
    name: "Ấm Tây Thi Chu Nê E2E COD",
    slug: "am-e2e-cod",
    sku: "AT-CN-COD01",
    variantName: "180ml",
    priceVnd: 850_000
  });

  const qrProduct = await createAndPublishProduct({
    name: "Ấm Thạch Biều Chu Nê E2E VietQR",
    slug: "am-e2e-qr",
    sku: "AT-CN-QR01",
    variantName: "200ml",
    priceVnd: 1_200_000
  });

  const expireProduct = await createAndPublishProduct({
    name: "Ấm Đức Chung Chu Nê E2E Quá Hạn",
    slug: "am-e2e-expire",
    sku: "AT-CN-EXP01",
    variantName: "160ml",
    priceVnd: 950_000
  });

  // Warehouse products start without any stock movement: fullstack-inventory.spec.cjs writes every one through the Admin UI.
  const inventoryProducts = {};
  for (const [key, name, sku, isUniquePiece] of [
    ["receipt", "Ấm Nhập Kho E2E", "AT-CN-KHO01", false],
    ["unique", "Ấm Độc Bản E2E", "AT-CN-KHO02", true],
    ["opening", "Ấm Tồn Đầu Kỳ E2E", "AT-CN-KHO03", false],
    ["count", "Ấm Kiểm Kê E2E", "AT-CN-KHO04", false]
  ]) {
    inventoryProducts[key] = await createAndPublishProduct({
      name,
      slug: `am-e2e-kho-${key}`,
      sku,
      variantName: "150ml",
      priceVnd: 1_000_000,
      isUniquePiece
    });
  }

  // Goods of fullstack-store.spec.cjs, so its orders never touch the stock other flows count.
  const storeProducts = {};
  for (const [key, name, sku, isUniquePiece] of [
    ["cart", "Chén Giỏ Hàng E2E", "AT-CN-WEB01", false],
    ["price", "Chén Đổi Giá E2E", "AT-CN-WEB02", false],
    ["unique", "Ấm Duy Nhất Web E2E", "AT-CN-WEB03", true]
  ]) {
    storeProducts[key] = await createAndPublishProduct({
      name,
      slug: `am-e2e-web-${key}`,
      sku,
      variantName: "90ml",
      priceVnd: 300_000,
      isUniquePiece
    });
  }

  // A second employee without inventory.approve and costs.read, past the forced first password change.
  await admin.api("POST", "/api/v1/admin/staff", {
    email: SALES_EMAIL,
    displayName: "Nhân viên bán hàng E2E",
    initialPassword: INITIAL_PASSWORD,
    roles: ["sales"]
  });
  const sales = createAdminHttpsClient({ adminHttpsPort, certPem });
  await sales.api("POST", "/api/v1/admin/auth/login", {
    email: SALES_EMAIL,
    password: INITIAL_PASSWORD,
    totpCode: null
  });
  await sales.api("POST", "/api/v1/admin/auth/change-password", {
    currentPassword: INITIAL_PASSWORD,
    newPassword: SALES_PASSWORD
  });

  // 7. Post a real Inventory Receipt to stock the store variants (on_hand=1 specifically for expireProduct!).
  const receipt = await admin.api("POST", "/api/v1/admin/receipts", {
    supplierName: "Xưởng Gốm E2E",
    note: "Nhập kho kiểm thử toàn trình P3-11",
    lines: [
      { variantId: codProduct.variantId, quantity: 5, unitCostVnd: 400_000 },
      { variantId: qrProduct.variantId, quantity: 5, unitCostVnd: 550_000 },
      { variantId: expireProduct.variantId, quantity: 1, unitCostVnd: 450_000 },
      { variantId: storeProducts.cart.variantId, quantity: 6, unitCostVnd: 120_000 },
      { variantId: storeProducts.price.variantId, quantity: 5, unitCostVnd: 120_000 },
      { variantId: storeProducts.unique.variantId, quantity: 1, unitCostVnd: 120_000 }
    ]
  });

  await admin.api(
    "POST",
    `/api/v1/admin/receipts/${receipt.document.id}/post`,
    { rowVersion: receipt.document.rowVersion },
    { "Idempotency-Key": crypto.randomUUID() }
  );

  return {
    owner: {
      email: OWNER_EMAIL,
      password: OWNER_PASSWORD,
      totpSecret,
      lastUsedTotpStep: seedLoginStep
    },
    sales: { email: SALES_EMAIL, password: SALES_PASSWORD },
    inventoryProducts,
    storeProducts,
    products: {
      cod: codProduct,
      qr: qrProduct,
      expire: expireProduct
    }
  };
}
