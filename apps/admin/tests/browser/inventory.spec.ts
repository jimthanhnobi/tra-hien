import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import QRCode from "qrcode";
import type { Auth } from "../../src/lib/api";
import type {
  AlertsView,
  CostCorrectionView,
  MovementRow,
  OpeningResult,
  ProductTypeView,
  ReceiptSummary,
  ReceiptView,
  StockRow,
  StockSummary,
  StocktakeSummary,
  StocktakeView
} from "../../src/lib/inventory-api";
import { inventoryQrHref } from "../../src/lib/inventory-qr";
import { encodeVariantCode } from "../../src/lib/product-qr";
import { LABEL_SIZES, labelSvg, type LabelSize } from "../../src/lib/qr-label";
import { getCustomSelectOptions, getModal, selectCustomOption } from "./ui-helpers";

async function selectDate(page: Page, label: string, isoDate: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!match) throw new Error(`Invalid ISO date: ${isoDate}`);
  const [, yyyy, mm, dd] = match;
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
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await expect(trigger).toContainText(`${dd}/${mm}/${yyyy}`);
}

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

const uid = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const varA = uid(101);
const varB = uid(102);
const varC = uid(103);
const prodA = uid(201);
const prodB = uid(202);
const typeTeapot = uid(301);
const typeCup = uid(302);
const receiptDraftId = uid(401);
const receiptCancelId = uid(402);
const stocktakeId = uid(501);
const stocktakeSubmitCancelId = uid(502);
const actorId = uid(901);
const stamp = "2026-11-23T03:00:00Z";
const apiRoot = "/api/v1/admin/";
const goodsBox = "Quét tem, gõ mã hoặc tên sản phẩm";

const ownerPerms = ["inventory.read", "inventory.write", "inventory.approve", "costs.read", "catalog.read"];
const salesPerms = ["inventory.read", "inventory.write", "catalog.read"];
const readOnlyPerms = ["inventory.read"];

function makeAuth(permissions: string[], roles: string[] = ["owner"]): Auth {
  return {
    passwordChangeRequired: false,
    totpRequired: false,
    user: {
      id: actorId,
      email: "inventory-test@example.invalid",
      displayName: "Nhân viên kho thử",
      isActive: true,
      mustChangePassword: false,
      totpEnabled: true,
      roles,
      rowVersion: "staff-v1",
      permissions
    }
  };
}

const sampleTypes: ProductTypeView[] = [
  { id: typeTeapot, code: "AM", name: "Ấm trà", isActive: true, sortOrder: 0, skuPrefix: "AM", description: null, googleProductCategory: null, rowVersion: "t1", createdAt: stamp, updatedAt: stamp },
  { id: typeCup, code: "CH", name: "Chén trà", isActive: true, sortOrder: 1, skuPrefix: "CH", description: null, googleProductCategory: null, rowVersion: "t2", createdAt: stamp, updatedAt: stamp }
];

function baseStockRows(): StockRow[] {
  return [
    { variantId: varA, productId: prodA, productTypeId: typeTeapot, sku: "AM-TD-0001", productName: "Ấm tử sa Thạch Biều", variantName: "180ml", availability: "in_stock", onHand: 5, reserved: 1, available: 4, lowStock: false, avgCostVnd: 850_000 },
    { variantId: varB, productId: prodB, productTypeId: typeCup, sku: "CH-MT-0002", productName: "Chén men tro", variantName: "60ml", availability: "in_stock", onHand: 2, reserved: 0, available: 2, lowStock: true, avgCostVnd: 0 },
    { variantId: varC, productId: prodB, productTypeId: typeCup, sku: "CH-MT-0003", productName: "Chén độc bản", variantName: null, availability: "out_of_stock", onHand: 0, reserved: 0, available: 0, lowStock: true, avgCostVnd: null }
  ];
}

function baseAlerts(): AlertsView {
  return {
    checkedAt: stamp,
    lowStockTotal: 1,
    lowStockItems: [
      { variantId: varB, productId: prodB, sku: "CH-MT-0002", productName: "Chén men tro", variantName: "60ml", onHand: 2, reserved: 0, available: 2, lowStockThreshold: 3 }
    ],
    mismatchTotal: 1,
    mismatches: [
      { variantId: varC, productId: prodB, sku: "CH-MT-0003", productName: "Chén độc bản", variantName: null, onHand: 0, ledgerQuantity: 1, delta: -1, hasStockLevel: false }
    ],
    deadAlertOutboxCount: 2
  };
}

interface RecordedCall {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string>;
  body: Record<string, unknown> | null;
}

interface ForcedError {
  status: number;
  code: string;
  errors?: Record<string, string[]>;
}

async function setupFixture(
  page: Page,
  options: {
    signedOut?: boolean;
    totpRequired?: boolean;
    permissions?: string[];
    roles?: string[];
    stockRows?: StockRow[];
    alerts?: AlertsView;
    receipts?: Record<string, ReceiptView>;
    stocktakes?: Record<string, StocktakeView>;
    movements?: Record<string, MovementRow[]>;
  } = {}
) {
  const perms = options.permissions ?? ownerPerms;
  const canWrite = perms.includes("inventory.write");
  const canReadCosts = perms.includes("costs.read");
  const stockRows = structuredClone(options.stockRows ?? baseStockRows());
  const alertsData = structuredClone(options.alerts ?? baseAlerts());

  const receipts: Record<string, ReceiptView> = structuredClone(options.receipts ?? {
    [receiptDraftId]: {
      document: {
        id: receiptDraftId,
        code: "PN-261123-1",
        status: "draft",
        supplierName: "Xưởng gốm Phù Lãng",
        note: "Đợt nhập thử",
        receivedAt: "2026-11-23T02:00:00Z",
        createdAt: stamp,
        createdBy: actorId,
        postedAt: null,
        postedBy: null, currency: "VND",
        rowVersion: "rcpt-v1"
      },
      lines: [
        { variantId: varA, quantity: 3, ...(canReadCosts ? { unitCostVnd: 800_000 } : {}) }
      ]
    },
    [receiptCancelId]: {
      document: {
        id: receiptCancelId,
        code: "PN-261123-2",
        status: "draft",
        supplierName: "Xưởng trà Thái Nguyên",
        note: null,
        receivedAt: null,
        createdAt: stamp,
        createdBy: actorId,
        postedAt: null,
        postedBy: null, currency: "VND",
        rowVersion: "rcpt-cancel-v1"
      },
      lines: [
        { variantId: varB, quantity: 5, ...(canReadCosts ? { unitCostVnd: 50_000 } : {}) }
      ]
    }
  });

  const stocktakes: Record<string, StocktakeView> = structuredClone(options.stocktakes ?? {
    [stocktakeId]: {
      document: {
        id: stocktakeId,
        code: "KK-261123-1",
        status: "counting",
        note: "Kiểm kê định kỳ",
        createdAt: stamp,
        createdBy: actorId,
        submittedAt: null,
        approvedAt: null,
        approvedBy: null,
        rowVersion: "st-v1"
      },
      lines: []
    },
    [stocktakeSubmitCancelId]: {
      document: {
        id: stocktakeSubmitCancelId,
        code: "KK-261123-2",
        status: "submitted",
        note: "Phiên chờ duyệt",
        createdAt: stamp,
        createdBy: actorId,
        submittedAt: stamp,
        approvedAt: null,
        approvedBy: null,
        rowVersion: "st-sub-v1"
      },
      lines: [
        { variantId: varA, countedQty: 7, systemQtyAtCount: 5, countedAt: stamp, countedBy: actorId },
        { variantId: varB, countedQty: 0, systemQtyAtCount: 2, countedAt: stamp, countedBy: actorId },
        { variantId: varC, countedQty: 2, systemQtyAtCount: 0, countedAt: stamp, countedBy: actorId }
      ]
    }
  });

  const movementsByVariant: Record<string, MovementRow[]> = structuredClone(options.movements ?? {
    [varA]: [
      { id: uid(601), movementType: "receipt", quantity: 3, onHandAfter: 5, unitCostVnd: canReadCosts ? 800_000 : undefined, refType: "receipt", refId: receiptDraftId, reason: null, actorType: "staff", actorId, occurredAt: "2026-11-22T08:00:00Z", createdAt: "2026-11-22T08:00:00Z" },
      { id: uid(602), movementType: "opening", quantity: 2, onHandAfter: 2, unitCostVnd: canReadCosts ? 0 : undefined, refType: "opening", refId: null, reason: "Tồn đầu kỳ", actorType: "staff", actorId, occurredAt: "2026-11-20T08:00:00Z", createdAt: "2026-11-20T08:00:00Z" }
    ]
  });

  // Cost corrections, newest first. Ten were received and four of them have left the shop.
  const corrections: CostCorrectionView[] = [];
  const correctionPlan = (movementId: string, price: Record<string, unknown> | null | undefined) => {
    const unitCostVnd = price?.unitCostCny === undefined
      ? Number(price?.unitCostVnd)
      : Math.round(Number(price.unitCostCny) * Number(price.exchangeRate));
    const line = Object.values(receipts).flatMap(r => r.lines).find(l => l.movementId === movementId)
      ?? Object.values(movementsByVariant).flat().find(m => m.id === movementId);
    const oldUnitCostVnd = Number(corrections.find(c => c.movementId === movementId)?.newUnitCostVnd ?? line?.unitCostVnd ?? 0);
    return {
      quantity: Number(line?.quantity ?? 0), oldUnitCostVnd, newUnitCostVnd: unitCostVnd,
      avgCostBeforeVnd: oldUnitCostVnd, avgCostAfterVnd: unitCostVnd, onHand: 6, expensedVnd: 4 * (unitCostVnd - oldUnitCostVnd)
    };
  };

  let csrfNonce = 0;
  const unusedTokens = new Set<string>();
  let versionSeq = 10;
  let authenticated = !options.signedOut;
  let totpRequired = Boolean(options.totpRequired);
  let expireOnProductId: string | undefined;
  let nextError: ForcedError | undefined;
  /** `lostAnswers`: counts the server saves while the answer never arrives. `offline`: nothing gets through. */
  const network = { lostAnswers: 0, offline: false };
  let nextOpeningHandler: ((dryRun: boolean, headers: Record<string, string>) => { status: number; json: unknown }) | undefined;
  const calls: RecordedCall[] = [];

  await page.route("**/api/v1/admin/**", async route => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.slice(apiRoot.length);
    const method = req.method();
    const headers = req.headers();
    let body: Record<string, unknown> | null = null;
    if (method !== "GET" && (headers["content-type"] ?? "").includes("application/json")) {
      try { body = req.postDataJSON() as Record<string, unknown>; } catch { body = null; }
    }
    // Like the server, every receipt, stocktake and ledger line names its goods.
    const named = <T extends object>(row: T, id: string) => {
      const stock = stockRows.find(item => item.variantId === id);
      return stock ? { ...row, sku: stock.sku, productName: stock.productName, variantName: stock.variantName } : row;
    };
    const fulfill = (json: unknown, status = 200) => {
      const view = json as Partial<ReceiptView>;
      return route.fulfill({ status, json: view.document && view.lines ? { ...view, lines: view.lines.map(line => named(line, line.variantId)) } : json });
    };
    calls.push({ method, path, query: url.searchParams, headers, body });

    if (path === "auth/me") {
      if (!authenticated) return fulfill({ code: "unauthenticated" }, 401);
      const auth = makeAuth(perms, options.roles ?? ["owner"]);
      return fulfill({ ...auth, totpRequired, user: { ...auth.user, totpEnabled: !totpRequired } });
    }
    if (path === "auth/csrf") {
      const token = `mock-csrf-${++csrfNonce}`;
      unusedTokens.add(token);
      return fulfill({ token });
    }
    if (path === "auth/login" && method === "POST") {
      expect(headers["x-csrf-token"]).toBe(`mock-csrf-${csrfNonce}`);
      authenticated = true;
      return fulfill({});
    }
    if (!authenticated) return fulfill({ code: "unauthenticated" }, 401);

    if (method !== "GET") {
      // Looking up the next scan may overlap with saving the last one: each request still brings a token of its own.
      expect(unusedTokens.delete(headers["x-csrf-token"])).toBe(true);
    }
    if (path === "auth/totp/setup" && method === "POST" && totpRequired) {
      return fulfill({ provisioningUri: "otpauth://totp/Test?secret=MOCKONLY", sharedKey: "MOCKONLY" });
    }
    if (path === "auth/totp/verify" && method === "POST" && totpRequired) {
      expect(body).toEqual({ code: "123456" });
      totpRequired = false;
      authenticated = false;
      return fulfill({});
    }

    if (network.offline) return route.abort();
    if (nextError && method !== "GET") {
      const err = nextError;
      nextError = undefined;
      if (err.status === 401) authenticated = false;
      return fulfill({ code: err.code, errors: err.errors }, err.status);
    }

    if (path === "product-types") {
      return fulfill({ items: sampleTypes, page: 1, pageSize: 100, totalItems: sampleTypes.length });
    }
    const productMatch = /^products\/([0-9a-f-]+)$/.exec(path);
    if (productMatch && method === "GET") {
      expect(perms).toContain("catalog.read");
      if (productMatch[1] === expireOnProductId) {
        expireOnProductId = undefined;
        authenticated = false;
        return fulfill({ code: "unauthenticated" }, 401);
      }
      const variants = stockRows.filter(row => row.productId === productMatch[1]);
      if (!variants.length) return fulfill({ code: "not_found" }, 404);
      return fulfill({
        id: productMatch[1], name: variants[0].productName,
        variants: variants.map(row => ({ id: row.variantId, name: row.variantName, sku: row.sku }))
      });
    }

    if (path === "inventory/lookup" && method === "POST") {
      const { lines } = body as { lines: string[] };
      expect(perms).toContain("inventory.read");
      expect(lines.length).toBeGreaterThan(0);
      expect(lines.length).toBeLessThanOrEqual(500);
      const view = (row: StockRow) => ({
        variantId: row.variantId, productId: row.productId, sku: row.sku, productName: row.productName, variantName: row.variantName ?? null,
        isUniquePiece: row.productName.includes("độc bản"), variantStatus: "active", productStatus: "active", availability: row.availability,
        ...(canWrite ? { onHand: row.onHand, reserved: row.reserved, available: row.available } : {})
      });
      return fulfill({ lines: lines.map((line, index) => {
        // A line copied from a spreadsheet: bare numbers are not goods.
        const cells = line.split("\t").map(cell => cell.trim()).filter(cell => cell && !/^[\d.,\s]+$/.test(cell));
        const label = stockRows.find(row => line.endsWith(`/q/${encodeVariantCode(row.variantId)}`) || line.endsWith(inventoryQrHref(row)));
        const row = label ?? stockRows.find(candidate => cells.some(cell => cell.toUpperCase() === candidate.sku));
        const words = cells.join(" ").toLowerCase();
        const close = row || line.includes("/") || !words ? [] : stockRows.filter(candidate => `${candidate.sku} ${candidate.productName} ${candidate.variantName ?? ""}`.toLowerCase().includes(words));
        const exact = close.filter(candidate => candidate.productName.toLowerCase() === words);
        const match = row ?? (exact.length === 1 ? exact[0] : undefined);
        const found = exact.length > 1 ? exact : close;
        return {
          index, status: match ? "matched" : found.length ? "choose" : "not_found", matchedBy: label ? "qr" : row ? "sku" : match ? "name" : null,
          match: match ? view(match) : null, suggestions: match ? [] : found.slice(0, 5).map(view), suggestionTotal: match ? 0 : found.length
        };
      }) });
    }
    if ((path === "inventory" || path === "inventory/summary") && method === "GET") {
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const status = url.searchParams.get("status") ?? "";
      const type = url.searchParams.get("type") ?? "";
      const pageNum = Number(url.searchParams.get("page") ?? 1);
      const pageSize = Number(url.searchParams.get("pageSize") ?? 20);

      const filtered = stockRows
        .filter(row => !q || `${row.sku} ${row.productName} ${row.variantName ?? ""}`.toLowerCase().includes(q))
        .filter(row => !type || row.productTypeId === type)
        .filter(row => !url.searchParams.has("productId") || row.productId === url.searchParams.get("productId"))
        .filter(row => !url.searchParams.has("variantId") || row.variantId === url.searchParams.get("variantId"))
        .filter(row => {
          if (!status) return true;
          if (status === "in") return row.availability === "in_stock";
          if (status === "out") return row.availability === "out_of_stock";
          if (status === "low") return Boolean(row.lowStock);
          return true;
        })
        .map(row => {
          const out: StockRow = {
            variantId: row.variantId,
            productId: row.productId,
            productTypeId: row.productTypeId,
            sku: row.sku,
            productName: row.productName,
            variantName: row.variantName,
            availability: row.availability
          };
          if (canWrite) {
            out.onHand = row.onHand;
            out.reserved = row.reserved;
            out.available = row.available;
            out.lowStock = row.lowStock;
          }
          if (canReadCosts) {
            out.avgCostVnd = row.avgCostVnd;
          }
          return out;
        });

      if (path === "inventory/summary") {
        expect(canWrite).toBe(true);
        const stocked = filtered.filter(row => Number(row.onHand) > 0);
        const sum = (value: (row: StockRow) => number) => stocked.reduce((total, row) => total + value(row), 0);
        const summary: StockSummary = {
          stockedVariantCount: stocked.length,
          onHand: sum(row => Number(row.onHand)),
          reserved: sum(row => Number(row.reserved)),
          available: sum(row => Number(row.available)),
          ...(canReadCosts ? {
            costValueVnd: sum(row => Number(row.onHand) * Number(row.avgCostVnd ?? 0)),
            missingCostVariantCount: stocked.filter(row => row.avgCostVnd == null).length,
            listValueVnd: sum(row => Number(row.onHand) * 1_000_000),
            missingPriceVariantCount: 0
          } : {})
        };
        return fulfill(summary);
      }

      return fulfill({
        items: filtered.slice((pageNum - 1) * pageSize, pageNum * pageSize),
        page: pageNum,
        pageSize,
        totalItems: filtered.length
      });
    }

    if (path === "inventory/alerts" && method === "GET") {
      return fulfill(alertsData);
    }

    const movMatch = /^inventory\/([^/]+)\/movements$/.exec(path);
    if (movMatch && method === "GET") {
      const vid = movMatch[1];
      const list = movementsByVariant[vid];
      if (!list) return fulfill({ code: "not_found" }, 404);
      const mType = url.searchParams.get("type") ?? "";
      const pageNum = Number(url.searchParams.get("page") ?? 1);
      const pageSize = Number(url.searchParams.get("pageSize") ?? 20);
      const filtered = list
        .filter(row => !mType || row.movementType === mType)
        .map(row => named(canReadCosts ? row : { ...row, unitCostVnd: undefined }, vid));
      return fulfill({
        items: filtered.slice((pageNum - 1) * pageSize, pageNum * pageSize),
        page: pageNum,
        pageSize,
        totalItems: filtered.length
      });
    }

    if (path === "inventory/opening-import" && method === "POST") {
      const dryRun = url.searchParams.get("dryRun") === "true";
      if (nextOpeningHandler) {
        const handler = nextOpeningHandler;
        nextOpeningHandler = undefined;
        const res = handler(dryRun, headers);
        return fulfill(res.json, res.status);
      }
      if (dryRun) {
        const res: OpeningResult = {
          dryRun: true,
          committed: false,
          validRows: 1,
          invalidRows: 0,
          previewToken: "preview-token-valid-1",
          rows: [{ row: 2, sku: "AM-TD-0001", variantId: varA, errors: [] }]
        };
        return fulfill(res);
      }
      expect(headers["x-inventory-preview-token"]).toBeTruthy();
      const res: OpeningResult = {
        dryRun: false,
        committed: true,
        validRows: 1,
        invalidRows: 0,
        rows: [{ row: 2, sku: "AM-TD-0001", variantId: varA, errors: [] }]
      };
      return fulfill(res);
    }

    const correctionsMatch = /^inventory\/([^/]+)\/cost-corrections$/.exec(path);
    if (correctionsMatch && method === "GET") {
      expect(perms).toEqual(expect.arrayContaining(["inventory.approve", "costs.read"]));
      return fulfill(corrections);
    }
    if (path === "inventory/cost-corrections/preview" && method === "POST") {
      return fulfill(correctionPlan(String(body?.movementId), body));
    }
    if (path === "inventory/cost-corrections" && method === "POST") {
      expect(headers["idempotency-key"]).toBeTruthy();
      const movementId = String(body?.movementId);
      const plan = correctionPlan(movementId, body);
      if (body?.expectedUnitCostVnd !== plan.oldUnitCostVnd) return fulfill({ code: "concurrency_conflict" }, 409);
      corrections.unshift({
        id: uid(800 + corrections.length), movementId, movementType: "receipt", receiptId: null,
        oldUnitCostVnd: plan.oldUnitCostVnd, newUnitCostVnd: plan.newUnitCostVnd, avgCostBeforeVnd: plan.avgCostBeforeVnd,
        avgCostAfterVnd: plan.avgCostAfterVnd, onHand: plan.onHand, expensedVnd: plan.expensedVnd,
        reason: String(body?.reason), actorId, occurredAt: stamp
      });
      for (const line of Object.values(receipts).flatMap(r => r.lines)) {
        if (line.movementId === movementId) line.correctedUnitCostVnd = plan.newUnitCostVnd;
      }
      for (const row of Object.values(movementsByVariant).flat()) {
        if (row.id === movementId) row.correctedUnitCostVnd = plan.newUnitCostVnd;
      }
      return fulfill({ id: corrections[0].id, movementId, variantId: varA });
    }

    if (path === "inventory/adjustments" && method === "POST") {
      const vid = String(body?.variantId ?? "");
      const delta = Number(body?.quantityDelta ?? 0);
      return fulfill({ id: uid(701), variantId: vid, quantityDelta: delta, onHandAfter: Math.max(0, 5 + delta) });
    }

    if (path === "receipts" && method === "GET") {
      const status = url.searchParams.get("status") ?? "";
      const items: ReceiptSummary[] = Object.values(receipts)
        .map(r => r.document)
        .filter(d => !status || d.status === status);
      return fulfill({ items, page: 1, pageSize: 20, totalItems: items.length });
    }

    if (path === "receipts" && method === "POST") {
      const id = uid(450 + versionSeq++);
      const lines = ((body?.lines as Array<{ variantId: string; quantity: number; unitCostVnd: number }>) ?? []).map(l => ({
        variantId: l.variantId,
        quantity: l.quantity,
        ...(canReadCosts ? { unitCostVnd: l.unitCostVnd } : {})
      }));
      const created: ReceiptView = {
        document: {
          id,
          code: `PN-261123-${versionSeq}`,
          status: "draft",
          supplierName: (body?.supplierName as string | null) ?? null,
          note: (body?.note as string | null) ?? null,
          receivedAt: (body?.receivedAt as string | null) ?? null,
          createdAt: stamp,
          createdBy: actorId,
          postedAt: null,
          postedBy: null, currency: "VND",
          rowVersion: `rcpt-v${versionSeq}`
        },
        lines
      };
      receipts[id] = created;
      return fulfill(created, 201);
    }

    const rcptMatch = /^receipts\/([^/]+)(?:\/(post|cancel))?$/.exec(path);
    if (rcptMatch) {
      const [, id, action] = rcptMatch;
      const doc = receipts[id];
      if (!doc) return fulfill({ code: "not_found" }, 404);
      if (method === "GET") return fulfill(doc);
      if (body?.rowVersion !== doc.document.rowVersion) {
        return fulfill({ code: "concurrency_conflict" }, 409);
      }
      if (method === "PATCH") {
        const nextLines = ((body?.lines as Array<{ variantId: string; quantity: number; unitCostVnd?: number }>) ?? []).map(l => ({
          variantId: l.variantId,
          quantity: l.quantity,
          ...(canReadCosts ? { unitCostVnd: l.unitCostVnd ?? 0 } : {})
        }));
        doc.document = {
          ...doc.document,
          supplierName: (body?.supplierName as string | null) ?? null,
          note: (body?.note as string | null) ?? null,
          receivedAt: (body?.receivedAt as string | null) ?? null,
          rowVersion: `rcpt-v${++versionSeq}`
        };
        doc.lines = nextLines;
        return fulfill(doc);
      }
      if (action === "post") {
        expect(headers["idempotency-key"]).toBeTruthy();
        doc.document = { ...doc.document, status: "posted", postedAt: stamp, postedBy: actorId, currency: "VND", rowVersion: `rcpt-v${++versionSeq}` };
        return fulfill({ id: doc.document.id, status: "posted", rowVersion: doc.document.rowVersion });
      }
      if (action === "cancel") {
        doc.document = { ...doc.document, status: "cancelled", rowVersion: `rcpt-v${++versionSeq}` };
        return fulfill(doc);
      }
    }

    if (path === "stocktakes" && method === "GET") {
      const status = url.searchParams.get("status") ?? "";
      const items: StocktakeSummary[] = Object.values(stocktakes)
        .map(s => s.document)
        .filter(d => !status || d.status === status);
      return fulfill({ items, page: 1, pageSize: 20, totalItems: items.length });
    }

    if (path === "stocktakes" && method === "POST") {
      const id = uid(550 + versionSeq++);
      const created: StocktakeView = {
        document: {
          id,
          code: `KK-261123-${versionSeq}`,
          status: "counting",
          note: (body?.note as string | null) ?? null,
          createdAt: stamp,
          createdBy: actorId,
          submittedAt: null,
          approvedAt: null,
          approvedBy: null,
          rowVersion: `st-v${versionSeq}`
        },
        lines: []
      };
      stocktakes[id] = created;
      return fulfill(created, 201);
    }

    const stCountMatch = /^stocktakes\/([^/]+)\/lines\/([^/]+)$/.exec(path);
    if (stCountMatch && method === "PUT") {
      const [, id, vid] = stCountMatch;
      const doc = stocktakes[id];
      if (!doc) return fulfill({ code: "not_found" }, 404);
      if (body?.rowVersion !== doc.document.rowVersion) return fulfill({ code: "concurrency_conflict" }, 409);
      const stock = stockRows.find(s => s.variantId === vid);
      const sysQty = Number(stock?.onHand ?? 0);
      const line = { variantId: vid, countedQty: Number(body?.countedQty ?? 0), systemQtyAtCount: sysQty, countedAt: stamp, countedBy: actorId };
      doc.lines = [...doc.lines.filter(l => l.variantId !== vid), line];
      doc.document = { ...doc.document, rowVersion: `st-v${++versionSeq}` };
      if (network.lostAnswers > 0) {
        network.lostAnswers--;
        network.offline = true;
        return route.abort();
      }
      return fulfill(doc);
    }

    const stMatch = /^stocktakes\/([^/]+)(?:\/(submit|approve|cancel))?$/.exec(path);
    if (stMatch) {
      const [, id, action] = stMatch;
      const doc = stocktakes[id];
      if (!doc) return fulfill({ code: "not_found" }, 404);
      if (method === "GET") return fulfill(doc);
      if (body?.rowVersion !== doc.document.rowVersion) return fulfill({ code: "concurrency_conflict" }, 409);
      if (action === "submit") {
        doc.document = { ...doc.document, status: "submitted", submittedAt: stamp, rowVersion: `st-v${++versionSeq}` };
      } else if (action === "approve") {
        doc.document = { ...doc.document, status: "approved", approvedAt: stamp, approvedBy: actorId, rowVersion: `st-v${++versionSeq}` };
      } else if (action === "cancel") {
        doc.document = { ...doc.document, status: "cancelled", rowVersion: `st-v${++versionSeq}` };
      }
      return fulfill(doc);
    }

    return fulfill({ code: "not_found" }, 404);
  });

  return {
    calls,
    receipts,
    stocktakes,
    corrections,
    network,
    rejectNext(err: ForcedError) { nextError = err; },
    expireOnProduct(id: string) { expireOnProductId = id; },
    setOpeningNext(handler: (dryRun: boolean, headers: Record<string, string>) => { status: number; json: unknown }) {
      nextOpeningHandler = handler;
    },
    mutateReceiptRemote(id: string, patch: Partial<ReceiptView["document"]>) {
      receipts[id].document = { ...receipts[id].document, ...patch };
    },
    mutateStocktakeRemote(id: string, patch: Partial<StocktakeView["document"]>, counted?: Partial<StocktakeView["lines"][number]>) {
      stocktakes[id].document = { ...stocktakes[id].document, ...patch };
      if (counted) {
        const lines = stocktakes[id].lines;
        const base = lines.find(l => l.variantId === counted.variantId) ?? { systemQtyAtCount: 0, countedBy: actorId } as StocktakeView["lines"][number];
        stocktakes[id].lines = [...lines.filter(l => l.variantId !== counted.variantId), { ...base, ...counted }];
      }
    }
  };
}

test("P1-13-B01 inventory.read-only staff sees binary availability only and fires 0 forbidden requests on direct URLs", async ({ page }) => {
  const fx = await setupFixture(page, { permissions: readOnlyPerms, roles: ["owner"] });
  await page.goto("/inventory");

  await expect(page.getByRole("heading", { name: "Danh sách tồn kho" })).toBeVisible();
  await expect(page.getByText("AM-TD-0001", { exact: true })).toBeVisible();
  await expect(page.getByText("Còn hàng").first()).toBeVisible();
  await expect(page.getByText("Hết hàng").first()).toBeVisible();

  // Hidden write/cost/catalog/alert controls.
  await expect(page.getByRole("heading", { name: "Cảnh báo kho" })).toHaveCount(0);
  await expect(page.getByLabel("Loại sản phẩm")).toHaveCount(0);
  const readOnlyStatusOptions = await getCustomSelectOptions(page, "Trạng thái tồn kho");
  expect(readOnlyStatusOptions.some((o) => o.value === "low")).toBe(false);
  await expect(page.getByRole("columnheader", { name: "Tồn kho" })).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Giá vốn BQ" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Phiếu nhập" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Điều chỉnh" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Kiểm kê" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Tồn đầu kỳ" })).toHaveCount(0);

  // Direct navigation to forbidden sub-routes renders 403 and sends 0 forbidden API calls.
  for (const forbiddenUrl of [
    `/inventory/${varA}/movements`,
    "/inventory/receipts",
    "/inventory/adjustments",
    "/inventory/stocktakes",
    "/inventory/opening-import"
  ]) {
    await page.goto(forbiddenUrl);
    await expect(page.getByRole("heading", { name: "Bạn chưa có quyền truy cập" })).toBeVisible();
  }

  const forbiddenPaths = fx.calls.filter(c =>
    c.path === "product-types"
    || c.path === "inventory/alerts"
    || c.path === "inventory/summary"
    || c.path.includes("/movements")
    || c.path.startsWith("receipts")
    || c.path.startsWith("stocktakes")
    || c.path.includes("opening-import")
    || c.path.includes("adjustments")
  );
  expect(forbiddenPaths).toHaveLength(0);
});

test("P1-13-B02 sales staff sees quantities and alerts without costs or approve actions", async ({ page }) => {
  await setupFixture(page, { permissions: salesPerms, roles: ["sales"] });
  await page.goto("/inventory");

  await expect(page.getByRole("heading", { name: "Cảnh báo kho" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Tồn kho" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Giá vốn BQ" })).toHaveCount(0);
  const salesStatusOptions = await getCustomSelectOptions(page, "Trạng thái tồn kho");
  expect(salesStatusOptions.some((o) => o.value === "low")).toBe(true);
  await expect(page.getByRole("link", { name: "Tồn đầu kỳ" })).toHaveCount(0);

  await page.goto(`/inventory/${varA}/movements`);
  await expect(page.getByRole("heading", { name: "Sổ kho biến thể" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Đơn giá vốn" })).toHaveCount(0);

  await page.goto("/inventory/adjustments");
  const salesDirectionOptions = await getCustomSelectOptions(page, "Chiều điều chỉnh");
  expect(salesDirectionOptions.some((o) => o.value === "increase")).toBe(false);
  await expect(page.getByRole("region", { name: "Điều chỉnh tồn kho & báo vỡ hỏng" }).getByText(/inventory\.approve/)).toBeVisible();

  await page.goto(`/inventory/stocktakes/${stocktakeSubmitCancelId}`);
  await expect(page.getByRole("button", { name: "Duyệt kiểm kê" })).toHaveCount(0);
  await expect(page.getByText(/Chờ quản lý có quyền/)).toBeVisible();

  await page.goto("/inventory/opening-import");
  await expect(page.getByRole("heading", { name: "Bạn chưa có quyền truy cập" })).toBeVisible();
});

test("tổng hàng tồn theo bộ lọc, chỉ hiện tiền khi có quyền xem giá vốn", async ({ page }) => {
  const rows = baseStockRows();
  rows.push({ ...rows[1], variantId: uid(104), sku: "CH-MT-0004", onHand: 7, available: 7, avgCostVnd: null });
  await setupFixture(page, { stockRows: rows });
  await page.goto("/inventory");

  const totals = page.getByRole("region", { name: "Tổng hàng tồn" });
  await expect(totals.getByText("Tính cho toàn kho")).toBeVisible();
  await expect(totals.getByText("14 cái", { exact: true })).toBeVisible();
  await expect(totals.getByText("3 biến thể · đang giữ 1 · bán được 13")).toBeVisible();
  await expect(totals.getByText("4.250.000 đ", { exact: true })).toBeVisible();
  await expect(totals.getByText("14.000.000 đ", { exact: true })).toBeVisible();
  await expect(totals.getByText("Chưa tính 1 biến thể có hàng nhưng chưa có giá vốn")).toBeVisible();
  await expect(page.getByRole("row", { name: /AM-TD-0001/ }).getByText("Tổng 4.250.000 đ")).toBeVisible();

  await selectCustomOption(page, "Loại sản phẩm", { value: typeCup });
  await expect(totals.getByText("Tính theo bộ lọc đang chọn")).toBeVisible();
  await expect(totals.getByText("9 cái", { exact: true })).toBeVisible();
  await expect(totals.getByText("0 đ", { exact: true })).toBeVisible();
});

test("nhân viên không có quyền giá vốn chỉ thấy số lượng tồn", async ({ page }) => {
  await setupFixture(page, { permissions: salesPerms, roles: ["sales"] });
  await page.goto("/inventory");
  const totals = page.getByRole("region", { name: "Tổng hàng tồn" });
  await expect(totals.getByText("7 cái", { exact: true })).toBeVisible();
  await expect(totals.getByText(/giá vốn|giá niêm yết|đ$/)).toHaveCount(0);
  await expect(page.getByRole("columnheader", { name: "Giá vốn BQ" })).toHaveCount(0);
});

test("P1-13-B03 stock list filters, pagination, and P1 alerts panel with dead outbox and mismatch", async ({ page }) => {
  const extraStock = Array.from({ length: 22 }, (_, i) => ({
    variantId: uid(800 + i),
    productId: prodA,
    productTypeId: typeTeapot,
    sku: `AM-PG-${String(i + 1).padStart(4, "0")}`,
    productName: `Ấm phân trang ${i + 1}`,
    variantName: null,
    availability: "in_stock",
    onHand: 10,
    reserved: 0,
    available: 10,
    lowStock: false,
    avgCostVnd: 100_000
  }));
  const fx = await setupFixture(page, { stockRows: [...baseStockRows(), ...extraStock] });
  await page.goto("/inventory");

  // Alerts panel verifies low stock, missing stock level mismatch, and deadAlertOutboxCount warning.
  await expect(page.getByText(/Có 2 cảnh báo kho chưa gửi được/)).toBeVisible();
  await expect(page.getByRole("table", { name: /lệch đối soát sổ kho/i }).getByText("Thiếu dòng tồn kho")).toBeVisible();
  await page.getByRole("button", { name: "Làm mới cảnh báo" }).click();
  expect(fx.calls.filter(c => c.path === "inventory/alerts").length).toBeGreaterThanOrEqual(2);

  // Filter by status=low & type.
  await selectCustomOption(page, "Trạng thái tồn kho", { value: "low" });
  await expect(page.getByRole("cell", { name: /CH-MT-0002/ }).first()).toBeVisible();
  await selectCustomOption(page, "Trạng thái tồn kho", { value: "" });
  await selectCustomOption(page, "Loại sản phẩm", { value: typeCup });
  await expect(page.getByRole("cell", { name: /CH-MT-0002/ }).first()).toBeVisible();
  await selectCustomOption(page, "Loại sản phẩm", { value: "" });

  // Pagination & search debounce.
  await page.getByRole("button", { name: "Trang sau" }).click();
  await expect(page.getByRole("status").filter({ hasText: /Trang 2 \// })).toBeVisible();
  await page.getByLabel("Tìm SKU hoặc tên sản phẩm").fill("Thạch Biều");
  await expect(page.getByRole("cell", { name: /AM-TD-0001/ }).first()).toBeVisible();

  await page.getByRole("link", { name: "Xem sổ kho AM-TD-0001" }).click();
  await expect(page).toHaveURL(new RegExp(`/inventory/${varA}/movements$`));
});

test("P1-13-B04 movements filters, cost visibility for owner, date validation, and 404 variant", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto(`/inventory/${varA}/movements`);

  await expect(page.getByRole("columnheader", { name: "Đơn giá vốn" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "800.000 đ", exact: true })).toBeVisible();
  await expect(page.getByRole("cell", { name: "0 đ", exact: true })).toBeVisible();

  await selectCustomOption(page, "Loại biến động", { value: "receipt" });
  await expect(page.getByRole("cell", { name: "Tồn đầu kỳ", exact: true })).toHaveCount(0);

  // Invalid date range blocks fetch and shows error.
  await selectDate(page, "Từ ngày", "2026-11-23");
  await selectDate(page, "Đến trước ngày", "2026-11-23");
  await expect(page.getByText(/Ngày bắt đầu phải nhỏ hơn ngày kết thúc/)).toBeVisible();

  await selectDate(page, "Từ ngày", "2026-11-01");
  await selectDate(page, "Đến trước ngày", "2026-11-25");
  await expect.poll(() => fx.calls.some(c => c.path === `inventory/${varA}/movements` && c.query.get("from") === "2026-11-01" && c.query.get("to") === "2026-11-25")).toBe(true);

  await page.goto(`/inventory/${uid(999)}/movements`);
  await expect(page.getByRole("heading", { name: "Không tìm thấy biến thể" })).toBeVisible();
});

for (const width of [390, 1280]) test(`date picker works by keyboard alone at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await setupFixture(page);
  await page.goto(`/inventory/${varA}/movements`);
  await selectDate(page, "Từ ngày", "2026-11-10");
  const trigger = page.getByRole("combobox", { name: "Từ ngày" });
  await expect(trigger).toBeFocused();

  await page.keyboard.press("Enter");
  const picker = page.getByRole("dialog", { name: "Chọn Từ ngày" });
  await expect(picker).toBeVisible();
  for (const name of ["Tháng trước", /Chọn nhanh tháng và năm/, "Tháng sau", "10/11/2026", "Hôm nay", "Xóa", "Tháng trước"]) {
    await page.keyboard.press("Tab");
    await expect(picker.getByRole("button", { name, exact: true })).toBeFocused();
  }
  await page.keyboard.press("Shift+Tab");
  await expect(picker.getByRole("button", { name: "Xóa", exact: true })).toBeFocused();
  expect((await new AxeBuilder({ page }).include('[data-ui-picker-content="true"]').withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()).violations).toEqual([]);

  // Changing the month through the quick view must not lose the focus.
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(picker.getByRole("button", { name: "Thg 11", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(picker.getByRole("button", { name: /hiện tại Tháng 10, 2026/ })).toBeVisible();
  await expect.poll(() => picker.evaluate(node => node.contains(document.activeElement) && document.activeElement !== node)).toBe(true);

  await picker.getByRole("button", { name: "15/10/2026", exact: true }).focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(picker.getByRole("button", { name: "23/10/2026", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(picker).toBeHidden();
  await expect(trigger).toBeFocused();
  await expect(trigger).toContainText("23/10/2026");

  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Xóa Từ ngày" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(trigger).not.toContainText("23/10/2026");
  await expect(trigger).toBeFocused();
});

test("P1-13-B05 opening-import dry-run -> apply, file switch invalidation, committed=false, 400/413/415", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto("/inventory/opening-import");
  const fileInput = page.getByLabel("Tệp tồn đầu kỳ (.csv, .xlsx)");
  const dryRunBtn = page.getByRole("button", { name: "Chạy thử", exact: true });
  const applyBtn = page.getByRole("button", { name: "Áp dụng nhập tồn đầu kỳ" });

  const resultRegion = page.getByRole("region", { name: "Chi tiết từng dòng nhập tồn đầu kỳ" });

  // 1) Invalid rows keep Apply disabled.
  await fileInput.setInputFiles({ name: "bad.csv", mimeType: "text/csv", buffer: Buffer.from("sku,quantity,unit_cost_vnd\nBAD,-1,0\n") });
  fx.setOpeningNext(() => ({
    status: 200,
    json: { dryRun: true, committed: false, validRows: 0, invalidRows: 1, rows: [{ row: 2, sku: "BAD", variantId: null, errors: [{ column: "quantity", code: "invalid_quantity", message: "Số lượng không hợp lệ" }] }] }
  }));
  await dryRunBtn.click();
  await expect(resultRegion.getByText(/Số lượng không hợp lệ/)).toBeVisible();
  await expect(applyBtn).toBeDisabled();

  // 2) Valid dry-run enables Apply; switching file clears token and disables Apply.
  await fileInput.setInputFiles({ name: "good-1.csv", mimeType: "text/csv", buffer: Buffer.from("sku,quantity,unit_cost_vnd\nAM-TD-0001,5,100000\n") });
  await dryRunBtn.click();
  await expect(applyBtn).toBeEnabled();
  await fileInput.setInputFiles({ name: "good-2.csv", mimeType: "text/csv", buffer: Buffer.from("sku,quantity,unit_cost_vnd\nAM-TD-0001,6,100000\n") });
  await expect(applyBtn).toBeDisabled();

  // 3) 200 committed: false (opening_already_recorded) keeps row errors and clears token.
  await dryRunBtn.click();
  await expect(applyBtn).toBeEnabled();
  fx.setOpeningNext(() => ({
    status: 200,
    json: { dryRun: false, committed: false, validRows: 0, invalidRows: 1, rows: [{ row: 2, sku: "AM-TD-0001", variantId: varA, errors: [{ column: "sku", code: "opening_already_recorded", message: "Biến thể đã có lịch sử kho" }] }] }
  }));
  await applyBtn.click();
  await page.getByRole("dialog").getByRole("button", { name: "Áp dụng nhập tồn đầu kỳ" }).click();
  await expect(resultRegion.getByText(/Biến thể đã có lịch sử kho/)).toBeVisible();
  await expect(applyBtn).toBeDisabled();

  // 4) 400 opening_preview_invalid, 413, 415.
  await dryRunBtn.click();
  await expect(applyBtn).toBeEnabled();
  fx.rejectNext({ status: 400, code: "opening_preview_invalid" });
  await applyBtn.click();
  await page.getByRole("dialog").getByRole("button", { name: "Áp dụng nhập tồn đầu kỳ" }).click();
  await expect(page.getByRole("main").getByRole("alert").getByText(/hết hạn 30 phút/)).toBeVisible();
  await expect(applyBtn).toBeDisabled();

  fx.rejectNext({ status: 413, code: "file_limit_exceeded" });
  await dryRunBtn.click();
  await expect(page.getByRole("main").getByRole("alert").getByText(/5 MiB/)).toBeVisible();

  fx.rejectNext({ status: 415, code: "unsupported_format" });
  await dryRunBtn.click();
  await expect(page.getByRole("main").getByRole("alert").getByText(/CSV hoặc XLSX/)).toBeVisible();

  // 5) Successful dry-run -> apply commit.
  await dryRunBtn.click();
  await expect(applyBtn).toBeEnabled();
  await applyBtn.click();
  await page.getByRole("dialog").getByRole("button", { name: "Áp dụng nhập tồn đầu kỳ" }).click();
  await expect(page.getByText("Đã áp dụng nhập tồn đầu kỳ", { exact: true })).toBeVisible();
  await expect(page.getByText(/Đã ghi sổ kho cho 1 dòng biến thể/)).toBeVisible();
});

test("P1-13-B06 receipt full lifecycle: create draft -> edit -> post retry with identical Idempotency-Key -> cancel", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto("/inventory/receipts/new");

  await page.getByLabel("Nhà cung cấp").fill("Xưởng ấm Nghi Hưng");
  await selectDateTime(page, "Ngày giờ nhận hàng (giờ VN)", "2026-11-23T10:15");
  await page.getByRole("button", { name: "Thêm biến thể" }).click();
  await page.getByRole("checkbox", { name: /AM-TD-0001/ }).check();
  await page.getByRole("button", { name: /Thêm 1 biến thể/ }).click();
  await page.locator(`#qty-${varA}`).fill("4");
  await page.locator(`#cost-${varA}`).fill("900000");
  await page.getByRole("button", { name: "Tạo phiếu nhập nháp" }).click();

  await expect(page).toHaveURL(/\/inventory\/receipts\/[0-9a-f-]+$/);
  await page.getByLabel("Ghi chú").fill("Đã kiểm hàng");
  await page.getByRole("button", { name: "Lưu bản nháp" }).click();
  await expect(page.getByText("Đã lưu bản nháp phiếu nhập", { exact: true })).toBeVisible();

  // First post fails with 502; retry MUST send the exact same Idempotency-Key.
  fx.rejectNext({ status: 502, code: "" });
  await page.getByRole("button", { name: "Chốt phiếu nhập" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Xác nhận chốt phiếu" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toBeVisible();

  await page.getByRole("button", { name: "Chốt phiếu nhập" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Xác nhận chốt phiếu" }).click();
  await expect(page.getByText(/Đã chốt phiếu nhập/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Chốt phiếu nhập" })).toHaveCount(0);

  const postCalls = fx.calls.filter(c => c.path.endsWith("/post"));
  expect(postCalls).toHaveLength(2);
  expect(postCalls[0].headers["idempotency-key"]).toBe(postCalls[1].headers["idempotency-key"]);

  // Cancel another draft receipt.
  await page.goto(`/inventory/receipts/${receiptCancelId}`);
  await page.getByRole("button", { name: "Hủy phiếu nháp" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Xác nhận hủy phiếu" }).click();
  await expect(page.getByText(/Đã hủy phiếu nhập nháp/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Lưu bản nháp" })).toHaveCount(0);
});

test("P1-13-B07 sales without costs.read edits receipt draft omitting existing cost and requiring new line cost", async ({ page }) => {
  const fx = await setupFixture(page, { permissions: salesPerms, roles: ["sales"] });
  await page.goto(`/inventory/receipts/${receiptDraftId}`);

  await expect(page.getByText("800.000 đ")).toHaveCount(0);
  await expect(page.getByText(/Tổng giá trị phiếu nhập/)).toHaveCount(0);

  // Modify existing line quantity without touching blank cost, and add a new variant with cost=0.
  await page.locator(`#qty-${varA}`).fill("6");
  await page.getByRole("button", { name: "Thêm biến thể" }).click();
  await page.getByRole("checkbox", { name: /CH-MT-0002/ }).check();
  await page.getByRole("button", { name: /Thêm 1 biến thể/ }).click();
  await page.locator(`#qty-${varB}`).fill("2");
  await page.locator(`#cost-${varB}`).fill("0");

  await page.getByRole("button", { name: "Lưu bản nháp" }).click();
  await expect(page.getByText("Đã lưu bản nháp phiếu nhập", { exact: true })).toBeVisible();

  const patchCall = fx.calls.find(c => c.method === "PATCH" && c.path === `receipts/${receiptDraftId}`);
  expect(patchCall).toBeTruthy();
  const lines = patchCall!.body?.lines as Array<Record<string, unknown>>;
  expect(lines).toHaveLength(2);
  expect(lines[0]).toEqual({ variantId: varA, quantity: 6 });
  expect("unitCostVnd" in lines[0]).toBe(false);
  expect(lines[1]).toEqual({ variantId: varB, quantity: 2, unitCostVnd: 0 });
});

test("P1-13-B08 adjustments and damage enforce permissions and preserve form inputs on 409/422 errors", async ({ page }) => {
  const fx = await setupFixture(page, { permissions: ownerPerms });
  await page.goto("/inventory/adjustments");

  await page.getByRole("button", { name: "Chọn biến thể" }).click();
  await getModal(page, "Chọn biến thể cần điều chỉnh").getByRole("listitem").filter({ hasText: "AM-TD-0001" }).getByRole("button", { name: "Chọn", exact: true }).click();
  await selectCustomOption(page, "Chiều điều chỉnh", { value: "increase" });
  await page.getByLabel("Số lượng (nguyên dương)").fill("3");
  await page.getByLabel(/Lý do điều chỉnh/).fill("Tìm thấy thêm tại kệ phụ");

  // 409 unique_piece_violation preserves every input.
  fx.rejectNext({ status: 409, code: "unique_piece_violation" });
  await page.getByRole("button", { name: "Lưu điều chỉnh" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("độc bản");
  await expect(page.getByLabel("Số lượng (nguyên dương)")).toHaveValue("3");
  await expect(page.getByLabel(/Lý do điều chỉnh/)).toHaveValue("Tìm thấy thêm tại kệ phụ");

  // 422 out_of_stock also preserves every input.
  fx.rejectNext({ status: 422, code: "out_of_stock" });
  await page.getByRole("button", { name: "Lưu điều chỉnh" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("đang giữ");
  await expect(page.getByLabel(/Lý do điều chỉnh/)).toHaveValue("Tìm thấy thêm tại kệ phụ");

  // Retry succeeds for owner increase.
  await page.getByRole("button", { name: "Lưu điều chỉnh" }).click();
  await expect(page.getByText(/Tồn kho sau điều chỉnh/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Xem sổ kho biến thể" })).toBeVisible();

  // F2: sales submits negative damage adjustment and asserts exact POST payload.
  const salesPage = await page.context().newPage();
  try {
    const fxSales = await setupFixture(salesPage, { permissions: salesPerms, roles: ["sales"] });
    await salesPage.goto("/inventory/adjustments");
    const salesDirections = await getCustomSelectOptions(salesPage, "Chiều điều chỉnh");
    expect(salesDirections.some((o) => o.value === "increase")).toBe(false);
    await salesPage.getByRole("button", { name: "Chọn biến thể" }).click();
    await getModal(salesPage, "Chọn biến thể cần điều chỉnh").getByRole("listitem").filter({ hasText: "AM-TD-0001" }).getByRole("button", { name: "Chọn", exact: true }).click();
    await selectCustomOption(salesPage, "Loại nghiệp vụ", { value: "damage" });
    await salesPage.getByLabel("Số lượng (nguyên dương)").fill("2");
    await salesPage.getByLabel(/Lý do điều chỉnh/).fill("Vỡ nắp ấm khi vận chuyển");
    await salesPage.getByRole("button", { name: "Lưu điều chỉnh" }).click();
    await expect(salesPage.getByText(/Tồn kho sau điều chỉnh/)).toBeVisible();

    const damageCalls = fxSales.calls.filter(c => c.method === "POST" && c.path === "inventory/adjustments");
    expect(damageCalls).toHaveLength(1);
    expect(damageCalls[0].body).toEqual({
      variantId: varA,
      type: "damage",
      quantityDelta: -2,
      reason: "Vỡ nắp ấm khi vận chuyển"
    });
  } finally {
    await salesPage.close();
  }
});

for (const width of [390, 1280]) {
  test(`an adjustment whose answer was lost is repeated unchanged with the same key at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const fx = await setupFixture(page, { permissions: ownerPerms });
    await page.goto("/inventory/adjustments");
    await page.getByRole("button", { name: "Chọn biến thể" }).click();
    await getModal(page, "Chọn biến thể cần điều chỉnh").getByRole("listitem").filter({ hasText: "AM-TD-0001" }).getByRole("button", { name: "Chọn", exact: true }).click();
    await page.getByLabel("Số lượng (nguyên dương)").fill("2");
    await page.getByLabel(/Lý do điều chỉnh/).fill("Kiểm lại kệ trưng bày");

    fx.rejectNext({ status: 502, code: "" });
    await page.getByRole("button", { name: "Lưu điều chỉnh" }).click();
    const retry = page.getByRole("button", { name: "Thử lại yêu cầu cũ" });
    await expect(retry).toBeEnabled();
    await expect(page.getByText(/Chưa rõ máy chủ đã ghi điều chỉnh này hay chưa/)).toBeVisible();
    await expect(page.getByLabel("Số lượng (nguyên dương)")).toBeDisabled();
    await expect(page.getByRole("button", { name: "Đổi biến thể" })).toBeDisabled();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const axe = await new AxeBuilder({ page }).include("#main-content").withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(axe.violations).toEqual([]);

    await retry.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByText(/Tồn kho sau điều chỉnh/)).toBeVisible();
    await expect(page.getByLabel("Số lượng (nguyên dương)")).toBeEnabled();
    await page.getByLabel(/Lý do điều chỉnh/).fill("Vỡ thêm một chiếc");
    await page.getByRole("button", { name: "Lưu điều chỉnh" }).click();
    await expect.poll(() => fx.calls.filter(c => c.path === "inventory/adjustments").length).toBe(3);

    const [first, second, next] = fx.calls.filter(c => c.path === "inventory/adjustments");
    expect(first.headers["idempotency-key"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(second.headers["idempotency-key"]).toBe(first.headers["idempotency-key"]);
    expect(second.body).toEqual(first.body);
    expect(next.headers["idempotency-key"]).not.toBe(first.headers["idempotency-key"]);
  });
}

const qrAdjustmentForm = (page: Page) => page.getByRole("region", { name: "Điều chỉnh tồn kho & báo vỡ hỏng" });

test("QR mở đúng biến thể sau khi đăng nhập, rồi mới ghi khi xác nhận", async ({ page }) => {
  const fx = await setupFixture(page, { signedOut: true, totpRequired: true });
  const href = inventoryQrHref({ productId: prodB, variantId: varC });
  await page.goto(href);
  await expect(page).toHaveURL(new RegExp("/login\\?returnTo="));
  expect(fx.calls.some(call => call.path.startsWith("products/"))).toBe(false);
  const login = async () => {
    await page.getByLabel("Email công việc").fill("inventory-test@example.invalid");
    await page.getByLabel("Mật khẩu", { exact: true }).fill("Fixture-password1!");
    await page.getByLabel("Mã xác thực TOTP").fill("123456");
    await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  };
  await login();
  await expect(page).toHaveURL(new RegExp("/totp-setup\\?returnTo="));
  expect(fx.calls.some(call => call.path.startsWith("products/"))).toBe(false);
  await page.getByRole("button", { name: "Bắt đầu thiết lập" }).click();
  await page.getByLabel("Mã xác thực 6 số").fill("123456");
  await page.getByRole("button", { name: "Xác minh và hoàn tất" }).click();
  await expect(page).toHaveURL(new RegExp("/login\\?returnTo="));
  await login();
  await expect(page).toHaveURL(href);
  await expect(qrAdjustmentForm(page).getByText("CH-MT-0003", { exact: true })).toBeVisible();
  await expect(qrAdjustmentForm(page).getByText("CH-MT-0002", { exact: true })).toHaveCount(0);
  expect(fx.calls.filter(call => call.path === "inventory/adjustments")).toEqual([]);
  await page.getByRole("combobox", { name: "Chiều điều chỉnh" }).click();
  await page.getByRole("option", { name: "Tăng tồn kho (+)" }).click();
  await page.getByLabel(/Lý do điều chỉnh/).fill("Tìm thấy hàng khi kiểm kê");
  await page.getByRole("button", { name: "Lưu điều chỉnh" }).click();
  await expect(page.getByText(/Tồn kho sau điều chỉnh/)).toBeVisible();
  expect(fx.calls.find(call => call.path === "inventory/adjustments")?.body).toEqual({
    variantId: varC, quantityDelta: 1, type: "adjustment", reason: "Tìm thấy hàng khi kiểm kê"
  });
});

test("máy quét QR qua bàn phím giữ nội dung chưa lưu và từ chối mã sai", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto("/inventory/adjustments");
  const input = page.getByRole("combobox", { name: goodsBox });
  const origin = new URL(page.url()).origin;
  const scan = async (href: string) => { await input.fill(href); await input.press("Enter"); };

  await scan(new URL(inventoryQrHref({ productId: prodA, variantId: varA }), origin).href);
  await expect(qrAdjustmentForm(page).getByText("AM-TD-0001", { exact: true })).toBeVisible();
  await page.getByLabel(/Lý do điều chỉnh/).fill("Nội dung đang nhập");
  await scan(new URL(inventoryQrHref({ productId: prodB, variantId: varB }), origin).href);
  await expect(page.getByRole("dialog", { name: "Đổi sang món vừa chọn?" })).toBeVisible();
  await page.getByRole("button", { name: "Giữ nội dung" }).click();
  await expect(page.getByLabel(/Lý do điều chỉnh/)).toHaveValue("Nội dung đang nhập");
  await expect(qrAdjustmentForm(page).getByText("AM-TD-0001", { exact: true })).toBeVisible();
  await scan(new URL(inventoryQrHref({ productId: prodA, variantId: varC }), origin).href);
  // A label that names no goods never reaches the form, so nothing typed is given up for it.
  await expect(page.getByRole("alert").filter({ hasText: "Không tìm thấy sản phẩm của tem này" })).toBeVisible();
  await expect(page.getByLabel(/Lý do điều chỉnh/)).toHaveValue("Nội dung đang nhập");
  await expect(qrAdjustmentForm(page).getByText("CH-MT-0003", { exact: true })).toHaveCount(0);
  await scan(new URL(inventoryQrHref({ productId: prodB, variantId: varB }), origin).href);
  await page.getByRole("button", { name: "Bỏ nội dung và đổi món" }).click();
  await expect(qrAdjustmentForm(page).getByText("CH-MT-0002", { exact: true })).toBeVisible();
  await expect(page.getByLabel(/Lý do điều chỉnh/)).toHaveValue("");
  await scan(`https://example.invalid${inventoryQrHref({ productId: prodA, variantId: varA })}`);
  await expect(page.getByRole("alert").filter({ hasText: "Mã không hợp lệ" })).toBeVisible();
  expect(fx.calls.filter(call => call.path === "inventory/adjustments")).toEqual([]);
});

test("đường dẫn tem cũ ghép sai sản phẩm và biến thể thì báo không tìm thấy", async ({ page }) => {
  await setupFixture(page);
  await page.goto(inventoryQrHref({ productId: prodA, variantId: varC }));
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Không tìm thấy biến thể");
  await expect(qrAdjustmentForm(page).getByText("CH-MT-0003", { exact: true })).toHaveCount(0);
});

test("tem mới mang địa chỉ cửa hàng mở đúng biến thể trong Admin, không rời trang", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto("/inventory/adjustments");
  const input = page.getByRole("combobox", { name: goodsBox });
  const scan = async (text: string) => { await input.fill(text); await input.press("Enter"); };
  await scan(`https://tratamgiao.vn/q/${encodeVariantCode(varC)}`);
  await expect(qrAdjustmentForm(page).getByText("CH-MT-0003", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(inventoryQrHref({ productId: prodB, variantId: varC }));
  await expect(input).toHaveValue("");

  await scan(`https://tratamgiao.vn/q/${encodeVariantCode("00000000-0000-7000-8000-00000000dead")}`);
  await expect(page.getByRole("alert").filter({ hasText: "Không tìm thấy sản phẩm của tem này" })).toBeVisible();
  await scan(`https://trâtmgiao.vn/q/${encodeVariantCode(varC)}`);
  await expect(page.getByRole("alert").filter({ hasText: "Bộ gõ tiếng Việt đang bật" })).toBeVisible();
  await expect(qrAdjustmentForm(page).getByText("CH-MT-0003", { exact: true })).toBeVisible();
  expect(fx.calls.filter(call => call.path === "inventory/adjustments")).toEqual([]);
});

test("QR mới được giữ khi phiên hết hạn lúc tra biến thể", async ({ page }) => {
  const fx = await setupFixture(page);
  const first = inventoryQrHref({ productId: prodA, variantId: varA });
  const next = inventoryQrHref({ productId: prodB, variantId: varB });
  await page.goto(first);
  await expect(qrAdjustmentForm(page).getByText("AM-TD-0001", { exact: true })).toBeVisible();
  fx.expireOnProduct(prodB);
  const input = page.getByRole("combobox", { name: goodsBox });
  await input.fill(new URL(next, page.url()).href);
  await input.press("Enter");
  await expect(page.getByLabel("Email công việc")).toBeVisible();
  expect(new URL(page.url()).searchParams.get("returnTo")).toBe(next);
  await page.getByLabel("Email công việc").fill("inventory-test@example.invalid");
  await page.getByLabel("Mật khẩu", { exact: true }).fill("Fixture-password1!");
  await page.getByRole("button", { name: "Đăng nhập", exact: true }).click();
  await expect(page).toHaveURL(next);
  await expect(qrAdjustmentForm(page).getByText("CH-MT-0002", { exact: true })).toBeVisible();
  expect(fx.calls.filter(call => call.path === "inventory/adjustments")).toEqual([]);
});

async function mockQrCamera(page: Page, png: string | null = null) {
  await page.addInitScript(imageUrl => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", { configurable: true, value: async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 512;
      canvas.height = 512;
      const load = async (url: string) => {
        const loaded = new Image();
        loaded.src = url;
        await loaded.decode();
        return loaded;
      };
      let image = imageUrl ? await load(imageUrl) : null;
      // Another label, or none, held in front of the camera.
      document.addEventListener("test-camera-picture", event => {
        const url = (event as CustomEvent<string | null>).detail;
        if (url) void load(url).then(loaded => { image = loaded; });
        else image = null;
      });
      const context = canvas.getContext("2d")!;
      const draw = () => { if (image) context.drawImage(image, 0, 0); else context.fillRect(0, 0, 512, 512); };
      draw();
      const stream = canvas.captureStream(10);
      const ticker = window.setInterval(draw, 120);
      const track = stream.getVideoTracks()[0];
      const endTrack = () => track.dispatchEvent(new Event("ended"));
      document.addEventListener("test-camera-ended", endTrack, { once: true });
      const stop = track.stop.bind(track);
      track.stop = () => {
        window.clearInterval(ticker);
        document.removeEventListener("test-camera-ended", endTrack);
        document.documentElement.dataset.testQrCameraStopped = "true";
        stop();
      };
      return stream;
    } });
  }, png);
}

test("đọc tem QR từ camera và đóng luồng video", async ({ page, baseURL }) => {
  const fx = await setupFixture(page);
  const href = inventoryQrHref({ productId: prodA, variantId: varA });
  await mockQrCamera(page, await QRCode.toDataURL(new URL(href, baseURL).href, { width: 512 }));
  await page.goto("/inventory/adjustments");
  await page.getByRole("button", { name: "Quét bằng camera" }).click();
  await expect(qrAdjustmentForm(page).getByText("AM-TD-0001", { exact: true })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-test-qr-camera-stopped", "true");
  await expect(page.locator("video")).toHaveCount(0);
  expect(fx.calls.filter(call => call.path === "inventory/adjustments")).toEqual([]);
});

test("camera bị ngắt lúc quét QR giải phóng video và giữ cách quét bằng bàn phím", async ({ page }) => {
  await setupFixture(page);
  await mockQrCamera(page);
  await page.goto("/inventory/adjustments");
  await page.getByRole("button", { name: "Quét bằng camera" }).click();
  await expect.poll(() => page.locator("video").evaluate(video => Boolean((video as HTMLVideoElement).srcObject))).toBe(true);
  await page.evaluate(() => document.dispatchEvent(new Event("test-camera-ended")));
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Camera đã ngắt kết nối");
  await expect(page.locator("video")).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("data-test-qr-camera-stopped", "true");
  await expect(page.getByRole("combobox", { name: goodsBox })).toBeEnabled();
});

test("không tra biến thể qua QR khi thiếu quyền Kho hoặc quyền đọc Catalog", async ({ page }) => {
  const href = inventoryQrHref({ productId: prodA, variantId: varA });
  const fx = await setupFixture(page, { permissions: readOnlyPerms });
  await page.goto(href);
  await expect(page.getByRole("heading", { name: "Bạn chưa có quyền truy cập" })).toBeVisible();
  expect(fx.calls.some(call => call.path.startsWith("products/"))).toBe(false);

  const writer = await page.context().newPage();
  const writerFx = await setupFixture(writer, { permissions: ["inventory.read", "inventory.write"] });
  try {
    await writer.goto(href);
    await expect(writer.getByRole("main").getByRole("alert")).toContainText("Cần quyền đọc danh mục");
    await expect(writer.getByRole("button", { name: "Chọn biến thể" })).toBeVisible();
    expect(writerFx.calls.some(call => call.path.startsWith("products/"))).toBe(false);
  } finally {
    await writer.close();
  }
});

test("P1-13-B09 stocktake lifecycle: create -> sequential counts advance rowVersion -> submit -> approve -> cancel", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto("/inventory/stocktakes");

  await page.getByRole("button", { name: "Tạo phiên kiểm kê" }).click();
  const createModal = getModal(page, "Tạo phiên kiểm kê mới");
  await createModal.getByLabel(/Ghi chú phiên kiểm kê/).fill("Kiểm kê tháng 11");
  await createModal.getByRole("button", { name: "Tạo phiên kiểm kê" }).click();
  await expect(page).toHaveURL(/\/inventory\/stocktakes\/[0-9a-f-]+$/);

  // Count variant A.
  await page.getByRole("button", { name: "Chọn biến thể" }).click();
  await getModal(page, "Chọn biến thể kiểm kê").getByRole("listitem").filter({ hasText: "AM-TD-0001" }).getByRole("button", { name: "Chọn", exact: true }).click();
  await page.getByLabel(/Số đếm thực tế/).fill("6");
  await page.getByRole("button", { name: "Lưu số đếm" }).click();
  await expect(page.getByText("Đã lưu số đếm kiểm kê.")).toBeVisible();

  // Count variant B — must send updated rowVersion from count 1.
  await page.getByRole("button", { name: "Chọn biến thể" }).click();
  await getModal(page, "Chọn biến thể kiểm kê").getByRole("listitem").filter({ hasText: "CH-MT-0002" }).getByRole("button", { name: "Chọn", exact: true }).click();
  await page.getByLabel(/Số đếm thực tế/).fill("1");
  await page.getByRole("button", { name: "Lưu số đếm" }).click();
  await expect(page.getByRole("cell", { name: "+1" })).toBeVisible();
  await expect(page.getByRole("cell", { name: "-1" })).toBeVisible();

  const countCalls = fx.calls.filter(c => c.method === "PUT" && c.path.includes("/lines/"));
  expect(countCalls).toHaveLength(2);
  expect(countCalls[0].body?.rowVersion).not.toBe(countCalls[1].body?.rowVersion);

  // Submit & approve.
  await page.getByRole("button", { name: "Gửi duyệt" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Xác nhận gửi duyệt" }).click();
  await expect(page.getByText(/Đã gửi duyệt phiên kiểm kê/)).toBeVisible();

  await page.getByRole("button", { name: "Duyệt kiểm kê" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Xác nhận duyệt kiểm kê" }).click();
  await expect(page.getByText(/Đã duyệt phiên kiểm kê/)).toBeVisible();

  // Cancel from counting and from submitted.
  await page.goto(`/inventory/stocktakes/${stocktakeId}`);
  await page.getByRole("button", { name: "Hủy phiên" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Xác nhận hủy phiên" }).click();
  await expect(page.getByText(/Đã hủy phiên kiểm kê/)).toBeVisible();

  await page.goto(`/inventory/stocktakes/${stocktakeSubmitCancelId}`);
  await page.getByRole("button", { name: "Hủy phiên" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Xác nhận hủy phiên" }).click();
  await expect(page.getByText(/Đã hủy phiên kiểm kê/)).toBeVisible();
});

test("P1-13-B10 stocktake approve maps per-line 409/422 errors and guides stale count recovery", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto(`/inventory/stocktakes/${stocktakeSubmitCancelId}`);

  fx.rejectNext({
    status: 409,
    code: "stocktake_lines_invalid",
    errors: {
      [`lines[${varA}]`]: ["stocktake_count_stale"],
      [`lines[${varB}]`]: ["out_of_stock"],
      [`lines[${varC}]`]: ["unique_piece_violation"]
    }
  });
  await page.getByRole("button", { name: "Duyệt kiểm kê" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Xác nhận duyệt kiểm kê" }).click();

  await expect(page.getByText(/Vui lòng hủy phiên kiểm kê hiện tại và tạo phiên mới để đếm lại/)).toBeVisible();
  const linesRegion = page.getByRole("region", { name: "Bảng các dòng kiểm kê" });
  await expect(linesRegion.getByText(/Hàng độc bản chỉ cho phép tối đa 1/)).toBeVisible();
  await expect(linesRegion.getByText(/Tồn kho không đủ hoặc nhỏ hơn số lượng đang giữ/)).toBeVisible();
  // Approve remains usable (not misclassified as concurrency_conflict) and Cancel is ready.
  await expect(page.getByRole("button", { name: "Hủy phiên" })).toBeEnabled();
});

test("P1-13-B11 409 concurrency_conflict preserves unsaved drafts and recovers via explicit reload on receipt & stocktake", async ({ page }) => {
  const fx = await setupFixture(page);

  // 1) Receipt draft concurrency_conflict.
  await page.goto(`/inventory/receipts/${receiptDraftId}`);
  await page.getByLabel("Nhà cung cấp").fill("Nhà cung cấp đang sửa");
  fx.mutateReceiptRemote(receiptDraftId, { supplierName: "Bản mới từ máy khác", rowVersion: "rcpt-remote-2" });

  await page.getByRole("button", { name: "Lưu bản nháp" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("xung đột phiên bản");
  await expect(page.getByLabel("Nhà cung cấp")).toHaveValue("Nhà cung cấp đang sửa");
  await expect(page.getByRole("button", { name: "Lưu bản nháp" })).toBeDisabled();

  await page.getByRole("button", { name: "Bỏ thay đổi và tải phiên bản mới" }).click();
  await expect(page.getByLabel("Nhà cung cấp")).toHaveValue("Bản mới từ máy khác");
  await page.getByLabel("Nhà cung cấp").fill("Lưu sau khi đối chiếu");
  await page.getByRole("button", { name: "Lưu bản nháp" }).click();
  await expect(page.getByText("Đã lưu bản nháp phiếu nhập", { exact: true })).toBeVisible();

  // 2) Stocktake counting concurrency_conflict.
  await page.goto(`/inventory/stocktakes/${stocktakeId}`);
  await page.getByRole("button", { name: "Chọn biến thể" }).click();
  await getModal(page, "Chọn biến thể kiểm kê").getByRole("listitem").filter({ hasText: "AM-TD-0001" }).getByRole("button", { name: "Chọn", exact: true }).click();
  await page.getByLabel(/Số đếm thực tế/).fill("9");
  // Someone else counted other goods meanwhile: the count goes through beside theirs.
  fx.mutateStocktakeRemote(stocktakeId, { rowVersion: "st-remote-2" });
  await page.getByRole("button", { name: "Lưu số đếm" }).click();
  await expect(page.getByText("Đã lưu số đếm kiểm kê.", { exact: true })).toBeVisible();
  await expect(page.getByText("Phiên kiểm kê đã thay đổi ở phiên làm việc khác")).toHaveCount(0);

  // Someone else counted the same goods, even with the same number: their system quantity may differ, so ask.
  await page.getByRole("button", { name: "Chọn biến thể" }).click();
  await getModal(page, "Chọn biến thể kiểm kê").getByRole("listitem").filter({ hasText: "AM-TD-0001" }).getByRole("button", { name: "Chọn", exact: true }).click();
  await page.getByLabel(/Số đếm thực tế/).fill("9");
  fx.mutateStocktakeRemote(stocktakeId, { rowVersion: "st-remote-3" }, { variantId: varA, countedQty: 9, systemQtyAtCount: 9, countedAt: "2026-11-24T09:00:00Z" });
  await page.getByRole("button", { name: "Lưu số đếm" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("xung đột phiên bản");
  await expect(page.getByLabel(/Số đếm thực tế/)).toHaveValue("9");
  await expect(page.getByRole("button", { name: "Lưu số đếm" })).toBeDisabled();

  await page.getByRole("button", { name: "Bỏ thay đổi và tải phiên bản mới" }).click();
  await expect(page.getByRole("button", { name: "Lưu số đếm" })).toBeEnabled();
});

test("P1-13-B12 receipt form preserves lines on 400, 403, 409 and 422 unique_piece_violation without retry loop", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto(`/inventory/receipts/${receiptDraftId}`);
  await page.locator(`#qty-${varA}`).fill("7");

  for (const err of [
    { status: 400, code: "validation_failed", errors: { supplierName: ["Tên không hợp lệ"] } },
    { status: 403, code: "forbidden" },
    { status: 409, code: "unique_piece_violation", errors: { [`lines[${varA}]`]: ["unique_piece_violation"] } },
    { status: 422, code: "unique_piece_violation", errors: { [`lines[${varA}]`]: ["unique_piece_violation"] } }
  ]) {
    const beforeWrites = fx.calls.filter(c => c.method === "PATCH").length;
    fx.rejectNext(err);
    await page.getByRole("button", { name: "Lưu bản nháp" }).click();
    await expect(page.locator(`#qty-${varA}`)).toHaveValue("7");
    await expect(page.getByRole("button", { name: "Lưu bản nháp" })).toBeEnabled();
    expect(fx.calls.filter(c => c.method === "PATCH").length).toBe(beforeWrites + 1);
  }
  await expect(page.getByText(/Hàng độc bản chỉ cho phép tối đa 1/)).toBeVisible();
});

test("P1-13-B13 mobile 390x844 and desktop 1440x1000 layout, touch targets >= 44px, and axe-core 0 violations", async ({ page }) => {
  await setupFixture(page);
  await page.setViewportSize({ width: 390, height: 844 });

  const routes: Array<{ url: string; shot: string }> = [
    { url: "/inventory", shot: "mobile-stock.png" },
    { url: `/inventory/${varA}/movements`, shot: "mobile-movements.png" },
    { url: "/inventory/receipts", shot: "mobile-receipts.png" },
    { url: `/inventory/receipts/${receiptDraftId}`, shot: "mobile-receipt-detail.png" },
    { url: "/inventory/adjustments", shot: "mobile-adjustments.png" },
    { url: `/inventory/stocktakes/${stocktakeSubmitCancelId}`, shot: "mobile-stocktake-detail.png" },
    { url: "/inventory/opening-import", shot: "mobile-opening-import.png" }
  ];

  for (const item of routes) {
    await page.goto(item.url);
    await expect(page.locator("#main-content")).toBeVisible();
    const noOverflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(noOverflow, `Horizontal overflow on ${item.url}`).toBe(true);

    const smallControls = await page.evaluate(() => {
      const els = Array.from(document.querySelectorAll("#main-content button, #main-content input:not([type='checkbox']), #main-content select"));
      return els
        .filter(el => {
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0 && rect.height < 44;
        })
        .map(el => ({ tag: el.tagName, text: el.textContent?.trim() ?? "", h: Math.round(el.getBoundingClientRect().height) }));
    });
    expect(smallControls, `Controls < 44px on ${item.url}`).toEqual([]);

    const scan = await new AxeBuilder({ page }).include("#main-content").analyze();
    expect(scan.violations, `Axe violations on ${item.url}`).toEqual([]);

    await page.screenshot({ path: `../../artifacts/p1-13/${item.shot}`, fullPage: false });
  }

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/inventory");
  await expect(page.locator("#main-content")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  const desktopScan = await new AxeBuilder({ page }).include("#main-content").analyze();
  expect(desktopScan.violations).toEqual([]);
  await page.screenshot({ path: "../../artifacts/p1-13/desktop-stock.png", fullPage: false });
});

test("P1-13-B14 Escape closes dialog, dirty receipt guards leave, and 401 clears inventory cache to /login", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto(`/inventory/receipts/${receiptDraftId}`);

  // 1) Escape closes confirmation dialog.
  await page.getByRole("button", { name: "Hủy phiếu nháp" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // 2) Dirty form blocks leaving when user dismisses confirm dialog.
  await page.getByLabel("Ghi chú").fill("Chưa lưu");
  await page.getByRole("link", { name: /Danh sách phiếu nhập/ }).click();
  const leaveDialog = getModal(page, "Rời trang và bỏ thay đổi chưa lưu?");
  await expect(leaveDialog).toBeVisible();
  await leaveDialog.getByRole("button", { name: "Ở lại", exact: true }).click();
  await expect(leaveDialog).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/inventory/receipts/${receiptDraftId}$`));
  await expect(page.getByLabel("Ghi chú")).toHaveValue("Chưa lưu");

  // 3) 401 unauthenticated clears session/inventory cache and redirects to /login.
  fx.rejectNext({ status: 401, code: "unauthenticated" });
  await page.getByRole("button", { name: "Lưu bản nháp" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText("PN-261123-1")).toHaveCount(0);
});

test("P1-13-B15 F1 VariantPicker resets selections/search on close and confirm without re-inserting removed lines", async ({ page }) => {
  const fx = await setupFixture(page);

  // 1) Create receipt: add A -> remove A -> reopen picker -> count is 0, select B -> only B added & posted.
  await page.goto("/inventory/receipts/new");
  await page.getByRole("button", { name: "Thêm biến thể" }).click();
  await page.getByRole("checkbox", { name: /AM-TD-0001/ }).check();
  await page.getByRole("button", { name: "Thêm 1 biến thể" }).click();
  await expect(page.locator(`#qty-${varA}`)).toBeVisible();

  // Remove A from draft.
  await page.getByRole("button", { name: /Xóa dòng AM-TD-0001/ }).click();
  await expect(page.locator(`#qty-${varA}`)).toHaveCount(0);

  // Reopen picker: count MUST be 0 and A MUST be unchecked; check A then close with "Đóng" -> reopen still clean.
  await page.getByRole("button", { name: "Thêm biến thể" }).click();
  await expect(page.getByRole("dialog").getByText("Đã chọn 0 biến thể")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /AM-TD-0001/ })).not.toBeChecked();
  await page.getByLabel("Tìm theo SKU hoặc tên sản phẩm").fill("AM-TD");
  await page.getByRole("checkbox", { name: /AM-TD-0001/ }).check();
  await page.getByRole("dialog").getByRole("button", { name: "Đóng", exact: true }).click();

  // Reopen again after close: search and checkbox A MUST be reset; select only B and add.
  await page.getByRole("button", { name: "Thêm biến thể" }).click();
  await expect(page.getByLabel("Tìm theo SKU hoặc tên sản phẩm")).toHaveValue("");
  await expect(page.getByRole("dialog").getByText("Đã chọn 0 biến thể")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /AM-TD-0001/ })).not.toBeChecked();
  await page.getByRole("checkbox", { name: /CH-MT-0002/ }).check();
  await page.getByRole("button", { name: "Thêm 1 biến thể" }).click();

  await expect(page.locator(`#qty-${varB}`)).toBeVisible();
  await expect(page.locator(`#qty-${varA}`)).toHaveCount(0);
  await page.locator(`#qty-${varB}`).fill("3");
  await page.locator(`#cost-${varB}`).fill("50000");
  await page.getByRole("button", { name: "Tạo phiếu nhập nháp" }).click();
  await expect(page).toHaveURL(/\/inventory\/receipts\/[0-9a-f-]+$/);

  const createCall = fx.calls.find(c => c.method === "POST" && c.path === "receipts");
  expect(createCall).toBeTruthy();
  expect(createCall!.body?.lines).toEqual([{ variantId: varB, quantity: 3, unitCostVnd: 50_000 }]);

  // 2) Existing draft PATCH: remove B, reopen picker -> count 0, add C -> PATCH sends only C.
  await page.getByRole("button", { name: /Xóa dòng CH-MT-0002/ }).click();
  await page.getByRole("button", { name: "Thêm biến thể" }).click();
  await expect(page.getByRole("dialog").getByText("Đã chọn 0 biến thể")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /CH-MT-0002/ })).not.toBeChecked();
  await page.getByRole("checkbox", { name: /CH-MT-0003/ }).check();
  await page.getByRole("button", { name: "Thêm 1 biến thể" }).click();
  await page.locator(`#qty-${varC}`).fill("1");
  await page.locator(`#cost-${varC}`).fill("120000");
  await page.getByRole("button", { name: "Lưu bản nháp" }).click();
  await expect(page.getByText("Đã lưu bản nháp phiếu nhập", { exact: true })).toBeVisible();

  const patchCall = fx.calls.find(c => c.method === "PATCH" && c.path.startsWith("receipts/"));
  expect(patchCall).toBeTruthy();
  expect(patchCall!.body?.lines).toEqual([{ variantId: varC, quantity: 1, unitCostVnd: 120_000 }]);
});

test("P1-13-B16 F3 receipt, stocktake and ledger name their goods beyond 500 variants without reading the stock list", async ({ page }) => {
  const bigCatalog: StockRow[] = Array.from({ length: 600 }, (_, i) => ({
    variantId: uid(2000 + i + 1),
    productId: prodA,
    productTypeId: typeTeapot,
    sku: `SKU-CAT-${String(i + 1).padStart(4, "0")}`,
    productName: `Sản phẩm kho ${i + 1}`,
    variantName: null,
    availability: "in_stock",
    onHand: 5,
    reserved: 0,
    available: 5,
    lowStock: false,
    avgCostVnd: 100_000
  }));
  const beyond500VarId = uid(2550);
  const unknownVarId = uid(3999); // not in the catalog: an answer without names
  const receiptId = uid(481);
  const fallbackReceiptId = uid(482);
  const countId = uid(483);

  await page.addInitScript(() => {
    (window as unknown as { __copiedTexts?: string[] }).__copiedTexts = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          (window as unknown as { __copiedTexts: string[] }).__copiedTexts.push(text);
        }
      }
    });
  });

  const fx = await setupFixture(page, {
    stockRows: bigCatalog,
    receipts: {
      [receiptId]: {
        document: {
          id: receiptId,
          code: "PN-261123-81",
          status: "draft",
          supplierName: "Xưởng thử trang 2",
          note: null,
          receivedAt: null,
          createdAt: stamp,
          createdBy: actorId,
          postedAt: null,
          postedBy: null, currency: "VND",
          rowVersion: "early-v1"
        },
        lines: [{ variantId: beyond500VarId, quantity: 2, unitCostVnd: 100_000 }]
      },
      [fallbackReceiptId]: {
        document: {
          id: fallbackReceiptId,
          code: "PN-261123-82",
          status: "draft",
          supplierName: "Xưởng thử ngoài 500",
          note: null,
          receivedAt: null,
          createdAt: stamp,
          createdBy: actorId,
          postedAt: null,
          postedBy: null, currency: "VND",
          rowVersion: "fb-v1"
        },
        lines: [{ variantId: unknownVarId, quantity: 1, unitCostVnd: 100_000 }]
      }
    },
    stocktakes: {
      [countId]: {
        document: { id: countId, code: "KK-261123-83", status: "counting", note: null, createdAt: stamp, createdBy: actorId, submittedAt: null, approvedAt: null, approvedBy: null, rowVersion: "count-v1" },
        lines: [{ variantId: beyond500VarId, countedQty: 5, systemQtyAtCount: 5, countedAt: stamp, countedBy: actorId }]
      }
    },
    movements: { [beyond500VarId]: [] }
  });

  const stockCalls = () => fx.calls.filter(c => c.method === "GET" && c.path === "inventory");
  for (const url of [`/inventory/receipts/${receiptId}`, `/inventory/stocktakes/${countId}`]) {
    await page.goto(url);
    await expect(page.getByText("SKU-CAT-0550").first()).toBeVisible();
    await expect(page.getByText("Sản phẩm kho 550").first()).toBeVisible();
  }
  expect(stockCalls()).toHaveLength(0);

  // An empty ledger has no row to name the goods, so it asks for that one variant.
  await page.goto(`/inventory/${beyond500VarId}/movements`);
  await expect(page.getByText("SKU-CAT-0550").first()).toBeVisible();
  expect(stockCalls().map(c => c.query.get("variantId"))).toEqual([beyond500VarId]);

  // Without names from the server the short id stays readable and copyable.
  await page.goto(`/inventory/receipts/${fallbackReceiptId}`);
  const shortId = `${unknownVarId.slice(0, 8)}…${unknownVarId.slice(-4)}`;
  const copyBtn = page.getByRole("button", { name: `Sao chép mã biến thể ${shortId}` });
  await copyBtn.click();
  await expect(copyBtn).toHaveAttribute("data-copied", "true");
  await expect(page.getByText("Đã sao chép mã biến thể", { exact: true })).toBeVisible();
  const copied = await page.evaluate(() => (window as unknown as { __copiedTexts: string[] }).__copiedTexts);
  expect(copied).toEqual([unknownVarId]);
});

const summary = { note: null, createdAt: stamp, createdBy: actorId };
function manyGoods(): StockRow[] {
  return Array.from({ length: 502 }, (_, i) => ({
    variantId: uid(5000 + i), productId: prodA, productTypeId: typeTeapot, sku: `SKU-MAX-${String(i).padStart(4, "0")}`,
    productName: `Ấm số ${i}`, variantName: null, availability: "in_stock", onHand: 1, reserved: 0, available: 1, lowStock: false, avgCostVnd: 1000
  }));
}

test("a receipt tells how many of its 500 lines are left and stops at the limit", async ({ page }) => {
  const goods = manyGoods();
  const nearlyFullId = uid(484);
  await setupFixture(page, {
    stockRows: goods,
    receipts: { [nearlyFullId]: {
      document: { ...summary, id: nearlyFullId, code: "PN-261123-84", status: "draft", supplierName: null, receivedAt: null, postedAt: null, postedBy: null, currency: "VND", rowVersion: "max-v1" },
      lines: goods.slice(2, 501).map(row => ({ variantId: row.variantId, quantity: 1, unitCostVnd: 1000 }))
    } }
  });
  await page.goto(`/inventory/receipts/${nearlyFullId}`);
  await expect(page.getByText("Đã dùng 499/500 dòng")).toBeVisible();
  await expect(page.getByText(/chỉ còn thêm được 1 dòng/)).toBeVisible();
  await page.getByRole("button", { name: "Thêm biến thể" }).click();
  const picker = getModal(page, "Thêm biến thể vào phiếu nhập");
  await picker.getByRole("checkbox", { name: /SKU-MAX-0000/ }).check();
  await expect(picker.getByText(/Đã chọn đủ 1 dòng còn trống/)).toBeVisible();
  await expect(picker.getByRole("checkbox", { name: /SKU-MAX-0001/ })).toBeDisabled();
  await picker.getByRole("button", { name: "Thêm 1 biến thể" }).click();
  await expect(page.getByText(/Phiếu nhập đã đủ 500 dòng/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Thêm biến thể" })).toBeDisabled();
});

test("a full stocktake refuses new goods with the reason and still recounts its own lines", async ({ page }) => {
  const goods = manyGoods();
  const fullCountId = uid(485);
  const fx = await setupFixture(page, {
    stockRows: goods,
    stocktakes: { [fullCountId]: {
      document: { ...summary, id: fullCountId, code: "KK-261123-85", status: "counting", submittedAt: null, approvedAt: null, approvedBy: null, rowVersion: "max-c1" },
      lines: goods.slice(2).map(row => ({ variantId: row.variantId, countedQty: 1, systemQtyAtCount: 1, countedAt: stamp, countedBy: actorId }))
    } }
  });
  await page.goto(`/inventory/stocktakes/${fullCountId}`);
  await expect(page.getByText(/Phiên kiểm kê đã đủ 500 dòng/)).toBeVisible();
  const count = async (sku: string) => {
    await page.getByRole("button", { name: /^(Chọn|Đổi) biến thể$/ }).click();
    await getModal(page, "Chọn biến thể kiểm kê").getByRole("listitem").filter({ hasText: sku }).getByRole("button", { name: "Chọn", exact: true }).click();
    await page.getByLabel(/Số đếm thực tế/).fill("2");
    await page.getByRole("button", { name: "Lưu số đếm" }).click();
  };
  await count("SKU-MAX-0000");
  await expect(page.getByText(/Phiên kiểm kê đã đủ 500 dòng/)).toHaveCount(2);
  expect(fx.calls.filter(c => c.method === "PUT")).toHaveLength(0);
  // A line that is already there can still be counted again.
  await count("SKU-MAX-0002");
  await expect.poll(() => fx.calls.filter(c => c.method === "PUT").length).toBe(1);
});

const postedMovementId = uid(611);

function postedReceipt(costs = true): Record<string, ReceiptView> {
  return {
    [receiptDraftId]: {
      document: {
        id: receiptDraftId, code: "PN-261123-1", status: "posted", supplierName: "Xưởng gốm Phù Lãng", note: null,
        receivedAt: stamp, createdAt: stamp, createdBy: actorId, postedAt: stamp, postedBy: actorId, currency: "VND", rowVersion: "rcpt-v1"
      },
      lines: [{ variantId: varA, quantity: 10, movementId: postedMovementId, ...(costs ? { unitCostVnd: 100_000 } : {}) }]
    }
  };
}

test("sửa giá vốn phiếu đã chốt: tính thử, bắt buộc lý do, gửi lại đúng yêu cầu cũ", async ({ page }) => {
  const fx = await setupFixture(page, { receipts: postedReceipt() });
  await page.goto(`/inventory/receipts/${receiptDraftId}`);
  await page.getByRole("button", { name: "Sửa giá vốn AM-TD-0001" }).click();
  const dialog = getModal(page, "Sửa giá vốn đã nhập");

  await dialog.getByRole("button", { name: "Tính thử" }).click();
  await expect(dialog.getByText("Nhập giá vốn nguyên không âm (VND).")).toBeVisible();
  await dialog.getByLabel("Giá vốn đúng (VND)").fill("100.000");
  await dialog.getByRole("button", { name: "Tính thử" }).click();
  await expect(dialog.getByText("Giá vốn mới phải khác giá đang ghi.")).toBeVisible();
  expect(fx.calls.filter(c => c.path === "inventory/cost-corrections/preview")).toHaveLength(0);

  await dialog.getByLabel("Giá vốn đúng (VND)").fill("130.000");
  await dialog.getByRole("button", { name: "Tính thử" }).click();
  const figures = dialog.getByRole("region", { name: "Kết quả tính thử" });
  await expect(figures).toContainText("100.000 đ");
  await expect(figures).toContainText("130.000 đ");
  await expect(figures).toContainText("120.000 đ");
  await expect(figures).toContainText("Cộng vào chi phí của tháng này.");
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);

  // A changed cost needs new figures before it can be saved.
  await dialog.getByLabel("Giá vốn đúng (VND)").fill("125000");
  await expect(figures).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Ghi giá vốn mới" })).toHaveCount(0);
  await dialog.getByLabel("Giá vốn đúng (VND)").fill("130000");
  await dialog.getByRole("button", { name: "Tính thử" }).click();

  await dialog.getByRole("button", { name: "Ghi giá vốn mới" }).click();
  await expect(dialog.getByText("Nhập lý do sửa giá vốn, tối thiểu 3 ký tự.")).toBeVisible();
  await dialog.getByLabel("Lý do sửa").fill("Nhập nhầm giá trên hóa đơn");
  fx.rejectNext({ status: 502, code: "" });
  await dialog.getByRole("button", { name: "Ghi giá vốn mới" }).click();
  await expect(dialog.getByText(/giá vốn chỉ được sửa một lần/)).toBeVisible();
  await expect(dialog.getByLabel("Giá vốn đúng (VND)")).toBeDisabled();
  await dialog.getByRole("button", { name: "Thử lại yêu cầu cũ" }).click();
  await expect(dialog).toBeHidden();

  const writes = fx.calls.filter(c => c.path === "inventory/cost-corrections" && c.method === "POST");
  expect(writes).toHaveLength(2);
  expect(writes[1].headers["idempotency-key"]).toBe(writes[0].headers["idempotency-key"]);
  expect(writes[1].body).toEqual(writes[0].body);
  expect(writes[0].body).toEqual({
    movementId: postedMovementId, expectedUnitCostVnd: 100_000, unitCostVnd: 130_000, reason: "Nhập nhầm giá trên hóa đơn"
  });

  const main = page.getByRole("main");
  await expect(main).toContainText("Đơn giá vốn: 100.000 đ");
  await expect(main).toContainText("Đã sửa thành: 130.000 đ");
  await expect(main).toContainText("Sau khi sửa giá vốn");
  await expect(main).toContainText("1.300.000 đ");
  await page.getByRole("button", { name: "Sửa giá vốn AM-TD-0001" }).click();
  await expect(dialog.getByRole("region", { name: "Các lần sửa trước" })).toContainText("Nhập nhầm giá trên hóa đơn");
});

test("sửa giá vốn phiếu tệ: tỷ giá điền sẵn, gửi giá tệ kèm tỷ giá, gửi lại đúng yêu cầu cũ", async ({ page }) => {
  const posted = postedReceipt()[receiptDraftId];
  const fx = await setupFixture(page, {
    receipts: {
      [receiptDraftId]: {
        document: { ...posted.document, currency: "CNY", exchangeRate: 3650.5 },
        lines: posted.lines.map(line => ({ ...line, unitCostCny: 100, unitCostVnd: 365_050 }))
      }
    }
  });
  await page.goto(`/inventory/receipts/${receiptDraftId}`);
  await page.getByRole("button", { name: "Sửa giá vốn AM-TD-0001" }).click();
  const dialog = getModal(page, "Sửa giá vốn đã nhập");
  const price = dialog.getByLabel("Giá nhập đúng (tệ)");
  const rate = dialog.getByLabel("Tỷ giá (đồng cho 1 tệ)");
  const calculate = dialog.getByRole("button", { name: "Tính thử" });
  const figures = dialog.getByRole("region", { name: "Kết quả tính thử" });
  await expect(rate).toHaveValue("3650,5");

  await price.fill("128,55");
  await rate.fill("365");
  await calculate.click();
  await expect(dialog.getByText(/Tỷ giá phải từ 1.000 đến 10.000/)).toBeVisible();
  expect(fx.calls.filter(c => c.path === "inventory/cost-corrections/preview")).toHaveLength(0);

  await rate.fill("3650,5");
  await calculate.click();
  await expect(figures).toContainText("469.272 đ");
  // A changed rate needs new figures before it can be saved.
  await rate.fill("3700");
  await expect(figures).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Ghi giá vốn mới" })).toHaveCount(0);
  await calculate.click();
  await expect(figures).toContainText("475.635 đ");
  const previews = fx.calls.filter(c => c.path === "inventory/cost-corrections/preview");
  expect(previews.map(c => c.body)).toEqual([
    { movementId: postedMovementId, unitCostCny: 128.55, exchangeRate: 3650.5 },
    { movementId: postedMovementId, unitCostCny: 128.55, exchangeRate: 3700 }
  ]);

  await dialog.getByLabel("Lý do sửa").fill("Nhập nhầm tỷ giá");
  fx.rejectNext({ status: 502, code: "" });
  await dialog.getByRole("button", { name: "Ghi giá vốn mới" }).click();
  await expect(dialog.getByText(/giá vốn chỉ được sửa một lần/)).toBeVisible();
  await expect(price).toBeDisabled();
  await expect(rate).toBeDisabled();
  await dialog.getByRole("button", { name: "Thử lại yêu cầu cũ" }).click();
  await expect(dialog).toBeHidden();

  const writes = fx.calls.filter(c => c.path === "inventory/cost-corrections" && c.method === "POST");
  expect(writes).toHaveLength(2);
  expect(writes[0].headers["idempotency-key"]).toBeTruthy();
  expect(writes[1].headers["idempotency-key"]).toBe(writes[0].headers["idempotency-key"]);
  expect(writes[1].body).toEqual(writes[0].body);
  expect(writes[0].body).toEqual({
    movementId: postedMovementId, expectedUnitCostVnd: 365_050, unitCostCny: 128.55, exchangeRate: 3700, reason: "Nhập nhầm tỷ giá"
  });
  await expect(page.getByRole("main")).toContainText("Đã sửa thành: 475.635 đ");
});

test("sửa giá vốn khi người khác vừa sửa trước: tính lại theo giá mới, không mất nội dung", async ({ page }) => {
  const fx = await setupFixture(page, { receipts: postedReceipt() });
  await page.goto(`/inventory/receipts/${receiptDraftId}`);
  await page.getByRole("button", { name: "Sửa giá vốn AM-TD-0001" }).click();
  const dialog = getModal(page, "Sửa giá vốn đã nhập");
  await dialog.getByLabel("Giá vốn đúng (VND)").fill("130000");
  await dialog.getByRole("button", { name: "Tính thử" }).click();
  await dialog.getByLabel("Lý do sửa").fill("Nhập nhầm giá");

  fx.corrections.unshift({
    id: uid(850), movementId: postedMovementId, movementType: "receipt", receiptId: receiptDraftId, oldUnitCostVnd: 100_000,
    newUnitCostVnd: 120_000, avgCostBeforeVnd: 100_000, avgCostAfterVnd: 120_000, onHand: 6, expensedVnd: 80_000,
    reason: "Người khác sửa", actorId, occurredAt: stamp
  });
  await dialog.getByRole("button", { name: "Ghi giá vốn mới" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByText("Người khác sửa")).toBeVisible();
  await expect(dialog.getByLabel("Giá vốn đúng (VND)")).toHaveValue("130000");
  await dialog.getByRole("button", { name: "Tính thử" }).click();
  await expect(dialog.getByRole("region", { name: "Kết quả tính thử" })).toContainText("40.000 đ");
  await expect(dialog.getByLabel("Lý do sửa")).toHaveValue("Nhập nhầm giá");
  await dialog.getByRole("button", { name: "Ghi giá vốn mới" }).click();
  await expect(dialog).toBeHidden();
  expect(fx.corrections[0]).toMatchObject({ oldUnitCostVnd: 120_000, newUnitCostVnd: 130_000 });
});

test("sửa giá vốn từ sổ kho, chỉ ở dòng nhập và chỉ cho người đủ quyền", async ({ page }) => {
  const movements: Record<string, MovementRow[]> = {
    [varA]: [
      { id: uid(602), movementType: "sale", quantity: -4, onHandAfter: 6, unitCostVnd: 100_000, refType: "order", refId: uid(990), reason: null, actorType: "staff", actorId, occurredAt: "2026-11-23T08:00:00Z", createdAt: stamp },
      { id: uid(601), movementType: "opening", quantity: 10, onHandAfter: 10, unitCostVnd: 100_000, refType: "opening", refId: null, reason: null, actorType: "staff", actorId, occurredAt: "2026-11-22T08:00:00Z", createdAt: stamp }
    ]
  };
  const fx = await setupFixture(page, { movements });
  await page.goto(`/inventory/${varA}/movements`);
  const row = (text: string) => page.getByRole("row").filter({ hasText: text });
  await row("Bán hàng").click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: /Sao chép mã bút toán/ })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Sửa giá vốn" })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await row("Tồn đầu kỳ").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Sửa giá vốn" }).click();
  const dialog = getModal(page, "Sửa giá vốn đã nhập");
  await dialog.getByLabel("Giá vốn đúng (VND)").fill("90000");
  await dialog.getByRole("button", { name: "Tính thử" }).click();
  await expect(dialog.getByRole("region", { name: "Kết quả tính thử" })).toContainText("Trừ khỏi chi phí của tháng này.");
  await dialog.getByLabel("Lý do sửa").fill("Nhập nhầm tồn đầu kỳ");
  fx.rejectNext({ status: 409, code: "stock_ledger_mismatch" });
  await dialog.getByRole("button", { name: "Ghi giá vốn mới" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Hãy đối soát kho trước.");
  await dialog.getByRole("button", { name: "Ghi giá vốn mới" }).click();
  await expect(dialog).toBeHidden();
  await expect(row("Tồn đầu kỳ")).toContainText("Đã sửa: 90.000 đ");
});

test("nhân viên thiếu quyền không thấy nút sửa giá vốn; hộp thoại vừa màn hình điện thoại", async ({ page, browser }) => {
  await setupFixture(page, { permissions: salesPerms, receipts: postedReceipt(false) });
  await page.goto(`/inventory/receipts/${receiptDraftId}`);
  await expect(page.getByRole("main")).toContainText("AM-TD-0001");
  await expect(page.getByRole("button", { name: /Sửa giá vốn/ })).toHaveCount(0);

  const phone = await browser.newPage({ viewport: { width: 360, height: 740 } });
  await setupFixture(phone, { receipts: postedReceipt() });
  await phone.goto(new URL(`/inventory/receipts/${receiptDraftId}`, page.url()).href);
  await phone.getByRole("button", { name: "Sửa giá vốn AM-TD-0001" }).click();
  const dialog = getModal(phone, "Sửa giá vốn đã nhập");
  // The dearest cost the screen accepts (BR-INV-15).
  await dialog.getByLabel("Giá vốn đúng (VND)").fill("99999999900");
  await dialog.getByRole("button", { name: "Tính thử" }).click();
  await expect(dialog.getByRole("region", { name: "Kết quả tính thử" })).toBeVisible();
  expect(await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  const overflow = await dialog.evaluate(root => [...root.querySelectorAll("*")].filter(el => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible").map(el => el.className));
  expect(overflow).toEqual([]);
  await phone.close();
});

test("stock opened from one product shows that product only, and the whole stock on request", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto(`/inventory?productId=${prodA}`);
  await expect(page.getByRole("status").filter({ hasText: /Đang xem tồn kho của: / })).toBeVisible();
  await expect(page.getByRole("cell", { name: /AM-TD-0001/ }).first()).toBeVisible();
  await expect(page.getByRole("table", { name: "Danh sách tồn kho theo biến thể" }).getByRole("cell", { name: /CH-MT-0002/ })).toHaveCount(0);
  // The totals cannot be narrowed to one product, so they are not shown beside it.
  await expect(page.getByRole("heading", { name: "Tổng hàng tồn" })).toHaveCount(0);
  expect(fx.calls.filter(c => c.path === "inventory" && c.query.get("pageSize") === "20").every(c => c.query.get("productId") === prodA)).toBe(true);
  await page.getByRole("button", { name: "Xem cả kho" }).click();
  await expect(page).toHaveURL(/\/inventory$/);
  await expect(page.getByRole("table", { name: "Danh sách tồn kho theo biến thể" }).getByRole("cell", { name: /CH-MT-0002/ }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tổng hàng tồn" })).toBeVisible();
});

test("an opening import that lost its answer points to the stock ledger instead of calling it a failure", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto("/inventory/opening-import");
  await page.getByLabel("Tệp tồn đầu kỳ (.csv, .xlsx)").setInputFiles({ name: "a.csv", mimeType: "text/csv", buffer: Buffer.from("sku,quantity,unit_cost_vnd\nAM-TD-0001,5,100000\n") });
  await page.getByRole("button", { name: "Chạy thử", exact: true }).click();
  await expect(page.getByRole("button", { name: "Áp dụng nhập tồn đầu kỳ" })).toBeEnabled();
  const apply = async () => {
    await page.getByRole("button", { name: "Áp dụng nhập tồn đầu kỳ" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Áp dụng nhập tồn đầu kỳ" }).click();
  };
  fx.setOpeningNext(() => ({ status: 502, json: {} }));
  await apply();
  await expect(page.getByText("Chưa rõ kết quả", { exact: true })).toBeVisible();
  fx.setOpeningNext(() => ({
    status: 200,
    json: { dryRun: false, committed: false, validRows: 0, invalidRows: 1, rows: [{ row: 2, sku: "AM-TD-0001", variantId: varA, errors: [{ column: "sku", code: "opening_already_recorded", message: "Đã có biến động kho" }] }] }
  }));
  await apply();
  await expect(page.getByRole("alert").filter({ hasText: "Có thể lần trước đã ghi xong" })).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "Chưa thể ghi tồn đầu kỳ" })).toHaveCount(0);
});

const labelOf = (variantId: string) => `https://tratamgiao.vn/q/${encodeVariantCode(variantId)}`;
const labelPicture = (variantId: string) => QRCode.toDataURL(labelOf(variantId), { width: 512 });
const holdUp = (page: Page, picture: string | null) => page.evaluate(detail => { document.dispatchEvent(new CustomEvent("test-camera-picture", { detail })); }, picture);
const writes = (fx: { calls: RecordedCall[] }) => fx.calls.filter(call => call.method !== "GET" && !/^(auth\/|inventory\/lookup)/.test(call.path));
async function pasteInto(page: Page, text: string) {
  await page.getByRole("combobox", { name: goodsBox }).evaluate((box, value) => {
    const data = new DataTransfer();
    data.setData("text", value);
    box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, text);
}

test("phiếu nhập: gõ tên ra gợi ý, quét liên tiếp thì cộng số lượng, không gửi nhầm phiếu", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto("/inventory/receipts/new");
  const box = page.getByRole("combobox", { name: goodsBox });
  await box.fill("chén");
  await expect(page.getByRole("option")).toHaveCount(2);
  await box.press("ArrowDown");
  await box.press("Enter");
  await expect(page.locator(`#qty-${varB}`)).toHaveValue("1");
  await expect(box).toHaveValue("");
  await expect(box).toBeFocused();

  // A hand scanner types whole labels, one straight after the other.
  await page.keyboard.insertText(labelOf(varA));
  await page.keyboard.press("Enter");
  await page.keyboard.insertText(labelOf(varA));
  await page.keyboard.press("Enter");
  await page.keyboard.insertText("am-td-0001");
  await page.keyboard.press("Enter");
  await expect(page.locator(`#qty-${varA}`)).toHaveValue("3");
  await expect(page.getByRole("status").filter({ hasText: "AM-TD-0001" })).toContainText("số lượng 3");

  // One without Enter is taken as soon as it is complete.
  await page.keyboard.insertText(labelOf(varB));
  await expect(page.locator(`#qty-${varB}`)).toHaveValue("2");

  // Only one of a unique piece, however often it is scanned.
  for (let i = 0; i < 2; i++) { await page.keyboard.insertText(labelOf(varC)); await page.keyboard.press("Enter"); }
  await expect(page.getByRole("status").filter({ hasText: "CH-MT-0003" })).toContainText("Hàng độc bản");
  await expect(page.locator(`#qty-${varC}`)).toHaveValue("1");

  // Nothing certain is found: the staff member chooses, and the unknown code stays on screen.
  await page.keyboard.insertText("KHONG-CO-1");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("list", { name: "Mã cần xem lại" })).toContainText("KHONG-CO-1");
  expect(writes(fx)).toEqual([]);
  await expect(page).toHaveURL(/receipts\/new$/);
});

test("phiếu nhập: dán từ Excel, xem trước, sửa từng dòng rồi mới thêm", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto(`/inventory/receipts/${receiptDraftId}`);
  await pasteInto(page, "Mã\tTên\tSố lượng\tGiá nhập\nAM-TD-0001\tẤm\t2\t900.000\nCH-MT-0002\tChén\t12\t45.000\nchén\t\t1\t60000\nMã lạ\t\t4\t1000");
  const dialog = getModal(page, "Thêm nhiều món vào phiếu nhập");
  await expect(dialog.getByText("Khớp 2", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Cần chọn 1", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Không thấy 1", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Đã có 3 trong phiếu, sẽ cộng thêm.")).toBeVisible();
  await dialog.getByRole("list", { name: "Gợi ý cho dòng 3" }).getByRole("button", { name: /CH-MT-0003/ }).click();
  await dialog.getByRole("textbox", { name: "Số lượng dòng 2" }).fill("1x");
  await expect(dialog.getByText("Phải là số nguyên từ 1.")).toBeVisible();
  await dialog.getByRole("textbox", { name: "Số lượng dòng 2" }).fill("10");
  const scan = await new AxeBuilder({ page }).include('[data-ui-modal-layer="base"]').analyze();
  expect(scan.violations).toEqual([]);
  await dialog.getByRole("button", { name: "Thêm 3 món" }).click();

  // The line nobody understood waits in the list; closing asks first.
  await expect(dialog.getByRole("list", { name: "Danh sách xem trước" }).getByRole("listitem")).toHaveCount(1);
  await expect(dialog.getByText("Mã lạ").first()).toBeVisible();
  await dialog.getByRole("button", { name: "Đóng hộp thoại" }).click();
  await getModal(page, "Bỏ danh sách đang xem?").getByRole("button", { name: "Bỏ danh sách" }).click();
  await expect(dialog).toBeHidden();

  await expect(page.locator(`#qty-${varA}`)).toHaveValue("5");
  // A price already in the receipt is not replaced, and the staff member is told.
  await expect(page.locator(`#cost-${varA}`)).toHaveValue("800000");
  await expect(page.getByText("1 món đã có giá trong phiếu nên giữ giá cũ.")).toBeVisible();
  await page.getByRole("button", { name: "Lưu bản nháp" }).click();
  await expect(page.getByText("Đã lưu bản nháp phiếu nhập", { exact: true })).toBeVisible();
  expect(writes(fx).map(call => call.body?.lines)).toEqual([[
    { variantId: varA, quantity: 5, unitCostVnd: 800_000 }, { variantId: varB, quantity: 10, unitCostVnd: 45_000 }, { variantId: varC, quantity: 1, unitCostVnd: 60_000 }
  ]]);
});

test("phiếu tệ: cột giá dán vào là giá tệ", async ({ page }) => {
  await setupFixture(page);
  await page.goto("/inventory/receipts/new");
  await selectCustomOption(page, "Giá nhập tính bằng", { value: "CNY" });
  await page.getByRole("button", { name: "Dán danh sách" }).click();
  const dialog = getModal(page, "Thêm nhiều món vào phiếu nhập");
  await dialog.getByLabel("Danh sách mã hoặc tên").fill("CH-MT-0002\t3\t128,5");
  await dialog.getByRole("button", { name: "Xem trước" }).click();
  await expect(dialog.getByRole("textbox", { name: "Giá nhập (tệ) dòng 1" })).toHaveValue("128,5");
  await dialog.getByRole("button", { name: "Thêm 1 món" }).click();
  await expect(page.locator(`#cost-${varB}`)).toHaveValue("128,5");
  await expect(page.locator(`#qty-${varB}`)).toHaveValue("3");
});

test("dán quá số dòng còn trống hoặc quá 500 dòng thì báo rõ, không thêm nửa chừng", async ({ page }) => {
  const goods = manyGoods();
  const nearlyFullId = uid(486);
  await setupFixture(page, { stockRows: goods, receipts: { [nearlyFullId]: {
    document: { ...summary, id: nearlyFullId, code: "PN-261123-86", status: "draft", supplierName: null, receivedAt: null, postedAt: null, postedBy: null, currency: "VND", rowVersion: "max-v1" },
    lines: goods.slice(2, 501).map(row => ({ variantId: row.variantId, quantity: 1, unitCostVnd: 1000 }))
  } } });
  await page.goto(`/inventory/receipts/${nearlyFullId}`);
  await pasteInto(page, "SKU-MAX-0000\nSKU-MAX-0001\nSKU-MAX-0002");
  const dialog = getModal(page, "Thêm nhiều món vào phiếu nhập");
  await expect(dialog.getByText(/chỉ còn thêm được 1 dòng, danh sách có 2 món mới/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Thêm 3 món" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Bỏ dòng 1" }).click();
  await dialog.getByRole("button", { name: "Thêm 2 món" }).click();
  await expect(page.getByText(/Phiếu nhập đã đủ 500 dòng/)).toBeVisible();
  // While it closes the dialog still holds the cursor.
  await expect(dialog).toBeHidden();
  const box = page.getByRole("combobox", { name: goodsBox });
  await box.fill("SKU-MAX-0000");
  await box.press("Enter");
  await expect(page.getByText("Phiếu đã đủ dòng nên chưa thêm món này.")).toBeVisible();

  await page.getByRole("button", { name: "Dán danh sách" }).click();
  await dialog.getByLabel("Danh sách mã hoặc tên").fill(Array.from({ length: 501 }, (_, i) => `SP-${i}`).join("\n"));
  await dialog.getByRole("button", { name: "Xem trước" }).click();
  await expect(dialog.getByRole("alert")).toContainText("danh sách này có 501 dòng");
});

test("camera quét liên tục nhiều món không phải mở lại, một tem không bị đọc lặp", async ({ page }) => {
  await setupFixture(page);
  await mockQrCamera(page, await labelPicture(varA));
  await page.goto("/inventory/receipts/new");
  await page.getByRole("button", { name: "Quét bằng camera" }).click();
  await expect(page.locator(`#qty-${varA}`)).toHaveValue("1");
  // Held still, the same label is not counted again.
  await page.waitForTimeout(2_500);
  await expect(page.locator(`#qty-${varA}`)).toHaveValue("1");
  await holdUp(page, await labelPicture(varB));
  await expect(page.locator(`#qty-${varB}`)).toHaveValue("1");
  await holdUp(page, null);
  await page.waitForTimeout(1_800);
  await holdUp(page, await labelPicture(varA));
  await expect(page.locator(`#qty-${varA}`)).toHaveValue("2");
  await expect(page.locator("video")).toBeVisible();
  await page.getByRole("button", { name: "Tắt camera" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-test-qr-camera-stopped", "true");
  await expect(page.locator("video")).toHaveCount(0);
});

/** One picture with several labels, as photographed on a table. */
async function pictureOf(page: Page, ids: string[]) {
  const labels = await Promise.all(ids.map(id => QRCode.toDataURL(labelOf(id), { width: 260 })));
  const url = await page.evaluate(async sources => {
    const canvas = document.createElement("canvas");
    canvas.width = 340 * Math.max(1, sources.length);
    canvas.height = 360;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#e8e4da";
    context.fillRect(0, 0, canvas.width, canvas.height);
    for (const [index, source] of sources.entries()) {
      const image = new Image();
      image.src = source;
      await image.decode();
      context.drawImage(image, 40 + index * 340, 50);
    }
    return canvas.toDataURL("image/png");
  }, labels);
  return Buffer.from(url.split(",")[1], "base64");
}

test("chọn ảnh có sẵn: đọc hết các tem trong ảnh, đếm cả tem trùng, báo ảnh không có mã", async ({ page }) => {
  await setupFixture(page);
  await page.goto("/inventory/receipts/new");
  const several = await pictureOf(page, [varA, varB, varA]);
  const files = page.getByLabel("Ảnh mã QR", { exact: true });
  await files.setInputFiles([
    { name: "ban.png", mimeType: "image/png", buffer: several },
    { name: "trong.png", mimeType: "image/png", buffer: await pictureOf(page, []) }
  ]);
  const dialog = getModal(page, "Thêm nhiều món vào phiếu nhập");
  await expect(dialog.getByText("Đọc được 3 tem trong 2 ảnh.")).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Số lượng dòng 1" })).toHaveValue("2");
  await dialog.getByRole("button", { name: "Thêm 2 món" }).click();
  await expect(page.locator(`#qty-${varA}`)).toHaveValue("2");
  await expect(page.getByRole("list", { name: "Mã cần xem lại" })).toContainText("Không thấy mã QR trong ảnh");
  // One picture with one label goes straight in, like a scan.
  await files.setInputFiles({ name: "mot.png", mimeType: "image/png", buffer: await pictureOf(page, [varB]) });
  await expect(page.locator(`#qty-${varB}`)).toHaveValue("2");
});

test("kiểm kê: quét là mở ô đếm, quét món kế tiếp thì số vừa gõ được lưu trước", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto(`/inventory/stocktakes/${stocktakeId}`);
  const box = page.getByRole("combobox", { name: goodsBox });
  const counted = page.getByLabel(/Số đếm thực tế/);
  await box.fill(labelOf(varA));
  await box.press("Enter");
  await expect(counted).toBeFocused();
  // The hand scanner types the next label into the box that holds the count.
  await page.keyboard.type("6");
  await page.keyboard.insertText(labelOf(varB));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("cell", { name: "+1" })).toBeVisible();
  await expect(counted).toHaveValue("");
  await expect(counted).toBeFocused();
  await expect(page.locator("form").getByText("CH-MT-0002", { exact: true })).toBeVisible();

  // Goods scanned before this one is counted wait; none is forgotten.
  await box.fill(labelOf(varC));
  await box.press("Enter");
  const waiting = page.getByRole("region", { name: "Chờ nhập số đếm" });
  await expect(waiting).toContainText("CH-MT-0002");
  await counted.fill("0");
  await page.getByRole("button", { name: "Lưu số đếm" }).click();
  await expect(waiting).toHaveCount(0);
  await expect(page.locator("form").getByText("CH-MT-0002", { exact: true })).toBeVisible();
  expect(writes(fx).map(call => [call.path.split("/").at(-1), call.body?.countedQty])).toEqual([[varA, 6], [varC, 0]]);
});

test("kiểm kê: mỗi lần quét cộng 1, mất mạng thì giữ số chưa lưu và lưu lại được", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto(`/inventory/stocktakes/${stocktakeId}`);
  await page.getByLabel("Mỗi lần quét cộng 1").check();
  const box = page.getByRole("combobox", { name: goodsBox });
  await box.focus();
  for (const id of [varA, varA, varB, varA, varC, varC]) { await page.keyboard.insertText(labelOf(id)); await page.keyboard.press("Enter"); }
  const saved = () => Object.fromEntries(fx.stocktakes[stocktakeId].lines.map(line => [line.variantId, line.countedQty]));
  await expect.poll(saved).toEqual({ [varA]: 3, [varB]: 1, [varC]: 1 });
  await expect(page.getByRole("status").filter({ hasText: "CH-MT-0003" })).toContainText("Hàng độc bản");

  // The count is refused before it reaches the session.
  await page.route("**/stocktakes/*/lines/*", route => route.abort(), { times: 1 });
  await box.press("Escape");
  await page.keyboard.insertText(labelOf(varA));
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "Chưa lưu được" })).toContainText("AM-TD-0001 +1");
  await expect(page.getByRole("button", { name: "Gửi duyệt" })).toBeDisabled();
  await page.getByRole("button", { name: "Lưu lại" }).click();
  await expect.poll(saved).toEqual({ [varA]: 4, [varB]: 1, [varC]: 1 });
  await expect(page.getByRole("button", { name: "Gửi duyệt" })).toBeEnabled();
});

test("kiểm kê: dán kèm số đếm, người khác vừa đếm cùng món thì dừng lại hỏi", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto(`/inventory/stocktakes/${stocktakeId}`);
  await pasteInto(page, "AM-TD-0001\t4\nCH-MT-0002\t2\nCH-MT-0003");
  const dialog = getModal(page, "Ghi số đếm nhiều món");
  // A count left out is asked for, never taken as nought.
  await expect(dialog.getByText("Nhập số đếm.", { exact: true })).toBeVisible();
  await dialog.getByRole("textbox", { name: "Số đếm dòng 3" }).fill("0");
  fx.mutateStocktakeRemote(stocktakeId, { rowVersion: "st-remote-9" }, { variantId: varB, countedQty: 7, systemQtyAtCount: 2, countedAt: "2026-11-24T09:00:00Z" });
  await dialog.getByRole("button", { name: "Lưu số đếm 3 món" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Đã lưu 1 món, dừng ở CH-MT-0002. Người khác vừa đếm món này");
  await expect(dialog.getByText("Đã đếm 7, sẽ thay bằng số này.")).toBeVisible();
  expect(fx.stocktakes[stocktakeId].lines.find(line => line.variantId === varB)?.countedQty).toBe(7);
  await dialog.getByRole("button", { name: "Lưu số đếm 2 món" }).click();
  await expect(dialog).toBeHidden();
  expect(Object.fromEntries(fx.stocktakes[stocktakeId].lines.map(line => [line.variantId, line.countedQty]))).toEqual({ [varA]: 4, [varB]: 2, [varC]: 0 });
});

test("điều chỉnh nhiều món: mỗi món một lý do, một yêu cầu với khóa riêng", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto("/inventory/adjustments");
  await pasteInto(page, "AM-TD-0001\nCH-MT-0002");
  await getModal(page, "Chọn nhiều món cần điều chỉnh").getByRole("button", { name: "Chọn 2 món" }).click();
  const waiting = page.getByRole("region", { name: /Chờ điều chỉnh/ });
  await expect(qrAdjustmentForm(page).getByText("AM-TD-0001", { exact: true })).toBeVisible();
  await page.getByLabel(/Lý do điều chỉnh/).fill("Lệch khi kiểm kệ một");
  await page.getByRole("button", { name: "Lưu điều chỉnh" }).click();
  await expect(waiting.getByRole("button", { name: "AM-TD-0001", exact: true })).toHaveCount(0);
  await expect(page.getByLabel(/Lý do điều chỉnh/)).toHaveValue("");
  await waiting.getByRole("button", { name: "CH-MT-0002", exact: true }).click();
  await expect(qrAdjustmentForm(page).getByText("CH-MT-0002", { exact: true })).toBeVisible();
  await page.getByLabel(/Lý do điều chỉnh/).fill("Vỡ khi dọn kệ hai");
  await page.getByRole("button", { name: "Lưu điều chỉnh" }).click();
  await expect(waiting).toHaveCount(0);
  const sent = writes(fx);
  expect(sent.map(call => [call.body?.variantId, call.body?.reason])).toEqual([[varA, "Lệch khi kiểm kệ một"], [varB, "Vỡ khi dọn kệ hai"]]);
  expect(new Set(sent.map(call => call.headers["idempotency-key"])).size).toBe(2);
});

test("thiếu quyền đọc danh mục vẫn quét tem để điều chỉnh được", async ({ page }) => {
  const fx = await setupFixture(page, { permissions: ["inventory.read", "inventory.write"] });
  await page.goto("/inventory/adjustments");
  const box = page.getByRole("combobox", { name: goodsBox });
  await box.fill(labelOf(varA));
  await box.press("Enter");
  await expect(qrAdjustmentForm(page).getByText("AM-TD-0001", { exact: true })).toBeVisible();
  await page.getByLabel(/Lý do điều chỉnh/).fill("Sứt vòi");
  await page.getByRole("button", { name: "Lưu điều chỉnh" }).click();
  await expect.poll(() => writes(fx).map(call => call.body?.variantId)).toEqual([varA]);
  expect(fx.calls.some(call => call.path.startsWith("products/"))).toBe(false);
});

test("tồn kho: quét và dán ra đúng các món, đi điều chỉnh rồi quay lại vẫn còn", async ({ page }) => {
  await setupFixture(page);
  await page.goto("/inventory");
  await page.getByRole("button", { name: "Quét hoặc dán mã để tìm" }).click();
  await pasteInto(page, "AM-TD-0001\nCH-MT-0003");
  await getModal(page, "Tìm nhiều món trong kho").getByRole("button", { name: "Xem 2 món" }).click();
  const found = page.getByRole("list", { name: "Các món đã tìm" });
  await expect(found.getByRole("listitem")).toHaveCount(2);
  await expect(found).not.toContainText("CH-MT-0002");
  await expect(page.getByRole("table", { name: "Danh sách tồn kho theo biến thể" })).toHaveCount(0);
  await found.getByRole("link", { name: "Điều chỉnh AM-TD-0001" }).click();
  await expect(qrAdjustmentForm(page).getByText("AM-TD-0001", { exact: true })).toBeVisible();
  await page.goBack();
  await expect(found.getByRole("listitem")).toHaveCount(2);
  await page.getByRole("button", { name: "Xem cả kho" }).click();
  await expect(page.getByRole("table", { name: "Danh sách tồn kho theo biến thể" })).toBeVisible();
});

test("người chỉ có quyền xem kho quét được nhưng không thấy số tồn hay việc không được làm", async ({ page }) => {
  await setupFixture(page, { permissions: readOnlyPerms, roles: ["viewer"] });
  await page.goto("/inventory");
  await page.getByRole("button", { name: "Quét hoặc dán mã để tìm" }).click();
  await page.getByRole("combobox", { name: goodsBox }).fill("AM-TD-0001");
  await page.keyboard.press("Enter");
  const found = page.getByRole("list", { name: "Các món đã tìm" });
  await expect(found.getByRole("listitem")).toContainText("Còn hàng");
  await expect(found.getByText("Khả dụng")).toHaveCount(0);
  await expect(found.getByRole("link")).toHaveCount(0);

  await page.getByRole("button", { name: "Quét mã", exact: true }).click();
  const dialog = getModal(page, "Quét mã");
  await dialog.getByRole("combobox", { name: goodsBox }).fill(labelOf(varA));
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("link")).toHaveText([/Xem tồn kho/, /Xem trang khách thấy/]);
  await expect(dialog.getByText(/Tồn 5|Khả dụng/)).toHaveCount(0);
});

test("nút Quét mã trên thanh đầu trang mở món theo quyền và không làm mất phiếu đang gõ", async ({ page }) => {
  await setupFixture(page, { permissions: [...ownerPerms, "catalog.write"] });
  await page.goto("/inventory/receipts/new");
  await page.getByLabel("Ghi chú").fill("Đang gõ dở");
  await page.getByRole("button", { name: "Quét mã", exact: true }).click();
  const dialog = getModal(page, "Quét mã");
  await dialog.getByRole("combobox", { name: goodsBox }).fill(labelOf(varA));
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("link")).toHaveText([/Điều chỉnh tồn/, /Xem tồn kho/, /Lịch sử kho/, /Nhập thêm/, /Sửa sản phẩm/, /Xem trang khách thấy/]);
  await expect(dialog.getByRole("link", { name: "Xem trang khách thấy" })).toHaveAttribute("href", new RegExp(`/q/${encodeVariantCode(varA)}$`));
  const axe = await new AxeBuilder({ page }).include('[data-ui-modal-layer="base"]').analyze();
  expect(axe.violations).toEqual([]);
  // Leaving would lose the receipt, so it asks; staying keeps everything.
  await dialog.getByRole("link", { name: "Điều chỉnh tồn" }).click();
  await getModal(page, "Rời trang và bỏ thay đổi chưa lưu?").getByRole("button", { name: "Ở lại" }).click();
  await dialog.getByRole("button", { name: "Đóng hộp thoại" }).click();
  await expect(page.getByLabel("Ghi chú")).toHaveValue("Đang gõ dở");
});

test("người không có quyền kho không thấy nút Quét mã", async ({ page }) => {
  await setupFixture(page, { permissions: ["catalog.read"], roles: ["content"] });
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Trợ giúp và phím tắt" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Quét mã", exact: true })).toHaveCount(0);
});

test("các màn có khối quét vừa màn hình 390 và 1366, vùng bấm đủ lớn", async ({ page }) => {
  test.slow();
  await setupFixture(page);
  const shots = process.env.QR_SHOTS;
  for (const width of [390, 1366]) {
    await page.setViewportSize({ width, height: 844 });
    const check = async (name: string) => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} ${width}`).toBe(true);
      if (width < 768) expect(await page.locator("[data-goods-entry] button:visible, [data-goods-entry] input:visible").evaluateAll(all => all.filter(el => el.getBoundingClientRect().height < 44).map(el => el.textContent))).toEqual([]);
      expect((await new AxeBuilder({ page }).include("#main-content").analyze()).violations).toEqual([]);
      if (shots) await page.screenshot({ path: `${shots}/qr-kho-${name}-${width}.png` });
    };
    const box = page.getByRole("combobox", { name: goodsBox });
    await page.goto(`/inventory/receipts/${receiptDraftId}`);
    await box.fill("ch");
    await expect(page.getByRole("option").first()).toBeVisible();
    await box.scrollIntoViewIfNeeded();
    await check("phieu-nhap-goi-y");
    await box.fill("");
    await pasteInto(page, "AM-TD-0001\t2\t900.000\nchén\t1\nMã lạ\t4\t1000");
    await expect(page.getByText("Cần chọn 1", { exact: true })).toBeVisible();
    if (shots) await page.screenshot({ path: `${shots}/qr-kho-dan-danh-sach-${width}.png` });
    expect(await page.locator('[data-ui-modal-layer="base"]').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);

    await page.goto(`/inventory/stocktakes/${stocktakeId}`);
    for (const id of [varB, varA]) { await box.fill(labelOf(id)); await box.press("Enter"); await expect(page.locator("form").getByText(id === varA ? "AM-TD-0001" : "CH-MT-0002", { exact: true })).toBeVisible(); }
    // The code of the goods being counted is not squeezed out by the buttons beside it.
    expect(await page.locator("form").getByText("AM-TD-0001", { exact: true }).evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await check("kiem-ke");
    await page.goto("/inventory/adjustments");
    await box.fill(labelOf(varA));
    await box.press("Enter");
    await expect(qrAdjustmentForm(page).getByText("AM-TD-0001", { exact: true })).toBeVisible();
    await box.fill("KHONG-CO");
    await box.press("Enter");
    await expect(page.getByRole("list", { name: "Mã cần xem lại" })).toBeVisible();
    await check("dieu-chinh");
    await page.goto("/inventory");
    await page.getByRole("button", { name: "Quét hoặc dán mã để tìm" }).click();
    for (const id of [varB, varA]) { await box.fill(labelOf(id)); await box.press("Enter"); }
    await expect(page.getByRole("list", { name: "Các món đã tìm" }).getByRole("listitem")).toHaveCount(2);
    await check("ton-kho");
    await page.getByRole("button", { name: "Quét mã", exact: true }).click();
    const dialog = getModal(page, "Quét mã");
    await dialog.getByRole("combobox", { name: goodsBox }).fill("AM-TD-0001");
    await page.keyboard.press("Enter");
    await expect(dialog.getByRole("link").first()).toBeVisible();
    if (shots) await page.screenshot({ path: `${shots}/qr-kho-thanh-tren-${width}.png` });
  }
});

const scanInto = async (page: Page, text: string) => { await page.keyboard.insertText(text); await page.keyboard.press("Enter"); };
const oldLabelOf = (page: Page, productId: string, variantId: string) => new URL(inventoryQrHref({ productId, variantId }), page.url()).href;

/** The shop's own label, drawn by the code that prints it. */
async function printedLabel(page: Page, variantId: string, size: LabelSize) {
  const svg = labelSvg(QRCode.create(labelOf(variantId), { errorCorrectionLevel: "M" }).modules, size,
    { url: labelOf(variantId), name: "Ấm tử sa Thạch Biều", variant: "180ml", sku: "AM-TD-0001", price: "1.250.000 ₫" }, null, (text, fontSize) => text.length * fontSize * 0.55);
  const url = await page.evaluate(async ({ source, width, height }) => {
    const image = new Image();
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.drawImage(image, 0, 0, width, height);
    return canvas.toDataURL("image/png");
  }, { source: svg, width: LABEL_SIZES[size].width * 16, height: LABEL_SIZES[size].height * 16 });
  return { name: `tem-${size}.png`, mimeType: "image/png", buffer: Buffer.from(url.split(",")[1], "base64") };
}

test("cộng 1: máy chủ đã ghi rồi mới rớt mạng thì không đếm hai lần, quét thêm lúc mất mạng vẫn đủ", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto(`/inventory/stocktakes/${stocktakeId}`);
  await page.getByLabel("Mỗi lần quét cộng 1").check();
  const box = page.getByRole("combobox", { name: goodsBox });
  await box.focus();
  const counted = () => fx.stocktakes[stocktakeId].lines.map(line => [line.variantId, line.countedQty]);
  fx.network.lostAnswers = 1;
  await scanInto(page, labelOf(varA));
  await expect(page.getByRole("alert").filter({ hasText: "Chưa lưu được" })).toContainText("AM-TD-0001 +1");
  expect(counted()).toEqual([[varA, 1]]);
  await expect(page.getByRole("button", { name: "Gửi duyệt" })).toBeDisabled();

  // Still offline: the piece scanned now hangs in the box until the network is back.
  await scanInto(page, labelOf(varA));
  await expect(page.getByRole("button", { name: "Thử lại" })).toBeVisible();
  fx.network.offline = false;
  await page.getByRole("button", { name: "Lưu lại" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Chưa lưu được" })).toHaveCount(0);
  await expect(page.getByText("Phiên kiểm kê đã thay đổi ở phiên làm việc khác")).toHaveCount(0);
  expect(counted()).toEqual([[varA, 1]]);
  await expect(page.getByRole("button", { name: "Gửi duyệt" })).toBeDisabled();
  await page.getByRole("button", { name: "Thử lại" }).click();
  await expect.poll(counted).toEqual([[varA, 2]]);
  await expect(page.getByRole("button", { name: "Gửi duyệt" })).toBeEnabled();
  expect(writes(fx).map(call => call.body?.countedQty)).toEqual([1, 2]);
  // Another device of the same account cannot be told apart, so what was assumed is said.
  await expect(page.getByRole("status").filter({ hasText: "máy chủ đã ghi AM-TD-0001 là 1" })).toContainText("dùng chung tài khoản");
});

test("cộng 1: đồng nghiệp đếm món B lúc mất mạng thì lưu món A xong vẫn dừng lại hỏi món B", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto(`/inventory/stocktakes/${stocktakeId}`);
  await page.getByLabel("Mỗi lần quét cộng 1").check();
  await page.getByRole("combobox", { name: goodsBox }).focus();
  const count = (id: string) => fx.stocktakes[stocktakeId].lines.find(line => line.variantId === id)?.countedQty;
  // Looking codes up still works while the counts cannot be saved.
  await page.route("**/stocktakes/*/lines/*", route => route.abort());
  await scanInto(page, labelOf(varA));
  const unsaved = page.getByRole("alert").filter({ hasText: "Chưa lưu được" });
  await expect(unsaved).toBeVisible();
  await scanInto(page, labelOf(varB));
  await expect(unsaved).toContainText("CH-MT-0002 +1");
  fx.mutateStocktakeRemote(stocktakeId, { rowVersion: "st-remote-7" }, { variantId: varB, countedQty: 7, systemQtyAtCount: 2, countedAt: "2026-11-24T09:00:00Z", countedBy: uid(977) });
  await page.unroute("**/stocktakes/*/lines/*");
  const retry = unsaved.getByRole("button", { name: "Lưu lại" });
  if (await retry.isVisible()) await retry.click();
  await expect(page.getByText("Phiên kiểm kê đã thay đổi ở phiên làm việc khác")).toBeVisible();
  expect([count(varA), count(varB)]).toEqual([1, 7]);
  await expect(unsaved).toContainText("CH-MT-0002 +1");
  await page.getByRole("button", { name: "Bỏ thay đổi và tải phiên bản mới" }).click();
  await expect(retry).toBeVisible();
  expect(count(varB)).toBe(7);
  await retry.click();
  await expect.poll(() => count(varB)).toBe(8);
});

test("cộng 1: tải bản mới xong thì phần treo chờ bấm Lưu lại hoặc Bỏ, quét món khác không tự gửi nó", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto(`/inventory/stocktakes/${stocktakeId}`);
  await page.getByLabel("Mỗi lần quét cộng 1").check();
  const box = page.getByRole("combobox", { name: goodsBox });
  await box.focus();
  const count = (id: string) => fx.stocktakes[stocktakeId].lines.find(line => line.variantId === id)?.countedQty;
  const colleague = { variantId: varB, countedQty: 9, systemQtyAtCount: 2, countedAt: "2026-11-24T09:00:00Z", countedBy: uid(977) };
  fx.mutateStocktakeRemote(stocktakeId, { rowVersion: "st-remote-8" }, colleague);
  await scanInto(page, labelOf(varB));
  await page.getByRole("button", { name: "Bỏ thay đổi và tải phiên bản mới" }).click();
  const unsaved = page.getByRole("alert").filter({ hasText: "Chưa lưu được" });
  await expect(unsaved.getByRole("button", { name: "Lưu lại" })).toBeVisible();

  await box.focus();
  await scanInto(page, labelOf(varA));
  await expect.poll(() => count(varA)).toBe(1);
  await scanInto(page, labelOf(varB));
  await expect(unsaved).toContainText("CH-MT-0002 +2");
  await expect(unsaved).not.toContainText("AM-TD-0001");
  // Long enough for a save nobody asked for.
  await page.waitForTimeout(1_000);
  expect(count(varB)).toBe(9);
  await expect(page.getByRole("button", { name: "Gửi duyệt" })).toBeDisabled();
  await unsaved.getByRole("button", { name: "Bỏ", exact: true }).click();
  await expect(page.getByRole("button", { name: "Gửi duyệt" })).toBeEnabled();
  expect(count(varB)).toBe(9);
  // Answered: a new scan is an ordinary one again.
  await box.focus();
  await scanInto(page, labelOf(varB));
  await expect.poll(() => count(varB)).toBe(10);
});

test("xung đột ở ô gõ số khi còn món cộng 1 đang treo: tải bản mới xong không tự gửi món treo", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto(`/inventory/stocktakes/${stocktakeId}`);
  await page.getByLabel("Mỗi lần quét cộng 1").check();
  const box = page.getByRole("combobox", { name: goodsBox });
  await box.focus();
  await page.route("**/stocktakes/*/lines/*", route => route.abort());
  await scanInto(page, labelOf(varB));
  const unsaved = page.getByRole("alert").filter({ hasText: "Chưa lưu được" });
  await expect(unsaved).toBeVisible();
  await page.unroute("**/stocktakes/*/lines/*");

  await page.getByLabel("Mỗi lần quét cộng 1").uncheck();
  await page.getByRole("button", { name: "Chọn biến thể" }).click();
  await getModal(page, "Chọn biến thể kiểm kê").getByRole("listitem").filter({ hasText: "AM-TD-0001" }).getByRole("button", { name: "Chọn", exact: true }).click();
  for (const [variantId, countedQty] of [[varA, 4], [varB, 9]] as const) {
    fx.mutateStocktakeRemote(stocktakeId, { rowVersion: "st-remote-9" }, { variantId, countedQty, systemQtyAtCount: 2, countedAt: "2026-11-24T09:00:00Z", countedBy: uid(977) });
  }
  await page.getByLabel(/Số đếm thực tế/).fill("3");
  await page.getByRole("button", { name: "Lưu số đếm" }).click();
  await page.getByRole("button", { name: "Bỏ thay đổi và tải phiên bản mới" }).click();
  await expect(unsaved.getByRole("button", { name: "Lưu lại" })).toBeVisible();
  await page.waitForTimeout(1_000);
  expect(fx.stocktakes[stocktakeId].lines.map(line => line.countedQty)).toEqual([4, 9]);
  await unsaved.getByRole("button", { name: "Lưu lại" }).click();
  await expect.poll(() => fx.stocktakes[stocktakeId].lines.find(line => line.variantId === varB)?.countedQty).toBe(10);
});

test("cộng 1: bỏ phần chưa lưu rồi quét tiếp thì lần quét mới vẫn được cộng", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto(`/inventory/stocktakes/${stocktakeId}`);
  await page.getByLabel("Mỗi lần quét cộng 1").check();
  await page.getByRole("combobox", { name: goodsBox }).focus();
  fx.network.lostAnswers = 1;
  await scanInto(page, labelOf(varA));
  const unsaved = page.getByRole("alert").filter({ hasText: "Chưa lưu được" });
  await expect(unsaved).toBeVisible();
  fx.network.offline = false;
  await unsaved.getByRole("button", { name: "Bỏ", exact: true }).click();
  await page.getByRole("combobox", { name: goodsBox }).focus();
  // The first piece had reached the server, so this one makes two.
  await scanInto(page, labelOf(varA));
  await expect.poll(() => fx.stocktakes[stocktakeId].lines.map(line => line.countedQty)).toEqual([2]);
  await expect(page.getByText("+1 → 2", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Gửi duyệt" })).toBeEnabled();
});

test("cộng 1: người khác đếm cùng món thì tải bản mới vẫn giữ phần chưa lưu và món đang chờ", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto(`/inventory/stocktakes/${stocktakeId}`);
  const box = page.getByRole("combobox", { name: goodsBox });
  await box.focus();
  for (const id of [varB, varC]) { await scanInto(page, labelOf(id)); await expect(page.getByLabel(/Số đếm thực tế/)).toBeFocused(); await box.focus(); }
  await page.getByLabel("Mỗi lần quét cộng 1").check();
  fx.mutateStocktakeRemote(stocktakeId, { rowVersion: "st-remote-5" }, { variantId: varA, countedQty: 4, systemQtyAtCount: 5, countedAt: "2026-11-24T09:00:00Z", countedBy: uid(977) });
  await box.focus();
  await scanInto(page, labelOf(varA));
  await expect(page.getByRole("alert").filter({ hasText: "Chưa lưu được" })).toContainText("phần chưa lưu này vẫn được giữ");
  await page.getByRole("button", { name: "Bỏ thay đổi và tải phiên bản mới" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Chưa lưu được" })).toContainText("AM-TD-0001 +1");
  await expect(page.getByRole("region", { name: "Chờ nhập số đếm" })).toContainText("CH-MT-0002");
  await expect(page.locator("form").getByText("CH-MT-0003", { exact: true })).toBeVisible();
  // Nothing is added to the other person's count until the staff member says so.
  expect(fx.stocktakes[stocktakeId].lines.map(line => line.countedQty)).toEqual([4]);
  await page.getByRole("button", { name: "Lưu lại" }).click();
  await expect.poll(() => fx.stocktakes[stocktakeId].lines.map(line => line.countedQty)).toEqual([5]);
  // Two goods still have no count.
  await expect(page.getByText("Chưa gửi duyệt được: còn 2 món chưa lưu số đếm.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Gửi duyệt" })).toBeDisabled();
  await page.getByRole("button", { name: "Bỏ món này" }).click();
  await page.getByRole("button", { name: "Bỏ món này" }).click();
  await expect(page.getByRole("button", { name: "Gửi duyệt" })).toBeEnabled();
});

test("quét hơn 20 mã lúc mất mạng không mất mã nào, chưa gửi duyệt và rời trang được", async ({ page }) => {
  const goods = manyGoods().slice(0, 30);
  const fx = await setupFixture(page, { stockRows: goods });
  await page.goto(`/inventory/stocktakes/${stocktakeId}`);
  await page.getByLabel("Mỗi lần quét cộng 1").check();
  const box = page.getByRole("combobox", { name: goodsBox });
  await box.focus();
  await scanInto(page, goods[0].sku);
  await expect(page.getByRole("button", { name: "Gửi duyệt" })).toBeEnabled();
  fx.network.offline = true;
  for (const row of goods.slice(1)) await scanInto(page, row.sku);
  const issues = page.getByRole("list", { name: "Mã cần xem lại" });
  await expect(issues).toContainText("29 mã vừa quét");
  // Codes nobody knows push nothing out.
  for (let i = 0; i < 22; i++) await scanInto(page, `https://example.invalid/${i}`);
  await expect(issues).toContainText("29 mã vừa quét");
  await expect(page.getByRole("button", { name: "Gửi duyệt" })).toBeDisabled();
  await expect(page.getByText("Chưa gửi duyệt được: còn 29 mã vừa quét chưa vào phiên.")).toBeVisible();
  await page.getByRole("link", { name: "Danh sách kiểm kê" }).click();
  await getModal(page, "Rời trang và bỏ thay đổi chưa lưu?").getByRole("button", { name: "Ở lại" }).click();
  fx.network.offline = false;
  await page.getByRole("button", { name: "Thử lại" }).click();
  await expect.poll(() => fx.stocktakes[stocktakeId].lines.length, { timeout: 30_000 }).toBe(30);
  expect(fx.stocktakes[stocktakeId].lines.every(line => line.countedQty === 1)).toBe(true);
  await expect(page.getByRole("button", { name: "Gửi duyệt" })).toBeEnabled();
});

test("Đếm lại một món không bỏ số đang gõ của món khác, số chưa lưu thì chưa gửi duyệt được", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto(`/inventory/stocktakes/${stocktakeId}`);
  const box = page.getByRole("combobox", { name: goodsBox });
  const counted = page.getByLabel(/Số đếm thực tế/);
  await box.fill(labelOf(varA));
  await box.press("Enter");
  await expect(counted).toBeFocused();
  await counted.fill("6");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Gửi duyệt" })).toBeEnabled();
  await box.fill(labelOf(varB));
  await box.press("Enter");
  await expect(counted).toBeFocused();
  await counted.fill("3");
  await expect(page.getByRole("button", { name: "Gửi duyệt" })).toBeDisabled();
  await page.getByRole("button", { name: "Đếm lại" }).first().click();
  await expect(page.locator("form").getByText("AM-TD-0001", { exact: true })).toBeVisible();
  await expect(counted).toHaveValue("6");
  expect(writes(fx).map(call => [call.path.split("/").at(-1), call.body?.countedQty])).toEqual([[varA, 6], [varB, 3]]);
});

test("Enter chỉ nhận món khớp chắc, món gần giống phải tự chọn", async ({ page }) => {
  await setupFixture(page);
  await page.goto("/inventory/receipts/new");
  const box = page.getByRole("combobox", { name: goodsBox });
  await box.fill("thạch");
  await expect(page.getByRole("option")).toHaveCount(1);
  await box.press("Enter");
  const issues = page.getByRole("list", { name: "Mã cần xem lại" });
  await expect(issues).toContainText("Chọn đúng món:");
  await expect(page.locator(`#qty-${varA}`)).toHaveCount(0);
  await issues.getByRole("button", { name: /AM-TD-0001/ }).click();
  await expect(page.locator(`#qty-${varA}`)).toHaveValue("1");
  await box.fill("thạch");
  await expect(page.getByRole("option")).toHaveCount(1);
  await box.press("ArrowDown");
  await box.press("Enter");
  await expect(page.locator(`#qty-${varA}`)).toHaveValue("2");

  // "1.000" is a thousand; a number nobody can read is left alone and said so.
  await page.locator(`#qty-${varA}`).fill("1.000");
  await box.focus();
  await scanInto(page, labelOf(varA));
  await expect(page.locator(`#qty-${varA}`)).toHaveValue("1001");
  await page.locator(`#qty-${varA}`).fill("2,5");
  await box.focus();
  await scanInto(page, labelOf(varA));
  await expect(page.getByRole("status").filter({ hasText: "Chưa cộng thêm" })).toContainText("2,5");
  await expect(page.locator(`#qty-${varA}`)).toHaveValue("2,5");
});

test("dán giá tệ vào phiếu đồng, dòng Excel xuất từ shop, mã đúng kèm tên lạ: đều phải xem lại", async ({ page }) => {
  await setupFixture(page);
  await page.goto("/inventory/receipts/new");
  await pasteInto(page, `CH-MT-0002\t3\t¥128,5\n1\tAM-TD-0001\tẤm tử sa Thạch Biều\t180ml\tẤm trà\tTrà cụ\tĐang bán\t1250000\t5\t4\nCH-MT-0003\tẤm tử sa\t1`);
  const dialog = getModal(page, "Thêm nhiều món vào phiếu nhập");
  await expect(dialog.getByText(/Giá này ghi bằng tệ, phiếu đang tính bằng đồng/)).toBeVisible();
  await expect(dialog.getByRole("textbox", { name: "Số lượng dòng 2" })).toHaveValue("");
  await expect(dialog.getByRole("textbox", { name: "Đơn giá vốn (VND) dòng 2" })).toHaveValue("");
  await expect(dialog.getByText("Nhập số lượng.", { exact: true })).toBeVisible();
  await expect(dialog.getByText(/Mã khớp nhưng tên trong dòng khác tên món này.*CH-MT-0003 · Ấm tử sa/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Thêm 1 món" })).toBeEnabled();
  await dialog.getByRole("textbox", { name: "Đơn giá vốn (VND) dòng 1" }).fill("450000");
  await dialog.getByRole("textbox", { name: "Số lượng dòng 2" }).fill("2");
  await dialog.getByRole("button", { name: "Thêm 3 món" }).click();
  await expect(page.locator(`#cost-${varB}`)).toHaveValue("450000");
  await expect(page.locator(`#qty-${varA}`)).toHaveValue("2");
});

test("ảnh tem do shop in ra đọc được ở điều chỉnh, tồn kho, kiểm kê và nút Quét mã, cả ba cỡ tem", async ({ page }) => {
  await setupFixture(page);
  await page.goto("/inventory/adjustments");
  const files = page.getByLabel("Ảnh mã QR", { exact: true });
  await files.setInputFiles(await printedLabel(page, varA, "small"));
  await expect(qrAdjustmentForm(page).getByText("AM-TD-0001", { exact: true })).toBeVisible();

  await page.goto("/inventory");
  await page.getByRole("button", { name: "Quét hoặc dán mã để tìm" }).click();
  await files.setInputFiles([await printedLabel(page, varA, "medium"), await printedLabel(page, varB, "large")]);
  await getModal(page, "Tìm nhiều món trong kho").getByRole("button", { name: "Xem 2 món" }).click();
  await expect(page.getByRole("list", { name: "Các món đã tìm" }).getByRole("listitem")).toHaveCount(2);

  await page.getByRole("button", { name: "Quét mã", exact: true }).click();
  const dialog = getModal(page, "Quét mã");
  await dialog.getByLabel("Ảnh mã QR", { exact: true }).setInputFiles(await printedLabel(page, varB, "small"));
  await expect(dialog.getByRole("region", { name: "Sản phẩm vừa quét" })).toContainText("CH-MT-0002");
  // One goods at a time here: several labels in one picture ask which.
  await dialog.getByLabel("Ảnh mã QR", { exact: true }).setInputFiles({ name: "hai.png", mimeType: "image/png", buffer: await pictureOf(page, [varA, varC]) });
  await dialog.getByRole("button", { name: /CH-MT-0003/ }).click();
  await expect(dialog.getByRole("region", { name: "Sản phẩm vừa quét" })).toContainText("CH-MT-0003");
  await dialog.getByRole("button", { name: "Đóng hộp thoại" }).click();

  await page.goto(`/inventory/stocktakes/${stocktakeId}`);
  await files.setInputFiles(await printedLabel(page, varA, "large"));
  await expect(page.locator("form").getByText("AM-TD-0001", { exact: true })).toBeVisible();
  await page.getByLabel("Mỗi lần quét cộng 1").check();
  await files.setInputFiles({ name: "ke.png", mimeType: "image/png", buffer: await pictureOf(page, [varA, varB, varA]) });
  const list = getModal(page, "Ghi số đếm nhiều món");
  await expect(list.getByRole("textbox", { name: "Số đếm dòng 1" })).toHaveValue("2");
  await list.getByRole("button", { name: "Lưu số đếm 2 món" }).click();
  await expect(page.getByText("Các dòng đã đếm (2)")).toBeVisible();
});

test("máy quét cầm tay gõ dồn ở tồn kho, điều chỉnh và nút Quét mã: tem cũ, tem trùng, mã lạ", async ({ page }) => {
  await setupFixture(page);
  await page.goto("/inventory");
  await page.getByRole("button", { name: "Quét hoặc dán mã để tìm" }).click();
  await expect(page.getByRole("combobox", { name: goodsBox })).toBeFocused();
  for (const text of [labelOf(varA), oldLabelOf(page, prodB, varB), labelOf(varA), "ch-mt-0003", "MA-LA-9", labelOf(uid(999)), "https://example.invalid/q/abc"]) await scanInto(page, text);
  const found = page.getByRole("list", { name: "Các món đã tìm" });
  await expect(found.getByRole("listitem")).toHaveCount(3);
  const issues = page.getByRole("list", { name: "Mã cần xem lại" });
  await expect(issues).toContainText("MA-LA-9");
  await expect(issues).toContainText("Không tìm thấy sản phẩm của tem này.");
  await expect(issues).toContainText("Mã không hợp lệ");

  await page.goto("/inventory/adjustments");
  const box = page.getByRole("combobox", { name: goodsBox });
  await box.focus();
  await scanInto(page, oldLabelOf(page, prodA, varA));
  await scanInto(page, labelOf(varA));
  await expect(qrAdjustmentForm(page).getByText("AM-TD-0001", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: /Chờ điều chỉnh/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Quét mã", exact: true }).click();
  const dialog = getModal(page, "Quét mã");
  await expect(dialog.getByRole("combobox", { name: goodsBox })).toBeFocused();
  await scanInto(page, "MA-LA-9");
  await scanInto(page, oldLabelOf(page, prodB, varB));
  await expect(dialog.getByRole("region", { name: "Sản phẩm vừa quét" })).toContainText("CH-MT-0002");
  await expect(dialog.getByRole("list", { name: "Mã cần xem lại" })).toContainText("MA-LA-9");
});

test("camera ở kiểm kê cộng 1 hiện rõ số vừa cộng; camera của nút Quét mã đọc một tem rồi tắt", async ({ page }) => {
  const fx = await setupFixture(page);
  await mockQrCamera(page, await labelPicture(varA));
  await page.goto(`/inventory/stocktakes/${stocktakeId}`);
  await page.getByLabel("Mỗi lần quét cộng 1").check();
  await page.getByRole("button", { name: "Quét bằng camera" }).click();
  await expect(page.getByText("+1 → 1", { exact: true }).first()).toBeVisible();
  await holdUp(page, await labelPicture(varB));
  await expect.poll(() => fx.stocktakes[stocktakeId].lines.length).toBe(2);
  await holdUp(page, null);
  await page.waitForTimeout(1_800);
  await holdUp(page, await labelPicture(varA));
  await expect(page.getByText("+1 → 2", { exact: true }).first()).toBeVisible();
  await expect.poll(() => fx.stocktakes[stocktakeId].lines.find(line => line.variantId === varA)?.countedQty).toBe(2);
  await page.getByRole("button", { name: "Tắt camera" }).click();

  await page.getByRole("button", { name: "Quét mã", exact: true }).click();
  const dialog = getModal(page, "Quét mã");
  await dialog.getByRole("button", { name: "Quét bằng camera" }).click();
  await expect(dialog.getByRole("region", { name: "Sản phẩm vừa quét" })).toContainText("AM-TD-0001");
  await expect(page.locator("video")).toHaveCount(0);
});

test("chép mã và tên ở danh sách sản phẩm rồi dán vào phiếu nhập và kiểm kê thì khớp hết", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const fx = await setupFixture(page);
  const rows = baseStockRows();
  const products = [prodA, prodB].map(id => {
    const variants = rows.filter(row => row.productId === id);
    return { id, name: variants[0].productName, slug: id, skuBase: variants[0].sku, status: "active", productTypeId: typeTeapot, categoryIds: [], rowVersion: "p1", updatedAt: stamp,
      variants: variants.map(row => ({ id: row.variantId, sku: row.sku, name: row.variantName, status: "active", priceVnd: 100_000, position: 0, rowVersion: "v1" })) };
  });
  await page.route(/\/api\/v1\/admin\/products(\?|$)/, route => route.fulfill({ json: { items: products, page: 1, pageSize: 10, totalItems: 2 } }));
  await page.goto("/catalog/products");
  await page.getByRole("checkbox", { name: "Chọn tất cả dòng trên trang này" }).check();
  await page.getByRole("region", { name: "Sản phẩm đã chọn" }).getByRole("button", { name: "Sao chép" }).click();
  await page.getByRole("menuitem", { name: /Sao chép mã \+ tên/ }).click();
  await expect(page.getByText("Đã sao chép 3 mã và tên")).toBeVisible();
  const copied = (await page.evaluate(() => navigator.clipboard.readText())).replaceAll("\r\n", "\n");
  expect(copied.split("\n")).toHaveLength(3);
  expect(copied).toContain("AM-TD-0001\tẤm tử sa Thạch Biều - 180ml");

  await page.goto("/inventory/receipts/new");
  const box = page.getByRole("combobox", { name: goodsBox });
  await box.focus();
  await page.keyboard.press("ControlOrMeta+v");
  const receipt = getModal(page, "Thêm nhiều món vào phiếu nhập");
  await expect(receipt.getByText("Khớp 3", { exact: true })).toBeVisible();
  await expect(receipt.getByText(/Cần chọn|Không thấy/)).toHaveCount(0);
  await receipt.getByRole("button", { name: "Thêm 3 món" }).click();
  for (const id of [varA, varB, varC]) await expect(page.locator(`#qty-${id}`)).toHaveValue("1");

  await page.goto(`/inventory/stocktakes/${stocktakeId}`);
  await page.getByRole("button", { name: "Dán danh sách" }).click();
  const count = getModal(page, "Ghi số đếm nhiều món");
  await count.getByLabel("Danh sách mã hoặc tên").focus();
  await page.keyboard.press("ControlOrMeta+v");
  await count.getByRole("button", { name: "Xem trước" }).click();
  for (const [index, quantity] of ["4", "2", "0"].entries()) await count.getByRole("textbox", { name: `Số đếm dòng ${index + 1}` }).fill(quantity);
  await count.getByRole("button", { name: "Lưu số đếm 3 món" }).click();
  await expect.poll(() => fx.stocktakes[stocktakeId].lines.length).toBe(3);
});

test("phiếu nhập: còn mã quét lúc mất mạng thì chưa lưu, chưa chốt được và rời trang phải hỏi", async ({ page }) => {
  const fx = await setupFixture(page);
  const box = page.getByRole("combobox", { name: goodsBox });
  await page.goto("/inventory/receipts/new");
  await box.focus();
  await scanInto(page, labelOf(varA));
  await page.locator(`#cost-${varA}`).fill("900000");
  const create = page.getByRole("button", { name: "Tạo phiếu nhập nháp" });
  await expect(create).toBeEnabled();
  fx.network.offline = true;
  await box.focus();
  for (const id of [varA, varB, varB]) await scanInto(page, labelOf(id));
  await expect(page.getByRole("list", { name: "Mã cần xem lại" })).toContainText("3 mã vừa quét");
  fx.network.offline = false;
  await expect(create).toBeDisabled();
  await expect(page.getByText("Chưa lưu được. Còn 3 mã vừa quét chưa vào phiếu.")).toBeVisible();
  await page.getByRole("link", { name: "Danh sách phiếu nhập" }).click();
  const leave = getModal(page, "Rời trang và bỏ thay đổi chưa lưu?");
  await expect(leave).toContainText("Còn 3 mã vừa quét chưa vào phiếu.");
  await leave.getByRole("button", { name: "Ở lại" }).click();
  await page.getByRole("button", { name: "Thử lại" }).click();
  await expect(page.locator(`#qty-${varA}`)).toHaveValue("2");
  await expect(page.locator(`#qty-${varB}`)).toHaveValue("2");
  await page.locator(`#cost-${varB}`).fill("50000");
  await create.click();
  await expect(page).toHaveURL(/\/inventory\/receipts\/[0-9a-f-]+$/);
  expect(writes(fx).map(call => (call.body?.lines as { variantId: string; quantity: number }[]).map(line => [line.variantId, line.quantity]))).toEqual([[[varA, 2], [varB, 2]]]);

  // A saved draft with nothing else changed: the codes alone hold back posting and leaving.
  await page.goto(`/inventory/receipts/${receiptDraftId}`);
  const post = page.getByRole("button", { name: "Chốt phiếu nhập" });
  await expect(post).toBeEnabled();
  fx.network.offline = true;
  await box.focus();
  await scanInto(page, labelOf(varB));
  await expect(page.getByText("Chưa lưu hoặc chốt được. Còn 1 mã vừa quét chưa vào phiếu.")).toBeVisible();
  await expect(post).toBeDisabled();
  await expect(page.getByRole("button", { name: "Lưu bản nháp" })).toBeDisabled();
  await page.getByRole("link", { name: "Danh sách phiếu nhập" }).click();
  await leave.getByRole("button", { name: "Ở lại" }).click();
  fx.network.offline = false;
  await page.getByRole("button", { name: /^Bỏ qua/ }).click();
  await expect(post).toBeEnabled();
});

test("điều chỉnh: còn mã quét lúc mất mạng thì chưa lưu được và rời trang phải hỏi", async ({ page }) => {
  const fx = await setupFixture(page);
  await page.goto("/inventory/adjustments");
  const box = page.getByRole("combobox", { name: goodsBox });
  await box.focus();
  fx.network.offline = true;
  for (const id of [varA, varB]) await scanInto(page, labelOf(id));
  await expect(page.getByRole("list", { name: "Mã cần xem lại" })).toContainText("2 mã vừa quét");
  fx.network.offline = false;
  const save = page.getByRole("button", { name: "Lưu điều chỉnh" });
  await expect(save).toBeDisabled();
  await expect(page.getByText("Chưa lưu được. Còn 2 mã vừa quét chưa thành món cần điều chỉnh.")).toBeVisible();
  // Nothing else has been filled in, so only the codes would be lost.
  await page.locator('a[href="/inventory"]:visible').first().click();
  const leave = getModal(page, "Rời trang và bỏ thay đổi chưa lưu?");
  await expect(leave).toContainText("Còn 2 mã vừa quét");
  await leave.getByRole("button", { name: "Ở lại" }).click();
  await page.getByRole("button", { name: "Thử lại" }).click();
  await expect(page.getByRole("region", { name: /Chờ điều chỉnh/ })).toContainText("CH-MT-0002");
  await expect(save).toBeEnabled();
});

test("camera chờ lúc lưu phiếu: tem nằm yên không được cộng thêm, tem mới đưa vào thì được nhận", async ({ page }) => {
  await setupFixture(page);
  await mockQrCamera(page, await labelPicture(varA));
  // Slower than the time after which a label counts again.
  await page.route(`**/receipts/${receiptDraftId}`, async route => {
    if (route.request().method() === "PATCH") await new Promise(resolve => setTimeout(resolve, 2_500));
    await route.fallback();
  });
  await page.goto(`/inventory/receipts/${receiptDraftId}`);
  await page.getByRole("button", { name: "Quét bằng camera" }).click();
  await expect(page.locator(`#qty-${varA}`)).toHaveValue("4");
  const save = page.getByRole("button", { name: "Lưu bản nháp" });
  const saving = page.getByRole("button", { name: "Đang lưu…" });
  await save.click();
  await expect(saving).toBeVisible();
  await expect(save).toBeEnabled();
  await page.waitForTimeout(1_000);
  await expect(page.locator(`#qty-${varA}`)).toHaveValue("4");

  await save.click();
  await expect(saving).toBeVisible();
  await holdUp(page, await labelPicture(varB));
  await expect(page.locator(`#qty-${varB}`)).toHaveValue("1");
  await page.waitForTimeout(1_000);
  await expect(page.locator(`#qty-${varB}`)).toHaveValue("1");
  await expect(page.locator(`#qty-${varA}`)).toHaveValue("4");
});

test("camera chờ khi đang hỏi chốt phiếu hoặc đang mở bảng dán danh sách", async ({ page }) => {
  await setupFixture(page);
  await mockQrCamera(page);
  await page.goto(`/inventory/receipts/${receiptDraftId}`);
  await page.getByRole("button", { name: "Quét bằng camera" }).click();
  await expect.poll(() => page.locator("video").evaluate(video => (video as HTMLVideoElement).videoWidth)).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Chốt phiếu nhập" }).click();
  const ask = page.getByRole("dialog");
  await expect(ask).toBeVisible();
  await holdUp(page, await labelPicture(varB));
  await page.waitForTimeout(1_500);
  await expect(page.locator(`#qty-${varB}`)).toHaveCount(0);
  await ask.getByRole("button", { name: "Hủy", exact: true }).click();
  await expect(page.locator(`#qty-${varB}`)).toHaveValue("1");

  await page.getByRole("button", { name: "Dán danh sách" }).click();
  const list = getModal(page, "Thêm nhiều món vào phiếu nhập");
  await expect(list).toBeVisible();
  await holdUp(page, await labelPicture(varC));
  await page.waitForTimeout(1_500);
  await expect(page.locator(`#qty-${varC}`)).toHaveCount(0);
  await list.getByRole("button", { name: "Đóng hộp thoại" }).click();
  await expect(page.locator(`#qty-${varC}`)).toHaveValue("1");
});

test("Escape trong hộp Quét mã đóng gợi ý trước, lần sau mới đóng hộp", async ({ page }) => {
  await setupFixture(page);
  await page.goto("/inventory");
  await page.getByRole("button", { name: "Quét mã", exact: true }).click();
  const dialog = getModal(page, "Quét mã");
  const box = dialog.getByRole("combobox", { name: goodsBox });
  await box.fill("chén");
  await expect(dialog.getByRole("option").first()).toBeVisible();
  await box.press("Escape");
  await expect(dialog.getByRole("option")).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await expect(box).toHaveValue("chén");
  await box.press("Escape");
  await expect(dialog).toBeHidden();
});
