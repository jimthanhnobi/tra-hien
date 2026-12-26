import http from "node:http";
import crypto from "node:crypto";
import sharp from "sharp";

const port = Number(process.env.MOCK_API_PORT ?? "3199");
const imgBase = "http://127.0.0.1:3102/api/v1/store/mock-img";

type RecordedVital = {
  metric: string;
  value: number;
  path: string;
  device: string;
  contentType: string;
  hadCookieHeader: boolean;
  receivedAt: string;
};

const recordedVitals: RecordedVital[] = [];
const recordedNotFounds: Array<{ path: string; referrerHost: string | null; isBot: boolean; secret: string | null }> = [];
const recordedLinkClicks: Array<{
  code: string;
  visitorId: string | null;
  userAgent: string | null;
  referrerHost: string | null;
  hasCookieConsent: boolean;
  counted: boolean;
}> = [];
const mockTrackingLinks: Record<string, { targetPath: string; expired?: boolean; requireCookieConsent?: boolean }> = {
  ZaloTeapot1: { targetPath: "/san-pham/am-van-lo-chu-ne" },
  ExpiredLk1: { targetPath: "/san-pham/am-van-lo-chu-ne", expired: true },
  UnsafeEvil1: { targetPath: "https://evil.example/phish" },
  ConsentGate1: { targetPath: "/san-pham/am-van-lo-chu-ne", requireCookieConsent: true }
};
const MOCK_BOT_UA_RE =
  /googlebot|bingbot|facebookexternalhit|zalopreview|zalobot|zalocrawler|linkpreview|telegrambot|curl\/|python-requests|headlesschrome|lighthouse/i;
const MOCK_HUMAN_BROWSER_TOKEN_RE =
  /applewebkit|mobile|zalotheme|android|iphone|ipad|chrome|safari|firefox|gecko|edg\//i;
function isMockBotUserAgent(ua: string | null): boolean {
  if (!ua) return false;
  if (MOCK_BOT_UA_RE.test(ua)) return true;
  return /zalo/i.test(ua) && !MOCK_HUMAN_BROWSER_TOKEN_RE.test(ua);
}
let mockNotFoundDelayMs = 0;
const mockWebpImages = new Map<string, Buffer>();

async function initMockWebpImages(): Promise<void> {
  const specs: Array<{ name: string; width: number; height: number; r: number; g: number; b: number }> = [
    { name: "teapot-1.webp", width: 1200, height: 900, r: 124, g: 45, b: 18 },
    { name: "teapot-2.webp", width: 1200, height: 900, r: 92, g: 64, b: 51 },
    { name: "teapot-3.webp", width: 1200, height: 900, r: 68, g: 56, b: 48 },
    { name: "logo.webp", width: 256, height: 256, r: 124, g: 45, b: 18 }
  ];
  for (const spec of specs) {
    const buf = await sharp({
      create: {
        width: spec.width,
        height: spec.height,
        channels: 3,
        background: { r: spec.r, g: spec.g, b: spec.b }
      }
    })
      .webp({ quality: 82 })
      .toBuffer();
    mockWebpImages.set(spec.name, buf);
  }
}

type CartLine = {
  variantId: string;
  quantity: number;
};

type OrderRecord = {
  orderCode: string;
  status: string;
  statusLabel: string;
  paymentMethod: string;
  paymentStatus: string;
  subtotalVnd: number;
  discountVnd: number;
  shippingFeeVnd: number;
  totalVnd: number;
  paidVnd: number;
  remainingVnd: number;
  canCancel: boolean;
  placedAt: string;
  contactName: string;
  contactPhone: string;
  receiverName: string;
  receiverPhone: string;
  provinceName: string;
  wardName: string;
  addressLine: string;
  lines: Array<{
    sku: string;
    productName: string;
    variantName: string | null;
    quantity: number;
    unitPriceVnd: number;
    lineTotalVnd: number;
  }>;
  paymentInstructions: {
    bankName: string;
    accountNumber: string;
    accountName: string;
    amountVnd: number;
    transferContent: string;
    vietQrPayload: string;
    dueAt: string;
  } | null;
};

const VARIANTS: Record<
  string,
  {
    id: string;
    productSlug: string;
    productName: string;
    sku: string;
    variantName: string;
    listPriceVnd: number;
    unitPriceVnd: number;
    isUniquePiece: boolean;
    availability: "in_stock" | "out_of_stock" | "sold";
    lowStock: boolean;
    imageUrl: string;
  }
> = {
  "11111111-1111-4111-8111-111111111101": {
    id: "11111111-1111-4111-8111-111111111101",
    productSlug: "am-van-lo-chu-ne",
    productName: "Ấm Văn Lộ Chu Nê",
    sku: "ATS-CN-0001-180ML",
    variantName: "180ml",
    listPriceVnd: 3800000,
    unitPriceVnd: 3500000,
    isUniquePiece: false,
    availability: "in_stock",
    lowStock: true,
    imageUrl: `${imgBase}/teapot-1.webp`
  },
  "11111111-1111-4111-8111-111111111102": {
    id: "11111111-1111-4111-8111-111111111102",
    productSlug: "am-van-lo-chu-ne",
    productName: "Ấm Văn Lộ Chu Nê",
    sku: "ATS-CN-0001-245ML",
    variantName: "245ml",
    listPriceVnd: 4200000,
    unitPriceVnd: 4200000,
    isUniquePiece: false,
    availability: "in_stock",
    lowStock: false,
    imageUrl: `${imgBase}/teapot-2.webp`
  },
  "11111111-1111-4111-8111-111111111103": {
    id: "11111111-1111-4111-8111-111111111103",
    productSlug: "am-doc-ban-chu-ban",
    productName: "Ấm Tây Thi Độc Bản Chu Bân",
    sku: "ATS-CN-0002",
    variantName: "160ml Độc bản",
    listPriceVnd: 8500000,
    unitPriceVnd: 8500000,
    isUniquePiece: true,
    availability: "sold",
    lowStock: false,
    imageUrl: `${imgBase}/teapot-3.webp`
  },
  "11111111-1111-4111-8111-111111111104": {
    id: "11111111-1111-4111-8111-111111111104",
    productSlug: "chen-tra-tu-ne",
    productName: "Chén Khải Tử Nê 120ml",
    sku: "CTT-TN-0003",
    variantName: "120ml",
    listPriceVnd: 950000,
    unitPriceVnd: 950000,
    isUniquePiece: false,
    availability: "in_stock",
    lowStock: false,
    imageUrl: `${imgBase}/teapot-2.webp`
  }
};

const PRODUCT_CARDS = [
  {
    slug: "am-van-lo-chu-ne",
    name: "Ấm Văn Lộ Chu Nê",
    subtitle: "Chế tác thủ công bởi nghệ nhân Chu Bân",
    shortDescription: "Ấm tử sa đất chu nê nguyên khoáng, lọc hoa mai 9 lỗ, giữ hương ô long xuất sắc.",
    cover: { url: `${imgBase}/teapot-1.webp`, alt: "Ấm Văn Lộ Chu Nê góc chính diện", width: 640, height: 480 },
    price: { effectivePriceVnd: 3500000, originalPriceVnd: 3800000 },
    availability: "in_stock",
    lowStock: true,
    representativeVariantId: "11111111-1111-4111-8111-111111111101",
    typeCode: "am_tu_sa",
    capacityMl: 180,
    materialSlug: "chu-ne",
    artisanSlug: "chu-ban",
    categorySlug: "am-tu-sa",
    collectionSlug: "qua-tang-cao-cap",
    landingSlug: "am-tu-sa-chu-ne"
  },
  {
    slug: "chen-tra-tu-ne",
    name: "Chén Khải Tử Nê 120ml",
    subtitle: "Đất tử nê già lửa, cầm chắc tay",
    shortDescription: "Chén khải 120ml thích hợp pha trà phổ nhĩ và hồng trà.",
    cover: { url: `${imgBase}/teapot-2.webp`, alt: "Chén Khải Tử Nê 120ml", width: 640, height: 480 },
    price: { effectivePriceVnd: 950000, originalPriceVnd: null },
    availability: "in_stock",
    lowStock: false,
    representativeVariantId: "11111111-1111-4111-8111-111111111104",
    typeCode: "chen_tra",
    capacityMl: 180,
    materialSlug: "tu-ne",
    artisanSlug: "chu-ban",
    categorySlug: "chen-tra",
    collectionSlug: "qua-tang-cao-cap",
    landingSlug: "am-tu-sa-chu-ne"
  },
  {
    slug: "am-doc-ban-chu-ban",
    name: "Ấm Tây Thi Độc Bản Chu Bân",
    subtitle: "Tác phẩm độc bản duy nhất",
    shortDescription: "Dáng Tây Thi cổ điển bằng đất chu nê tuyển chọn.",
    cover: { url: `${imgBase}/teapot-3.webp`, alt: "Ấm Tây Thi Độc Bản Chu Bân", width: 640, height: 480 },
    price: { effectivePriceVnd: 8500000, originalPriceVnd: null },
    availability: "sold",
    lowStock: false,
    representativeVariantId: "11111111-1111-4111-8111-111111111103",
    typeCode: "am_tu_sa",
    capacityMl: 160,
    materialSlug: "chu-ne",
    artisanSlug: "chu-ban",
    categorySlug: "am-tu-sa",
    collectionSlug: "qua-tang-cao-cap",
    landingSlug: "am-tu-sa-chu-ne"
  }
];

const carts = new Map<string, CartLine[]>();
/** What is left of a piece, as seen by one test's cart (`/__test/stock-cap`); without an entry the stock is unlimited. */
const stockCaps = new Map<string, number>();
const stockCap = (cartId: string, variantId: string) => stockCaps.get(`${cartId}:${variantId}`) ?? Infinity;
const orders = new Map<string, OrderRecord>();
const orderReceipts = new Map<string, unknown>();
const CONSENT_CHANNELS = ["zalo_personal", "email", "sms", "zalo_oa"] as const;
const CONSENT_PURPOSES = ["marketing_new_products", "marketing_promotions"] as const;

type MockConsentItem = {
  channel: (typeof CONSENT_CHANNELS)[number];
  purpose: (typeof CONSENT_PURPOSES)[number];
  granted: boolean;
  status: "granted" | "revoked" | "not_set";
  source: "checkout" | "account" | "staff" | "import" | "link" | null;
  capturedAt: string | null;
  grantedAt: string | null;
  revokedAt: string | null;
};

function createInitialConsents(): MockConsentItem[] {
  const items: MockConsentItem[] = [];
  for (const channel of CONSENT_CHANNELS) {
    for (const purpose of CONSENT_PURPOSES) {
      items.push({
        channel,
        purpose,
        granted: false,
        status: "not_set",
        source: null,
        capturedAt: null,
        grantedAt: null,
        revokedAt: null
      });
    }
  }
  return items;
}

const sessions = new Map<
  string,
  {
    profile: {
      accountId: string;
      customerId: string;
      customerCode: string | null;
      phoneE164: string;
      fullName: string | null;
      profileLocked: boolean;
      email: string | null;
      emailVerifiedAt: string | null;
      phoneVerifiedAt: string | null;
      historyUnlockedAt: string | null;
      hasPassword: boolean;
      linkedProviders: string[];
      createdAt: string;
      lastLoginAt: string | null;
    };
    addresses: Array<{
      id: string;
      label: string | null;
      receiverName: string;
      receiverPhone: string;
      provinceCode: string;
      provinceName: string;
      wardCode: string | null;
      wardName: string | null;
      wardNameText: string | null;
      addressLine: string;
      isDefault: boolean;
      isLocationActive: boolean;
      createdAt: string;
      updatedAt: string;
    }>;
    consents: {
      doNotContact: boolean;
      items: MockConsentItem[];
    };
  }
>();

// Seed one lookup order for direct lookup tests
orders.set("TH261205-0001", {
  orderCode: "TH261205-0001",
  status: "pending",
  statusLabel: "Chờ thanh toán",
  paymentMethod: "bank_transfer",
  paymentStatus: "unpaid",
  subtotalVnd: 3500000,
  discountVnd: 0,
  shippingFeeVnd: 0,
  totalVnd: 3500000,
  paidVnd: 0,
  remainingVnd: 3500000,
  canCancel: true,
  placedAt: "2026-12-05T08:00:00Z",
  contactName: "Nguyễn Minh",
  contactPhone: "+84912345678",
  receiverName: "Nguyễn Minh",
  receiverPhone: "+84912345678",
  provinceName: "Thành phố Hà Nội",
  wardName: "Phường Láng Hạ",
  addressLine: "123 Đường Láng",
  lines: [
    {
      sku: "ATS-CN-0001-180ML",
      productName: "Ấm Văn Lộ Chu Nê",
      variantName: "180ml",
      quantity: 1,
      unitPriceVnd: 3500000,
      lineTotalVnd: 3500000
    }
  ],
  paymentInstructions: {
    bankName: "Vietcombank",
    accountNumber: "0123456789",
    accountName: "TRA HIEN TEA",
    amountVnd: 3500000,
    transferContent: "TH261205-0001",
    vietQrPayload: "00020101021238570010A00000072701270006970436011001234567890208QRIBFTTA5303704540735000005802VN62170813TH261205-00016304ABCD",
    dueAt: "2026-12-06T08:00:00Z"
  }
});

let orderCounter = 10;

// Dedicated mutable state for P3-09 SEO/cache Playwright proofs (non-interfering with existing fixtures)
const seoState = {
  siteIndexable: true,
  attributionRequiresCookieConsent: false,
  cacheProductPriceVnd: 2500000,
  topicFourProducts: false,
  soldUniqueLifecycleArchived: false,
  dynamicRedirects: {} as Record<string, string>,
  redirectLookups: {} as Record<string, number>,
  // Store reads whose URL contains one of these texts answer 503.
  outages: [] as string[],
  // The next store read whose URL matches one of these patterns answers 503, once per pattern.
  failOnce: [] as string[],
  embeddedCardPriceVnd: 3500000,
  stockTestAvailability: "in_stock",
  googleLoginEnabled: false
};

function parseCookies(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) {
      result[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return result;
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {});
      } catch {
        resolve({});
      }
    });
  });
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string | string[]> = {}
) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders
  });
  res.end(body === null ? "" : JSON.stringify(body));
}

function buildCartResponse(cartId: string) {
  const lines = carts.get(cartId) ?? [];
  // Like the real API (BR-CRT-02): shows what can be bought, while the saved quantity stays as it was.
  const warnings: Array<{ code: string; variantId: string; message: string }> = [];
  const items = lines
    .map((line) => {
      const v = VARIANTS[line.variantId];
      if (!v) return null;
      const cap = stockCap(cartId, v.id);
      const isAvailable = v.availability === "in_stock" && cap > 0;
      const quantity = isAvailable ? Math.min(line.quantity, cap) : cap <= 0 ? 0 : line.quantity;
      if (isAvailable && quantity < line.quantity) {
        warnings.push({
          code: "quantity_adjusted",
          variantId: v.id,
          message: "Số lượng đã được điều chỉnh về mức tối đa có thể mua."
        });
      }
      if (!isAvailable) warnings.push({ code: "out_of_stock", variantId: v.id, message: "Sản phẩm đã hết hàng." });
      return {
        variantId: v.id,
        productSlug: v.productSlug,
        productName: v.productName,
        sku: v.sku,
        variantName: v.variantName,
        image: { url: v.imageUrl, alt: v.productName, width: 640, height: 480 },
        isUniquePiece: v.isUniquePiece,
        quantity,
        listPriceVnd: v.listPriceVnd,
        unitPriceVnd: v.unitPriceVnd,
        lineTotalVnd: isAvailable ? v.unitPriceVnd * quantity : 0,
        availability: isAvailable || v.availability === "sold" ? v.availability : "out_of_stock",
        lowStock: isAvailable && v.lowStock,
        isAvailable,
        unavailableReason: isAvailable ? null : "out_of_stock"
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const merchandiseVnd = items.reduce((sum, i) => sum + (i.isAvailable ? i.lineTotalVnd : 0), 0);
  const totalQuantity = items.reduce((sum, i) => sum + i.quantity, 0);
  return {
    items,
    merchandiseVnd,
    totalQuantity,
    hasUnavailableItems: items.some((i) => !i.isAvailable),
    warnings
  };
}

function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return `*******${digits.slice(-3)}`;
}

function buildLookupView(o: OrderRecord) {
  return {
    orderCode: o.orderCode,
    status: o.status,
    statusLabel: o.statusLabel,
    paymentMethod: o.paymentMethod,
    paymentStatus: o.paymentStatus,
    subtotalVnd: o.subtotalVnd,
    discountVnd: o.discountVnd,
    shippingFeeVnd: o.shippingFeeVnd,
    totalVnd: o.totalVnd,
    paidVnd: o.paidVnd,
    remainingVnd: o.remainingVnd,
    canCancel: o.canCancel,
    placedAt: o.placedAt,
    paymentDueAt: o.paymentInstructions?.dueAt ?? null,
    confirmedAt: null,
    shippedAt: null,
    deliveredAt: null,
    cancelledAt: o.status === "cancelled" ? new Date().toISOString() : null,
    failedAt: null,
    contactNameMasked: `${o.contactName.slice(0, 1)}***`,
    contactPhoneMasked: maskPhone(o.contactPhone),
    shipping: {
      receiverNameMasked: `${o.receiverName.slice(0, 1)}***`,
      receiverPhoneMasked: maskPhone(o.receiverPhone),
      provinceName: o.provinceName,
      wardName: o.wardName
    },
    lines: o.lines,
    shipments: [],
    paymentInstructions: o.canCancel ? o.paymentInstructions : null
  };
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
  // "<slug>-loi-mot-lan" answers like "<slug>", so a one-time failure never hits a page another spec opens.
  const pathname = url.pathname.replace(/-loi-mot-lan$/, "");
  const method = (req.method ?? "GET").toUpperCase();
  const cookies = parseCookies(req.headers.cookie);

  if (pathname === "/health") {
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("ok");
    return;
  }

  if (pathname.startsWith("/img/") || pathname.startsWith("/api/v1/store/mock-img/")) {
    const fileName = pathname.split("/").pop() ?? "";
    const webp = mockWebpImages.get(fileName) ?? mockWebpImages.get("teapot-1.webp")!;
    res.writeHead(200, { "Content-Type": "image/webp", "Cache-Control": "public, max-age=3600" });
    res.end(webp);
    return;
  }

  // BR-SEO-88 / GAP-P316-01: Anonymous, CSRF-exempt Web Vitals ingestion
  if (pathname === "/api/v1/store/vitals" && method === "POST") {
    const ct = String(req.headers["content-type"] ?? "");
    if (!ct.toLowerCase().includes("application/json") && !ct.toLowerCase().includes("text/plain")) {
      sendJson(res, 415, { code: "unsupported_media_type", status: 415 });
      return;
    }
    const body = await readJsonBody(req);
    const metric = String(body.metric ?? "");
    const value = Number(body.value);
    const path = String(body.path ?? "");
    const device = String(body.device ?? "");
    if (
      !["LCP", "INP", "CLS", "TTFB", "FCP"].includes(metric) ||
      !Number.isFinite(value) ||
      value < 0 ||
      !path.startsWith("/") ||
      !["mobile", "desktop"].includes(device)
    ) {
      sendJson(res, 400, { code: "validation_failed", status: 400 });
      return;
    }
    recordedVitals.push({
      metric,
      value,
      path,
      device,
      contentType: ct,
      hadCookieHeader: Boolean(req.headers.cookie),
      receivedAt: new Date().toISOString()
    });
    res.writeHead(204, { "Cache-Control": "no-store" });
    res.end();
    return;
  }

  if (pathname === "/__test/vitals" && method === "GET") {
    sendJson(res, 200, { items: recordedVitals });
    return;
  }

  if (pathname === "/__test/vitals/reset" && method === "POST") {
    recordedVitals.length = 0;
    sendJson(res, 200, { count: 0 });
    return;
  }

  // BR-SEO-96 / GAP-P317-01: Internal server-to-server 404 reporting capture
  if (pathname === "/api/v1/store/not-found" && method === "POST") {
    if (mockNotFoundDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, mockNotFoundDelayMs));
    }
    const secret = typeof req.headers["x-store-internal-secret"] === "string"
      ? req.headers["x-store-internal-secret"]
      : null;
    if (!secret) {
      sendJson(res, 401, { code: "unauthenticated", status: 401 });
      return;
    }
    const body = await readJsonBody(req);
    recordedNotFounds.push({
      path: String(body.path ?? ""),
      referrerHost: typeof body.referrerHost === "string" ? body.referrerHost : null,
      isBot: Boolean(body.isBot),
      secret
    });
    res.writeHead(204, { "Cache-Control": "no-store" });
    res.end();
    return;
  }

  if (pathname === "/__test/not-found" && method === "GET") {
    sendJson(res, 200, { items: recordedNotFounds });
    return;
  }

  if (pathname === "/__test/not-found/reset" && method === "POST") {
    const body = await readJsonBody(req);
    recordedNotFounds.length = 0;
    mockNotFoundDelayMs = typeof body.delayMs === "number" ? body.delayMs : 0;
    sendJson(res, 200, { count: 0, delayMs: mockNotFoundDelayMs });
    return;
  }

  // P5-01 / GAP-P5-04: Internal server-to-server tracking link click endpoint
  const clickMatch = /^\/api\/v1\/store\/links\/([^/]+)\/click$/.exec(pathname);
  if (clickMatch && method === "POST") {
    const secret = typeof req.headers["x-store-internal-secret"] === "string"
      ? req.headers["x-store-internal-secret"]
      : null;
    if (!secret) {
      sendJson(res, 401, { code: "unauthenticated", status: 401 });
      return;
    }
    const code = decodeURIComponent(clickMatch[1]);
    const body = await readJsonBody(req);
    const visitorId = typeof body.visitorId === "string" ? body.visitorId : null;
    const userAgent = typeof body.userAgent === "string" ? body.userAgent : null;
    const referrerHost = typeof body.referrerHost === "string" ? body.referrerHost : null;
    const hasCookieConsent = body.hasCookieConsent === true;
    const link = mockTrackingLinks[code];
    if (!link || link.expired) {
      sendJson(res, 200, { targetPath: "/", setAttribution: false, visitorId: null, clickedAt: null });
      return;
    }
    const isBot = isMockBotUserAgent(userAgent);
    const consentRequired = link.requireCookieConsent === true || seoState.attributionRequiresCookieConsent;
    if (isBot || (consentRequired && !hasCookieConsent)) {
      recordedLinkClicks.push({ code, visitorId, userAgent, referrerHost, hasCookieConsent, counted: false });
      sendJson(res, 200, { targetPath: link.targetPath, setAttribution: false, visitorId: null, clickedAt: null });
      return;
    }
    const effectiveVisitorId = visitorId ?? crypto.randomUUID();
    const clickedAt = new Date().toISOString();
    recordedLinkClicks.push({ code, visitorId: effectiveVisitorId, userAgent, referrerHost, hasCookieConsent, counted: true });
    sendJson(res, 200, { targetPath: link.targetPath, setAttribution: true, visitorId: effectiveVisitorId, clickedAt });
    return;
  }

  if (pathname === "/__test/link-clicks" && method === "GET") {
    sendJson(res, 200, { items: recordedLinkClicks });
    return;
  }

  if (pathname === "/__test/link-clicks/reset" && method === "POST") {
    recordedLinkClicks.length = 0;
    sendJson(res, 200, { count: 0 });
    return;
  }

  if (pathname === "/__test/stock-cap" && method === "POST") {
    const { cartId, variantId, available } = (await readJsonBody(req)) as Record<string, unknown>;
    stockCaps.set(`${String(cartId)}:${String(variantId)}`, Number(available));
    sendJson(res, 200, {});
    return;
  }

  // Test-only control endpoint for P3-09 cache/SEO state transitions (never exists in real API)
  if (pathname === "/__test/seo-control" && method === "POST") {
    const body = await readJsonBody(req);
    if (typeof body.siteIndexable === "boolean") seoState.siteIndexable = body.siteIndexable;
    if (typeof body.attributionRequiresCookieConsent === "boolean") {
      seoState.attributionRequiresCookieConsent = body.attributionRequiresCookieConsent;
    }
    if (typeof body.cacheProductPriceVnd === "number") seoState.cacheProductPriceVnd = body.cacheProductPriceVnd;
    if (typeof body.topicFourProducts === "boolean") seoState.topicFourProducts = body.topicFourProducts;
    if (typeof body.soldUniqueLifecycleArchived === "boolean") {
      seoState.soldUniqueLifecycleArchived = body.soldUniqueLifecycleArchived;
    }
    // Add or remove one text at a time, because spec files run in parallel.
    if (Array.isArray(body.startOutages)) seoState.outages.push(...body.startOutages.map(String));
    if (Array.isArray(body.endOutages)) {
      const ended = body.endOutages.map(String);
      seoState.outages = seoState.outages.filter((text) => !ended.includes(text));
    }
    if (typeof body.failOnce === "string") seoState.failOnce.push(body.failOnce);
    if (typeof body.googleLoginEnabled === "boolean") seoState.googleLoginEnabled = body.googleLoginEnabled;
    if (typeof body.embeddedCardPriceVnd === "number") seoState.embeddedCardPriceVnd = body.embeddedCardPriceVnd;
    if (typeof body.stockTestAvailability === "string") seoState.stockTestAvailability = body.stockTestAvailability;
    if (body.resetRedirectLookups === true) seoState.redirectLookups = {};
    if (body.setDynamicRedirect && typeof body.setDynamicRedirect === "object") {
      const { source, target } = body.setDynamicRedirect as { source?: unknown; target?: unknown };
      if (typeof source === "string") {
        if (typeof target === "string") {
          seoState.dynamicRedirects[source] = target;
        } else {
          delete seoState.dynamicRedirects[source];
        }
      }
    }
    sendJson(res, 200, { ...seoState });
    return;
  }

  if (pathname === "/__test/redirect-stats" && method === "GET") {
    sendJson(res, 200, { lookups: { ...seoState.redirectLookups } });
    return;
  }

  const failOnceIndex = seoState.failOnce.findIndex((pattern) => new RegExp(pattern).test(req.url ?? ""));
  if (method === "GET" && failOnceIndex >= 0) {
    seoState.failOnce.splice(failOnceIndex, 1);
    sendJson(res, 503, { code: "service_unavailable", status: 503 });
    return;
  }

  if (method === "GET" && seoState.outages.some((text) => decodeURIComponent(req.url ?? "").includes(text))) {
    sendJson(res, 503, { code: "service_unavailable", status: 503 });
    return;
  }

  // CSRF check for all unsafe requests
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    const csrf = req.headers["x-csrf-token"];
    if (!csrf || typeof csrf !== "string" || !csrf.startsWith("mock-csrf-")) {
      sendJson(res, 403, { code: "csrf_invalid", title: "CSRF token missing or invalid", status: 403 });
      return;
    }
  }

  if (pathname === "/api/v1/store/auth/csrf" || pathname === "/api/v1/account/auth/csrf") {
    sendJson(
      res,
      200,
      { token: `mock-csrf-${crypto.randomBytes(6).toString("hex")}`, actorId: cookies.tp_customer ?? null },
      { "Set-Cookie": "tp_store_csrf=ok; Path=/; SameSite=Lax" }
    );
    return;
  }

  if (pathname === "/api/v1/store/settings") {
    sendJson(res, 200, {
      site: {
        name: "Trà Tâm Giao",
        hotline: "0909 123 456",
        address: "18 Yên Phụ, Tây Hồ, Hà Nội",
        openingHours: "09:00 – 21:00 hằng ngày",
        zaloUrl: "https://zalo.me/0909123456",
        facebookUrl: "https://facebook.com/trahien",
        logoAssetId: null,
        faviconAssetId: null,
        defaultOgAssetId: null,
        logoUrl: `${imgBase}/logo.webp`,
        defaultOgUrl: null
      },
      paymentMethodsEnabled: ["bank_transfer", "cod"],
      shippingFlatFeeVnd: 35000,
      shippingFreeThresholdVnd: 2000000,
      seo: {
        brandName: "Trà Tâm Giao",
        ga4MeasurementId: "G-TRAHIEN001",
        handlingDays: { min: 0, max: 1 },
        transitDays: { min: 1, max: 5 },
        soldUniqueKeepDays: 180,
        siteIndexable: seoState.siteIndexable
      },
      returnsWindowDays: 7,
      marketing: {
        attributionRequiresCookieConsent: seoState.attributionRequiresCookieConsent
      },
      googleLoginEnabled: seoState.googleLoginEnabled
    });
    return;
  }

  if (pathname.startsWith("/api/v1/store/qr/") && method === "GET") {
    const code = pathname.split("/").pop();
    if (code === "AZjzonwdfkuaVQEjRWeJqw") sendJson(res, 200, { slug: "am-van-lo-chu-ne", sku: null });
    else if (code === "AZjzonwdfkuaVQEjRWeJqA") sendJson(res, 503, { code: "service_unavailable", status: 503 });
    else sendJson(res, 404, { code: "not_found", status: 404 });
    return;
  }

  if (pathname === "/api/v1/store/redirects" && method === "GET") {
    const reqPath = url.searchParams.get("path") ?? "";
    seoState.redirectLookups[reqPath] = (seoState.redirectLookups[reqPath] ?? 0) + 1;
    if (seoState.dynamicRedirects[reqPath]) {
      sendJson(res, 200, { targetPath: seoState.dynamicRedirects[reqPath] });
      return;
    }
    if (seoState.soldUniqueLifecycleArchived && reqPath === "/san-pham/am-doc-ban-vong-doi") {
      sendJson(res, 200, { targetPath: "/nghe-nhan/chu-ban" });
      return;
    }
    if (reqPath === "/san-pham/am-cu-da-doi-slug") {
      sendJson(res, 200, { targetPath: "/san-pham/am-van-lo-chu-ne" });
      return;
    }
    sendJson(res, 404, { code: "not_found", status: 404 });
    return;
  }

  if (pathname === "/api/v1/store/sitemap-data" && method === "GET") {
    const type = url.searchParams.get("type");
    const validTypes = [
      "products",
      "categories",
      "collections",
      "landing",
      "materials",
      "artisans",
      "articles",
      "authors",
      "pages"
    ];
    if (!type || !validTypes.includes(type)) {
      sendJson(res, 400, { code: "validation_failed", status: 400 });
      return;
    }
    if (!seoState.siteIndexable) {
      sendJson(res, 200, []);
      return;
    }
    const lastMod = "2026-12-05T08:00:00Z";
    const map: Record<string, Array<{ path: string; lastModified: string; images: Array<{ url: string; title: string | null }> }>> = {
      products: [
        {
          path: "/san-pham/am-van-lo-chu-ne",
          lastModified: lastMod,
          images: [
            { url: `${imgBase}/teapot-1.webp`, title: "Ấm Văn Lộ Chu Nê 180ml" },
            { url: `${imgBase}/teapot-2.webp`, title: "Ấm Văn Lộ Chu Nê 245ml" }
          ]
        },
        {
          path: "/san-pham/am-doc-ban-chu-ban",
          lastModified: lastMod,
          images: [{ url: `${imgBase}/teapot-3.webp`, title: "Ấm Tây Thi Độc Bản Chu Bân" }]
        }
      ],
      categories: [{ path: "/danh-muc/am-tu-sa", lastModified: lastMod, images: [] }],
      collections: [{ path: "/bo-suu-tap/qua-tang-cao-cap", lastModified: lastMod, images: [] }],
      landing: [
        { path: "/chu-de/am-tu-sa-chu-ne", lastModified: lastMod, images: [] },
        ...(seoState.topicFourProducts
          ? [{ path: "/chu-de/am-tu-sa-it-sp", lastModified: lastMod, images: [] }]
          : [])
      ],
      materials: [{ path: "/chat-lieu/chu-ne", lastModified: lastMod, images: [] }],
      artisans: [{ path: "/nghe-nhan/chu-ban", lastModified: lastMod, images: [] }],
      articles: [{ path: "/kien-thuc/cach-khai-am-tu-sa", lastModified: lastMod, images: [] }],
      authors: [{ path: "/tac-gia/minh-tra", lastModified: lastMod, images: [] }],
      pages: [{ path: "/trang/chinh-sach-doi-tra", lastModified: lastMod, images: [] }]
    };
    sendJson(res, 200, map[type] ?? []);
    return;
  }

  if (pathname === "/api/v1/store/feeds/google-merchant" && method === "GET") {
    const flatFee = 35000;
    const freeThreshold = 2000000;
    const shippingFor = (effectiveVnd: number) => (effectiveVnd >= freeThreshold ? 0 : flatFee);
    const cacheListPrice = 3000000;
    const cacheEffective = seoState.cacheProductPriceVnd;
    const cacheHasSale = cacheEffective < cacheListPrice;

    sendJson(res, 200, {
      siteIndexable: seoState.siteIndexable,
      brandName: "Trà Tâm Giao",
      shippingFlatFeeVnd: flatFee,
      shippingFreeThresholdVnd: freeThreshold,
      generatedAt: "2026-12-06T10:00:00Z",
      items: seoState.siteIndexable
        ? [
            {
              id: "ATS-CN-0001-180ML",
              itemGroupId: "22222222-2222-4222-8222-222222222201",
              productSlug: "am-van-lo-chu-ne",
              title: "Ấm Văn Lộ Chu Nê – 180ml",
              description: "Ấm tử sa đất chu nê nguyên khoáng, lọc hoa mai 9 lỗ, giữ hương ô long xuất sắc.",
              path: "/san-pham/am-van-lo-chu-ne?bien-the=ATS-CN-0001-180ML",
              imageLink: `${imgBase}/teapot-1.webp`,
              additionalImageLinks: [`${imgBase}/teapot-2.webp`],
              availability: "in_stock",
              priceVnd: 3800000,
              salePriceVnd: 3500000,
              salePriceStartsAt: "2026-12-01T00:00:00Z",
              salePriceEndsAt: "2026-12-31T16:59:59Z",
              condition: "new",
              identifierExists: false,
              googleProductCategory: "Home & Garden > Kitchen & Dining > Tableware > Coffee & Tea Serveware > Teapots",
              productType: "Trà cụ > Ấm tử sa",
              shippingFeeVnd: shippingFor(3500000),
              weightG: 320,
              material: "Chu Nê",
              size: "180ml"
            },
            {
              id: "ATS-CN-0001-245ML",
              itemGroupId: "22222222-2222-4222-8222-222222222201",
              productSlug: "am-van-lo-chu-ne",
              title: "Ấm Văn Lộ Chu Nê – 245ml",
              description: "Ấm tử sa đất chu nê nguyên khoáng, lọc hoa mai 9 lỗ, giữ hương ô long xuất sắc.",
              path: "/san-pham/am-van-lo-chu-ne?bien-the=ATS-CN-0001-245ML",
              imageLink: `${imgBase}/teapot-2.webp`,
              additionalImageLinks: [`${imgBase}/teapot-1.webp`],
              availability: "in_stock",
              priceVnd: 4200000,
              salePriceVnd: null,
              salePriceStartsAt: null,
              salePriceEndsAt: null,
              condition: "new",
              identifierExists: false,
              googleProductCategory: "Home & Garden > Kitchen & Dining > Tableware > Coffee & Tea Serveware > Teapots",
              productType: "Trà cụ > Ấm tử sa",
              shippingFeeVnd: shippingFor(4200000),
              weightG: 380,
              material: "Chu Nê",
              size: "245ml"
            },
            {
              id: "ATS-CN-0002",
              itemGroupId: null,
              productSlug: "am-doc-ban-chu-ban",
              title: "Ấm Tây Thi Độc Bản Chu Bân – 160ml Độc bản",
              description: "Tác phẩm độc bản dáng Tây Thi được nghệ nhân Chu Bân hoàn thiện trong mùa thu.",
              path: "/san-pham/am-doc-ban-chu-ban",
              imageLink: `${imgBase}/teapot-3.webp`,
              additionalImageLinks: [],
              availability: "out_of_stock",
              priceVnd: 8500000,
              salePriceVnd: null,
              salePriceStartsAt: null,
              salePriceEndsAt: null,
              condition: "new",
              identifierExists: false,
              googleProductCategory: "Home & Garden > Kitchen & Dining > Tableware > Coffee & Tea Serveware > Teapots",
              productType: "Trà cụ > Ấm tử sa",
              shippingFeeVnd: shippingFor(8500000),
              weightG: 290,
              material: "Chu Nê",
              size: "160ml"
            },
            {
              id: "CTT-TN-0003",
              itemGroupId: null,
              productSlug: "chen-tra-tu-ne",
              title: "Chén Khải Tử Nê 120ml – 120ml",
              description: "Chén khải 120ml thích hợp pha trà phổ nhĩ và hồng trà.",
              path: "/san-pham/chen-tra-tu-ne",
              imageLink: `${imgBase}/teapot-2.webp`,
              additionalImageLinks: [],
              availability: "in_stock",
              priceVnd: 950000,
              salePriceVnd: null,
              salePriceStartsAt: null,
              salePriceEndsAt: null,
              condition: "new",
              identifierExists: false,
              googleProductCategory: null,
              productType: "Chén trà",
              shippingFeeVnd: shippingFor(950000),
              weightG: null,
              material: "Tử Nê",
              size: "120ml"
            },
            {
              id: "ATS-CACHE-01",
              itemGroupId: null,
              productSlug: "am-cache-revalidate-test",
              title: "Ấm Kiểm Chứng Cache – 180ml",
              description: "Kiểm chứng cập nhật giá sau khi gọi /api/revalidate.",
              path: "/san-pham/am-cache-revalidate-test",
              imageLink: `${imgBase}/teapot-1.webp`,
              additionalImageLinks: [],
              availability: "in_stock",
              priceVnd: cacheListPrice,
              salePriceVnd: cacheHasSale ? cacheEffective : null,
              salePriceStartsAt: cacheHasSale ? "2026-12-01T00:00:00Z" : null,
              salePriceEndsAt: cacheHasSale ? "2026-12-31T16:59:59Z" : null,
              condition: "new",
              identifierExists: false,
              googleProductCategory: "Home & Garden > Kitchen & Dining > Tableware > Coffee & Tea Serveware > Teapots",
              productType: "Ấm tử sa",
              shippingFeeVnd: shippingFor(cacheEffective),
              weightG: 300,
              material: "Chu Nê",
              size: "180ml"
            }
          ]
        : []
    });
    return;
  }

  if (pathname === "/api/v1/store/navigation") {
    sendJson(res, 200, {
      categories: [
        { name: "Ấm tử sa", slug: "am-tu-sa", children: [] },
        {
          name: "Chén trà",
          slug: "chen-tra",
          children: [{ name: "Tống trà", slug: "tong-tra", children: [{ name: "Tống sứ", slug: "tong-su", children: [] }] }]
        },
        // More than ten parents: the desktop menu uses two columns, as in the real shop.
        ...Array.from({ length: 10 }, (_, i) => ({ name: `Nhóm hàng ${i + 3}`, slug: `nhom-hang-${i + 3}`, children: [] }))
      ],
      collections: [
        { name: "Quà tặng cao cấp", slug: "qua-tang-cao-cap" }
      ]
    });
    return;
  }

  if (pathname === "/api/v1/store/products" && method === "GET") {
    const category = url.searchParams.get("category");
    const collection = url.searchParams.get("collection");
    const type = url.searchParams.get("type");
    const material = url.searchParams.get("material");
    const artisan = url.searchParams.get("artisan");
    const landing = url.searchParams.get("landing");
    const inStock = url.searchParams.get("inStock") === "true";
    const q = (url.searchParams.get("q") ?? "").trim().toLowerCase();
    const sort = url.searchParams.get("sort") ?? "newest";
    const page = Math.max(1, Number(url.searchParams.get("page") ?? "1") || 1);
    const pageSize = Math.max(1, Number(url.searchParams.get("pageSize") ?? "20") || 20);
    const capParam = url.searchParams.get("attr.capacity_ml");

    let capMin: number | null = null;
    let capMax: number | null = null;
    if (capParam !== null) {
      // Mirror StoreCatalogQueryParser.cs: numeric attr MUST use inclusive min-max range!
      const match = /^(-?[0-9]{1,10}(?:\.[0-9]{1,2})?)-(-?[0-9]{1,10}(?:\.[0-9]{1,2})?)$/.exec(capParam);
      if (!match) {
        sendJson(res, 400, { code: "validation_failed", detail: "Numeric attr must be min-max range", status: 400 });
        return;
      }
      capMin = Number(match[1]);
      capMax = Number(match[2]);
    }

    let filtered = [...PRODUCT_CARDS];
    if (category) filtered = filtered.filter((p) => p.categorySlug === category);
    if (collection) filtered = filtered.filter((p) => p.collectionSlug === collection);
    if (type) filtered = filtered.filter((p) => p.typeCode === type);
    if (material) filtered = filtered.filter((p) => p.materialSlug === material);
    if (artisan) filtered = filtered.filter((p) => p.artisanSlug === artisan);
    if (landing) filtered = filtered.filter((p) => p.landingSlug === landing);
    if (inStock) filtered = filtered.filter((p) => p.availability === "in_stock");
    if (capMin !== null && capMax !== null) {
      filtered = filtered.filter((p) => p.capacityMl >= capMin! && p.capacityMl <= capMax!);
    }
    if (q) {
      filtered = filtered.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.subtitle.toLowerCase().includes(q) ||
          p.artisanSlug.includes(q.replace(/\s+/g, "-"))
      );
    }
    if (sort === "price_asc") {
      filtered.sort((a, b) => a.price.effectivePriceVnd - b.price.effectivePriceVnd);
    } else if (sort === "price_desc") {
      filtered.sort((a, b) => b.price.effectivePriceVnd - a.price.effectivePriceVnd);
    }

    const isUnfilteredAmTuSa =
      category === "am-tu-sa" && !collection && !type && !material && !artisan && !landing && !inStock && !q && capMin === null;
    const totalItems = isUnfilteredAmTuSa ? 25 : filtered.length;
    const pageItems =
      isUnfilteredAmTuSa && page === 2
        ? filtered.slice(0, 1)
        : page > Math.max(1, Math.ceil(totalItems / pageSize))
          ? []
          : filtered;

    sendJson(res, 200, {
      items: pageItems.map((p) => ({
        slug: p.slug,
        name: p.name,
        subtitle: p.subtitle,
        shortDescription: p.shortDescription,
        cover: p.cover,
        price: p.price,
        availability: p.availability,
        lowStock: p.lowStock,
        representativeVariantId: p.representativeVariantId
      })),
      facets: [
        { key: "category", value: "am-tu-sa", label: "Ấm tử sa", productCount: 2, type: null },
        { key: "category", value: "chen-tra", label: "Chén trà", productCount: 1, type: null },
        { key: "collection", value: "qua-tang-cao-cap", label: "Quà tặng cao cấp", productCount: 2, type: null },
        { key: "type", value: "am_tu_sa", label: "Ấm tử sa", productCount: 2, type: null },
        { key: "type", value: "chen_tra", label: "Chén trà", productCount: 1, type: null },
        { key: "material", value: "chu-ne", label: "Chu Nê", productCount: 2, type: null },
        { key: "material", value: "tu-ne", label: "Tử Nê", productCount: 1, type: null },
        { key: "artisan", value: "chu-ban", label: "Chu Bân", productCount: 3, type: null },
        { key: "attr.capacity_ml", value: "180", label: "180", productCount: 1, type: "am_tu_sa" },
        { key: "attr.capacity_ml", value: "180", label: "180", productCount: 1, type: "chen_tra" }
      ],
      page,
      pageSize,
      totalItems
    });
    return;
  }

  if (pathname.startsWith("/__mock-review-put/")) {
    if (method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "PUT, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type"
      });
      res.end();
      return;
    }
    if (method === "PUT") {
      for await (const chunk of req) {
        void chunk;
      }
      res.writeHead(200, { "Access-Control-Allow-Origin": "*" });
      res.end();
      return;
    }
  }

  if (pathname.startsWith("/api/v1/store/products/") && pathname.endsWith("/reviews") && method === "GET") {
    const slug = pathname.slice("/api/v1/store/products/".length, -"/reviews".length);
    if (slug === "am-van-lo-chu-ne") {
      sendJson(res, 200, {
        aggregate: { count: 1, average: 5 },
        items: [
          {
            id: "00000000-0000-7000-8000-00000000rv01",
            rating: 5,
            content: "Ấm tử sa đất chu nê hoàn thiện rất tinh xảo, nắp khít và rót nước gọn không nhỏ giọt.",
            displayName: "Anh T.",
            verifiedPurchase: true,
            createdAt: "2026-12-07T09:00:00Z",
            media: [
              {
                assetId: "00000000-0000-7000-8000-00000000rm01",
                url: `${imgBase}/teapot-2.webp`,
                width: 1200,
                height: 900,
                alt: "Ảnh đánh giá sản phẩm Ấm Văn Lộ Chu Nê"
              }
            ]
          }
        ],
        page: 1,
        pageSize: 10,
        totalItems: 1
      });
      return;
    }
    sendJson(res, 200, {
      aggregate: { count: 0, average: null },
      items: [],
      page: 1,
      pageSize: 10,
      totalItems: 0
    });
    return;
  }

  if (pathname.startsWith("/api/v1/store/reviews/request/") && method === "GET") {
    const token = decodeURIComponent(pathname.slice("/api/v1/store/reviews/request/".length));
    if (token === "ValidReviewTok-CaseSensitive-1" || token === "OutageReviewTok-1") {
      sendJson(res, 200, {
        orderLineId: "00000000-0000-7000-8000-00000000ol01",
        orderCode: "TP261201RV01",
        productName: "Ấm Văn Lộ Chu Nê",
        productSlug: "am-van-lo-chu-ne",
        variantName: "180ml",
        productImageUrl: `${imgBase}/teapot-1.webp`,
        deliveredAt: "2026-12-01T08:00:00Z",
        tokenExpiresAt: "2027-01-30T08:00:00Z",
        alreadySubmitted: false,
        maxMediaCount: 3,
        maxMediaBytes: 5 * 1024 * 1024
      });
      return;
    }
    if (token === "SubmittedReviewTok-1") {
      sendJson(res, 200, {
        orderLineId: "00000000-0000-7000-8000-00000000ol02",
        orderCode: "TP261201RV02",
        productName: "Ấm Văn Lộ Chu Nê",
        productSlug: "am-van-lo-chu-ne",
        variantName: "180ml",
        productImageUrl: `${imgBase}/teapot-1.webp`,
        deliveredAt: "2026-12-01T08:00:00Z",
        tokenExpiresAt: "2027-01-30T08:00:00Z",
        alreadySubmitted: true,
        maxMediaCount: 3,
        maxMediaBytes: 5 * 1024 * 1024
      });
      return;
    }
    sendJson(res, 422, { code: "review_token_invalid", status: 422 });
    return;
  }

  if (pathname === "/api/v1/store/reviews/upload-intents" && method === "POST") {
    const body = await readJsonBody(req);
    if (body.token !== "ValidReviewTok-CaseSensitive-1") {
      sendJson(res, 422, { code: "review_token_invalid", status: 422 });
      return;
    }
    const uploadId = crypto.randomUUID();
    sendJson(res, 200, {
      uploadId,
      putUrl: `http://127.0.0.1:${port}/__mock-review-put/${uploadId}`,
      headers: { "Content-Type": String(body.mimeType ?? "image/webp") },
      expiresAt: new Date(Date.now() + 600_000).toISOString()
    });
    return;
  }

  if (pathname.startsWith("/api/v1/store/reviews/upload-intents/") && pathname.endsWith("/complete") && method === "POST") {
    const uploadId = pathname.slice("/api/v1/store/reviews/upload-intents/".length, -"/complete".length);
    const body = await readJsonBody(req);
    if (body.token !== "ValidReviewTok-CaseSensitive-1") {
      sendJson(res, 422, { code: "review_token_invalid", status: 422 });
      return;
    }
    sendJson(res, 200, {
      id: uploadId,
      mimeType: "image/webp",
      byteSize: 1024,
      width: 1200,
      height: 900,
      checksumSha256: "0".repeat(64),
      defaultAlt: null,
      purpose: "review",
      createdAt: new Date().toISOString(),
      url: `${imgBase}/teapot-3.webp`,
      urlExpiresAt: null
    });
    return;
  }

  if (pathname === "/api/v1/store/reviews" && method === "POST") {
    const body = await readJsonBody(req);
    if (body.token !== "ValidReviewTok-CaseSensitive-1") {
      sendJson(res, 422, { code: "review_token_invalid", status: 422 });
      return;
    }
    sendJson(res, 201, {
      id: crypto.randomUUID(),
      productId: "11111111-1111-4111-8111-111111111100",
      productSlug: "am-van-lo-chu-ne",
      rating: Number(body.rating ?? 5),
      displayName: "Anh T.",
      status: "pending",
      createdAt: new Date().toISOString(),
      mediaCount: Array.isArray(body.assetIds) ? body.assetIds.length : 0
    });
    return;
  }

  if (pathname === "/api/v1/store/products/am-van-lo-chu-ne") {
    sendJson(res, 200, {
      slug: "am-van-lo-chu-ne",
      name: "Ấm Văn Lộ Chu Nê",
      subtitle: "Chế tác thủ công bởi nghệ nhân Chu Bân",
      shortDescription: "Ấm tử sa đất chu nê nguyên khoáng, giữ hương trà ô long sắc nét.",
      descriptionHtml: "<p>Ấm Văn Lộ Chu Nê được chế tác hoàn toàn thủ công từ nguồn khoáng chu nê Nghi Hưng tuyển chọn, nung ở nhiệt độ cao cho thành ấm mịn, độ co ngót rõ và khả năng tụ hương vượt trội khi pha trà ô long cao sơn và thiết quan âm.</p>",
      careHtml: "<p>Tráng ấm bằng nước sôi trước khi pha, không dùng xà phòng rửa ấm tử sa.</p>",
      originNote: "Nghi Hưng, Giang Tô",
      type: { name: "Ấm tử sa", slug: "am-tu-sa" },
      material: {
        name: "Chu Nê",
        slug: "chu-ne",
        summary: "Đất chu nê nguyên khoáng giúp nâng hương trà ô long và thiết quan âm.",
        excerpt: "Chu Nê là dòng khoáng liệu quý của Nghi Hưng với tỷ lệ sắt cao, sau khi nung cho âm thanh thanh trong.",
        image: { url: `${imgBase}/teapot-1.webp`, alt: "Chất đất Chu Nê", width: 640, height: 480 }
      },
      artisan: {
        name: "Chu Bân",
        slug: "chu-ban",
        summary: "Hơn 20 năm gắn bó với các dáng ấm Văn Lộ và Tây Thi cổ điển.",
        excerpt: "Nghệ nhân Chu Bân nổi tiếng với kỹ nghệ tạo hình cân đối và nắp ấm khít nước.",
        image: { url: `${imgBase}/teapot-3.webp`, alt: "Nghệ nhân Chu Bân", width: 200, height: 200 }
      },
      categories: [{ name: "Ấm tử sa", slug: "am-tu-sa" }],
      categoryBreadcrumb: [
        { name: "Trà cụ", slug: "tra-cu" },
        { name: "Ấm tử sa", slug: "am-tu-sa" }
      ],
      collections: [{ name: "Quà tặng cao cấp", slug: "qua-tang-cao-cap" }],
      attributes: [
        { code: "filter_type", name: "Kiểu lọc", optionCode: "hoa-mai", optionLabel: "Lọc hoa mai 9 lỗ", text: null, number: null, unit: null, boolean: null, dimensions: null, isVariantAxis: false }
      ],
      images: [
        { isCover: true, variantId: "11111111-1111-4111-8111-111111111101", image: { url: `${imgBase}/teapot-1.webp`, alt: "Ấm Văn Lộ Chu Nê 180ml", width: 800, height: 600 } },
        { isCover: false, variantId: "11111111-1111-4111-8111-111111111102", image: { url: `${imgBase}/teapot-2.webp`, alt: "Ấm Văn Lộ Chu Nê 245ml", width: 800, height: 600 } }
      ],
      variants: [
        {
          id: "11111111-1111-4111-8111-111111111101",
          sku: "ATS-CN-0001-180ML",
          name: "180ml",
          price: { effectivePriceVnd: 3500000, originalPriceVnd: 3800000 },
          saleEndsAt: "2026-12-31T16:59:59Z",
          availability: "in_stock",
          lowStock: true,
          attributes: [{ code: "capacity_ml", name: "Dung tích", optionCode: null, optionLabel: null, text: null, number: 180, unit: "ml", boolean: null, dimensions: null, isVariantAxis: true }]
        },
        {
          id: "11111111-1111-4111-8111-111111111102",
          sku: "ATS-CN-0001-245ML",
          name: "245ml",
          price: { effectivePriceVnd: 4200000, originalPriceVnd: null },
          saleEndsAt: null,
          availability: "in_stock",
          lowStock: false,
          attributes: [{ code: "capacity_ml", name: "Dung tích", optionCode: null, optionLabel: null, text: null, number: 245, unit: "ml", boolean: null, dimensions: null, isVariantAxis: true }]
        }
      ],
      relatedProducts: [{ name: "Chén Khải Tử Nê 120ml", slug: "chen-tra-tu-ne" }],
      relatedArticles: [
        {
          slug: "cach-khai-am-tu-sa",
          title: "Cách khai ấm tử sa đúng chuẩn cho người mới",
          excerpt: "Hướng dẫn chi tiết 4 bước làm sạch và khai ấm tử sa nguyên khoáng an toàn.",
          publishedAt: "2026-12-01T08:00:00Z",
          cover: { url: `${imgBase}/teapot-1.webp`, alt: "Khai ấm tử sa", width: 800, height: 600 }
        }
      ],
      seo: { title: "Ấm Văn Lộ Chu Nê", description: "Ấm tử sa chu nê thủ công", indexable: seoState.siteIndexable, manualNoindex: false, thinDescription: false, descriptionWordCount: 180, ogImage: null, canonicalUrl: null }
    });
    return;
  }

  if (pathname === "/api/v1/store/products/am-khong-anh-og-test") {
    sendJson(res, 200, {
      slug: "am-khong-anh-og-test",
      name: "Ấm Không Ảnh Kiểm Chứng OG",
      subtitle: "Kiểm chứng fallback sang /og khi sản phẩm chưa có ảnh",
      shortDescription: "Sản phẩm thử nghiệm chưa có ảnh bìa và chưa có ảnh OG riêng.",
      descriptionHtml: "<p>Sản phẩm dùng để kiểm chứng fallback og:image về route động /og khi không có ảnh bìa.</p>",
      careHtml: null,
      originNote: null,
      type: { name: "Ấm tử sa", slug: "am-tu-sa" },
      material: null,
      artisan: null,
      categories: [{ name: "Ấm tử sa", slug: "am-tu-sa" }],
      categoryBreadcrumb: [{ name: "Ấm tử sa", slug: "am-tu-sa" }],
      collections: [],
      attributes: [],
      images: [],
      variants: [
        {
          id: "11111111-1111-4111-8111-111111111198",
          sku: "ATS-NOIMG-01",
          name: "160ml",
          price: { effectivePriceVnd: 2800000, originalPriceVnd: null },
          saleEndsAt: null,
          availability: "in_stock",
          lowStock: false,
          attributes: []
        }
      ],
      relatedProducts: [],
      relatedArticles: [],
      seo: { title: "Ấm Không Ảnh Kiểm Chứng OG", description: "Fallback OG động", indexable: seoState.siteIndexable, manualNoindex: false, thinDescription: false, descriptionWordCount: 160, ogImage: null, canonicalUrl: null }
    });
    return;
  }

  // The second product is the one inside the article "gia-trong-the-nhung".
  const inArticle = pathname === "/api/v1/store/products/am-gia-ton-thu";
  if (inArticle || pathname === "/api/v1/store/products/am-cache-revalidate-test") {
    sendJson(res, 200, {
      slug: inArticle ? "am-gia-ton-thu" : "am-cache-revalidate-test",
      name: "Ấm Kiểm Chứng Cache",
      subtitle: "Sản phẩm kiểm thử tag revalidate",
      shortDescription: "Kiểm chứng cập nhật giá sau khi gọi /api/revalidate.",
      descriptionHtml: "<p>Sản phẩm dùng để kiểm chứng cache theo tag và revalidateTag tại P3-09.</p>",
      careHtml: null,
      originNote: null,
      type: { name: "Ấm tử sa", slug: "am-tu-sa" },
      material: {
        name: "Chu Nê",
        slug: "chu-ne",
        summary: "Đất chu nê nguyên khoáng giúp nâng hương trà ô long và thiết quan âm.",
        excerpt: "Chu Nê là dòng khoáng liệu quý của Nghi Hưng với tỷ lệ sắt cao, sau khi nung cho âm thanh thanh trong.",
        image: { url: `${imgBase}/teapot-1.webp`, alt: "Chất đất Chu Nê", width: 640, height: 480 }
      },
      artisan: {
        name: "Chu Bân",
        slug: "chu-ban",
        summary: "Hơn 20 năm gắn bó với các dáng ấm Văn Lộ và Tây Thi cổ điển.",
        excerpt: "Nghệ nhân Chu Bân nổi tiếng với kỹ nghệ tạo hình cân đối và nắp ấm khít nước.",
        image: { url: `${imgBase}/teapot-3.webp`, alt: "Nghệ nhân Chu Bân", width: 200, height: 200 }
      },
      categories: [{ name: "Ấm tử sa", slug: "am-tu-sa" }],
      categoryBreadcrumb: [{ name: "Ấm tử sa", slug: "am-tu-sa" }],
      collections: [],
      attributes: [],
      images: [
        { isCover: true, variantId: null, image: { url: `${imgBase}/teapot-1.webp`, alt: "Ấm Kiểm Chứng Cache", width: 800, height: 600 } },
        { isCover: false, variantId: null, image: { url: `${imgBase}/teapot-2.webp`, alt: "Ấm Kiểm Chứng Cache nhìn nghiêng", width: 800, height: 600 } },
        { isCover: false, variantId: null, image: { url: `${imgBase}/teapot-3.webp`, alt: "Ấm Kiểm Chứng Cache nhìn từ trên", width: 800, height: 600 } }
      ],
      variants: [
        {
          id: "11111111-1111-4111-8111-111111111199",
          sku: "ATS-CACHE-01",
          name: "180ml",
          price: inArticle
            ? { effectivePriceVnd: seoState.embeddedCardPriceVnd, originalPriceVnd: null }
            : { effectivePriceVnd: seoState.cacheProductPriceVnd, originalPriceVnd: 3000000 },
          saleEndsAt: "2026-12-31T16:59:59Z",
          availability: inArticle ? seoState.stockTestAvailability : "in_stock",
          lowStock: false,
          attributes: []
        }
      ],
      relatedProducts: [],
      relatedArticles: [],
      seo: { title: "Ấm Kiểm Chứng Cache", description: "Kiểm chứng cache theo tag", indexable: seoState.siteIndexable, manualNoindex: false, thinDescription: false, descriptionWordCount: 180, ogImage: null, canonicalUrl: null }
    });
    return;
  }

  if (pathname === "/api/v1/store/products/am-doc-ban-chu-ban") {
    sendJson(res, 200, {
      slug: "am-doc-ban-chu-ban",
      name: "Ấm Tây Thi Độc Bản Chu Bân",
      subtitle: "Tác phẩm độc bản duy nhất",
      shortDescription: "Ấm Tây Thi độc bản đã có chủ sở hữu.",
      descriptionHtml: "<p>Tác phẩm độc bản dáng Tây Thi được nghệ nhân Chu Bân hoàn thiện trong mùa thu.</p>",
      careHtml: null,
      originNote: "Nghi Hưng",
      type: { name: "Ấm tử sa", slug: "am-tu-sa" },
      material: {
        name: "Chu Nê",
        slug: "chu-ne",
        summary: "Đất chu nê nguyên khoáng giúp nâng hương trà ô long và thiết quan âm.",
        excerpt: "Chu Nê là dòng khoáng liệu quý của Nghi Hưng với tỷ lệ sắt cao, sau khi nung cho âm thanh thanh trong.",
        image: { url: `${imgBase}/teapot-1.webp`, alt: "Chất đất Chu Nê", width: 640, height: 480 }
      },
      artisan: {
        name: "Chu Bân",
        slug: "chu-ban",
        summary: "Hơn 20 năm gắn bó với các dáng ấm Văn Lộ và Tây Thi cổ điển.",
        excerpt: "Nghệ nhân Chu Bân nổi tiếng với kỹ nghệ tạo hình cân đối và nắp ấm khít nước.",
        image: { url: `${imgBase}/teapot-3.webp`, alt: "Nghệ nhân Chu Bân", width: 200, height: 200 }
      },
      categories: [{ name: "Ấm tử sa", slug: "am-tu-sa" }],
      categoryBreadcrumb: [
        { name: "Trà cụ", slug: "tra-cu" },
        { name: "Ấm tử sa", slug: "am-tu-sa" }
      ],
      collections: [],
      attributes: [],
      images: [
        { isCover: true, variantId: null, image: { url: `${imgBase}/teapot-3.webp`, alt: "Ấm Tây Thi Độc Bản Chu Bân", width: 800, height: 600 } }
      ],
      variants: [
        {
          id: "11111111-1111-4111-8111-111111111103",
          sku: "ATS-CN-0002",
          name: "160ml Độc bản",
          price: { effectivePriceVnd: 8500000, originalPriceVnd: null },
          saleEndsAt: null,
          availability: "sold",
          lowStock: false,
          attributes: []
        }
      ],
      relatedProducts: [],
      relatedArticles: [],
      seo: { title: "Ấm Tây Thi Độc Bản", description: "Tác phẩm độc bản", indexable: seoState.siteIndexable, manualNoindex: false, thinDescription: false, descriptionWordCount: 160, ogImage: null, canonicalUrl: null }
    });
    return;
  }

  if (pathname === "/api/v1/store/products/am-doc-ban-vong-doi") {
    if (seoState.soldUniqueLifecycleArchived) {
      sendJson(res, 404, { code: "not_found", status: 404 });
      return;
    }
    sendJson(res, 200, {
      slug: "am-doc-ban-vong-doi",
      name: "Ấm Thạch Biều Độc Bản Chu Bân",
      subtitle: "Tác phẩm độc bản kiểm chứng vòng đời 180 ngày",
      shortDescription: "Ấm Thạch Biều độc bản đất chu nê đã bán, giữ 180 ngày trước khi lưu trữ 301.",
      descriptionHtml: "<p>Tác phẩm độc bản dáng Thạch Biều được nghệ nhân Chu Bân hoàn thiện thủ công từ đất chu nê nguyên khoáng, kiểm chứng trọn vòng đời SEO sau khi bán.</p>",
      careHtml: null,
      originNote: "Nghi Hưng",
      type: { name: "Ấm tử sa", slug: "am_tu_sa" },
      material: { name: "Chu Nê", slug: "chu-ne" },
      artisan: { name: "Chu Bân", slug: "chu-ban" },
      categories: [{ name: "Ấm tử sa", slug: "am-tu-sa" }],
      categoryBreadcrumb: [
        { name: "Trà cụ", slug: "tra-cu" },
        { name: "Ấm tử sa", slug: "am-tu-sa" }
      ],
      collections: [],
      attributes: [],
      images: [
        { isCover: true, variantId: null, image: { url: `${imgBase}/teapot-3.webp`, alt: "Ấm Thạch Biều Độc Bản Chu Bân", width: 800, height: 600 } }
      ],
      variants: [
        {
          id: "11111111-1111-4111-8111-111111111188",
          sku: "ATS-CN-0180",
          name: "170ml Độc bản",
          price: { effectivePriceVnd: 9200000, originalPriceVnd: null },
          saleEndsAt: null,
          availability: "sold",
          lowStock: false,
          attributes: []
        }
      ],
      relatedProducts: [],
      relatedArticles: [],
      seo: { title: "Ấm Thạch Biều Độc Bản", description: "Tác phẩm độc bản đã bán", indexable: seoState.siteIndexable, manualNoindex: false, thinDescription: false, descriptionWordCount: 165, ogImage: null, canonicalUrl: null }
    });
    return;
  }

  if (pathname === "/api/v1/store/products/am-doc-ban-fallback-chat-lieu") {
    sendJson(res, 200, {
      slug: "am-doc-ban-fallback-chat-lieu",
      name: "Ấm Độc Bản Nghệ Nhân Ít Tác Phẩm",
      subtitle: "Kiểm chứng bù khối tác phẩm tương tự theo chất liệu",
      shortDescription: "Nghệ nhân chưa có tác phẩm khác còn hàng -> tự bù tác phẩm cùng chất liệu Chu Nê.",
      descriptionHtml: "<p>Tác phẩm độc bản của nghệ nhân mới, kiểm chứng thứ tự ưu tiên cùng nghệ nhân rồi đến cùng chất liệu và cùng loại.</p>",
      careHtml: null,
      originNote: null,
      type: { name: "Ấm tử sa", slug: "am_tu_sa" },
      material: { name: "Chu Nê", slug: "chu-ne" },
      artisan: { name: "Nghệ Nhân Đơn Lẻ", slug: "nghe-nhan-khong-con-hang" },
      categories: [{ name: "Ấm tử sa", slug: "am-tu-sa" }],
      categoryBreadcrumb: [{ name: "Ấm tử sa", slug: "am-tu-sa" }],
      collections: [],
      attributes: [],
      images: [
        { isCover: true, variantId: null, image: { url: `${imgBase}/teapot-3.webp`, alt: "Ấm Độc Bản Fallback", width: 800, height: 600 } }
      ],
      variants: [
        {
          id: "11111111-1111-4111-8111-111111111189",
          sku: "ATS-CN-0181",
          name: "150ml Độc bản",
          price: { effectivePriceVnd: 6800000, originalPriceVnd: null },
          saleEndsAt: null,
          availability: "sold",
          lowStock: false,
          attributes: []
        }
      ],
      relatedProducts: [],
      relatedArticles: [],
      seo: { title: "Ấm Độc Bản Fallback", description: "Kiểm chứng bù tác phẩm tương tự", indexable: seoState.siteIndexable, manualNoindex: false, thinDescription: false, descriptionWordCount: 160, ogImage: null, canonicalUrl: null }
    });
    return;
  }

  if (pathname === "/api/v1/store/products/upstream-503-test") {
    sendJson(res, 503, { code: "service_unavailable", status: 503 });
    return;
  }

  if (pathname.startsWith("/api/v1/store/products/")) {
    sendJson(res, 404, { code: "not_found", status: 404 });
    return;
  }

  // Empty categories for the outage tests: opened before the outage, not opened, and one whose product read fails.
  if (/^\/api\/v1\/store\/categories\/gian-doan-(da-mo|chua-mo)$|^\/api\/v1\/store\/categories\/hang-tam-loi$/.test(pathname)) {
    sendJson(res, 200, {
      slug: pathname.split("/").pop(),
      name: "Danh mục thử gián đoạn",
      summary: null,
      descriptionHtml: null,
      bodyHtml: null,
      image: null,
      kind: null,
      ancestors: [],
      relatedArticles: [],
      seo: { title: null, description: null, indexable: seoState.siteIndexable }
    });
    return;
  }

  if (pathname === "/api/v1/store/categories/am-tu-sa") {
    sendJson(res, 200, {
      slug: "am-tu-sa",
      name: "Ấm tử sa",
      summary: "Tuyển chọn ấm tử sa Nghi Hưng nguyên khoáng.",
      descriptionHtml: "<p>Khám phá các dòng ấm tử sa chu nê, tử nê và đoạn nê tuyển chọn tại Trà Tâm Giao.</p>",
      bodyHtml: "<h2>Hướng dẫn chọn ấm tử sa</h2><p>Chọn dung tích theo số người thưởng trà và chất đất theo dòng trà yêu thích.</p>",
      image: { url: `${imgBase}/teapot-1.webp`, alt: "Ấm tử sa Chu Nê trên bàn trà", width: 800, height: 600 },
      kind: null,
      ancestors: [{ name: "Trà cụ", slug: "tra-cu" }],
      relatedArticles: [
        {
          slug: "cach-khai-am-tu-sa",
          title: "Cách khai ấm tử sa đúng chuẩn cho người mới",
          excerpt: "Hướng dẫn chi tiết 4 bước làm sạch và khai ấm tử sa nguyên khoáng an toàn.",
          publishedAt: "2026-12-01T08:00:00Z",
          cover: null
        }
      ],
      seo: { title: "Ấm tử sa", description: "Ấm tử sa nguyên khoáng", indexable: seoState.siteIndexable }
    });
    return;
  }

  if (pathname === "/api/v1/store/collections/qua-tang-cao-cap") {
    sendJson(res, 200, {
      slug: "qua-tang-cao-cap",
      name: "Quà tặng cao cấp",
      summary: "Bộ trà cụ biếu tặng sang trọng và tinh tế.",
      descriptionHtml: "<p>Quà tặng trà cụ kèm hộp gỗ chỉn chu.</p>",
      bodyHtml: null,
      image: { url: `${imgBase}/teapot-2.webp`, alt: "Hộp quà ấm tử sa", width: 800, height: 600 },
      kind: null,
      ancestors: [],
      relatedArticles: [],
      seo: { title: "Quà tặng cao cấp", description: "Bộ quà tặng trà cụ", indexable: seoState.siteIndexable }
    });
    return;
  }

  if (pathname === "/api/v1/store/materials") {
    sendJson(res, 200, [
      { slug: "chu-ne", name: "Chu Nê", summary: "Chất đất sắc đỏ son, độ co ngót cao, giữ hương trà xuất sắc.", image: { url: `${imgBase}/teapot-1.webp`, alt: "Chu Nê", width: 640, height: 480 } },
      { slug: "tu-ne", name: "Tử Nê", summary: "Chất đất truyền thống ôn hòa, phù hợp nhiều dòng trà.", image: { url: `${imgBase}/teapot-2.webp`, alt: "Tử Nê", width: 640, height: 480 } }
    ]);
    return;
  }

  if (pathname === "/api/v1/store/materials/chu-ne") {
    sendJson(res, 200, {
      slug: "chu-ne",
      name: "Chu Nê",
      summary: "Đất chu nê nguyên khoáng giúp nâng hương trà ô long và thiết quan âm.",
      descriptionHtml: "<p>Chu Nê là dòng khoáng liệu quý của Nghi Hưng với tỷ lệ sắt cao, sau khi nung cho âm thanh thanh trong và bề mặt óng mịn theo thời gian dưỡng ấm.</p>",
      bodyHtml: null,
      image: { url: `${imgBase}/teapot-1.webp`, alt: "Chất đất Chu Nê", width: 640, height: 480 },
      kind: "clay",
      ancestors: [],
      relatedArticles: [
        {
          slug: "cach-khai-am-tu-sa",
          title: "Cách khai ấm tử sa đúng chuẩn cho người mới",
          excerpt: "Hướng dẫn chi tiết 4 bước làm sạch và khai ấm tử sa nguyên khoáng an toàn.",
          publishedAt: "2026-12-01T08:00:00Z",
          cover: null
        }
      ],
      seo: { title: "Chu Nê", description: "Tìm hiểu chất đất Chu Nê", indexable: seoState.siteIndexable }
    });
    return;
  }

  if (pathname === "/api/v1/store/artisans") {
    sendJson(res, 200, [
      { slug: "chu-ban", name: "Chu Bân", summary: "Nghệ nhân chế tác ấm dáng cổ truyền Nghi Hưng.", image: { url: `${imgBase}/teapot-3.webp`, alt: "Nghệ nhân Chu Bân", width: 200, height: 200 } }
    ]);
    return;
  }

  if (pathname === "/api/v1/store/artisans/chu-ban") {
    sendJson(res, 200, {
      slug: "chu-ban",
      name: "Chu Bân",
      summary: "Hơn 20 năm gắn bó với các dáng ấm Văn Lộ và Tây Thi cổ điển.",
      descriptionHtml: "<p>Nghệ nhân Chu Bân nổi tiếng với kỹ nghệ tạo hình cân đối và nắp ấm khít nước.</p>",
      bodyHtml: null,
      image: { url: `${imgBase}/teapot-3.webp`, alt: "Nghệ nhân Chu Bân", width: 200, height: 200 },
      kind: null,
      ancestors: [],
      relatedArticles: [
        {
          slug: "cach-khai-am-tu-sa",
          title: "Cách khai ấm tử sa đúng chuẩn cho người mới",
          excerpt: "Hướng dẫn chi tiết 4 bước làm sạch và khai ấm tử sa nguyên khoáng an toàn.",
          publishedAt: "2026-12-01T08:00:00Z",
          cover: null
        }
      ],
      seo: { title: "Nghệ nhân Chu Bân", description: "Hồ sơ nghệ nhân Chu Bân", indexable: seoState.siteIndexable }
    });
    return;
  }

  if (pathname === "/api/v1/store/landing-pages") {
    const fourReady = seoState.topicFourProducts;
    sendJson(res, 200, {
      items: [
        {
          slug: "am-tu-sa-chu-ne",
          title: "Ấm tử sa chu nê",
          h1: "Ấm tử sa chu nê nguyên khoáng",
          cover: null,
          indexable: seoState.siteIndexable,
          robotsNoindex: false,
          matchingProductCount: 4,
          belowMinimumProducts: false
        },
        {
          slug: "am-tu-sa-it-sp",
          title: "Ấm tử sa sưu tầm",
          h1: "Ấm tử sa sưu tầm giới hạn",
          cover: null,
          indexable: seoState.siteIndexable && fourReady,
          robotsNoindex: false,
          matchingProductCount: fourReady ? 4 : 3,
          belowMinimumProducts: !fourReady
        }
      ],
      page: 1,
      pageSize: 12,
      totalItems: 2
    });
    return;
  }

  if (pathname === "/api/v1/store/landing-pages/am-tu-sa-chu-ne") {
    sendJson(res, 200, {
      slug: "am-tu-sa-chu-ne",
      title: "Ấm tử sa chu nê",
      h1: "Ấm tử sa chu nê nguyên khoáng",
      introHtml: "<p>Tuyển tập các mẫu ấm tử sa chu nê phù hợp pha trà ô long và thiết quan âm.</p>",
      bodyHtml: "<p>Lưu ý chọn dung tích 150–200ml cho bàn trà 2–4 người.</p>",
      cover: null,
      indexable: seoState.siteIndexable,
      robotsNoindex: false,
      matchingProductCount: 4,
      belowMinimumProducts: false,
      updatedAt: "2026-12-01T00:00:00Z",
      seo: { title: "Ấm tử sa chu nê", description: "Tuyển tập ấm chu nê", indexable: seoState.siteIndexable }
    });
    return;
  }

  if (pathname === "/api/v1/store/landing-pages/am-tu-sa-it-sp") {
    const fourReady = seoState.topicFourProducts;
    sendJson(res, 200, {
      slug: "am-tu-sa-it-sp",
      title: "Ấm tử sa sưu tầm",
      h1: "Ấm tử sa sưu tầm giới hạn",
      introHtml: "<p>Tuyển tập các mẫu ấm tử sa sưu tầm hiếm có tại Trà Tâm Giao.</p>",
      bodyHtml: null,
      cover: null,
      indexable: seoState.siteIndexable && fourReady,
      robotsNoindex: false,
      matchingProductCount: fourReady ? 4 : 3,
      belowMinimumProducts: !fourReady,
      updatedAt: "2026-12-01T00:00:00Z",
      seo: { title: "Ấm tử sa sưu tầm", description: "Tuyển tập ấm sưu tầm", indexable: seoState.siteIndexable && fourReady }
    });
    return;
  }

  if (pathname === "/api/v1/store/articles") {
    const categoryParam = url.searchParams.get("category")?.replace(/-loi-mot-lan$/, "") ?? null;
    const sampleArticle = {
      slug: "cach-khai-am-tu-sa",
      title: "Cách khai ấm tử sa đúng chuẩn cho người mới",
      excerpt: "Hướng dẫn chi tiết 4 bước làm sạch và khai ấm tử sa nguyên khoáng an toàn.",
      publishedAt: "2026-12-01T08:00:00Z",
      category: { name: "Kinh nghiệm dùng ấm", slug: "kinh-nghiem-dung-am" },
      author: { name: "Minh Trà", slug: "minh-tra" }
    };
    if (categoryParam !== null) {
      if (categoryParam.length === 0 || categoryParam.length > 80 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(categoryParam)) {
        sendJson(res, 400, { code: "validation_failed", status: 400 });
        return;
      }
      if (categoryParam === "kinh-nghiem-dung-am") {
        sendJson(res, 200, {
          items: [sampleArticle],
          page: 1,
          pageSize: 12,
          totalItems: 1,
          category: {
            slug: "kinh-nghiem-dung-am",
            name: "Kinh nghiệm dùng ấm",
            description: "Chia sẻ kinh nghiệm khai ấm, dưỡng ấm và bảo quản ấm tử sa."
          }
        });
        return;
      }
      if (categoryParam === "chuyen-muc-trong") {
        sendJson(res, 200, {
          items: [],
          page: 1,
          pageSize: 12,
          totalItems: 0,
          category: {
            slug: "chuyen-muc-trong",
            name: "Chuyên mục trống",
            description: "Chuyên mục hợp lệ hiện chưa có bài viết nào."
          }
        });
        return;
      }
      sendJson(res, 404, { code: "not_found", status: 404 });
      return;
    }

    sendJson(res, 200, {
      items: [sampleArticle],
      page: 1,
      pageSize: 12,
      totalItems: 1,
      category: null
    });
    return;
  }

  if (pathname === "/api/v1/store/articles/gia-trong-the-nhung") {
    sendJson(res, 200, {
      article: {
        slug: "gia-trong-the-nhung",
        title: "Bài có thẻ sản phẩm",
        excerpt: null,
        publishedAt: "2026-12-01T08:00:00Z",
        category: null,
        author: { name: "Minh Trà", slug: "minh-tra" }
      },
      coverUrl: null,
      coverAlt: null,
      ogUrl: null,
      canonicalUrl: null,
      seoTitle: null,
      seoDescription: null,
      robotsNoindex: true,
      indexable: false,
      updatedAt: "2026-12-02T08:00:00Z",
      parts: [{ html: null, productId: "22222222-2222-4222-8222-222222222201" }],
      embeddedProducts: [
        {
          productId: "22222222-2222-4222-8222-222222222201",
          slug: "am-gia-ton-thu",
          name: "Ấm Giá Tồn Thử",
          subtitle: null,
          price: { effectivePriceVnd: seoState.embeddedCardPriceVnd, originalPriceVnd: null },
          availability: "in_stock",
          lowStock: false,
          cover: { url: `${imgBase}/teapot-1.webp`, alt: "Ấm Văn Lộ Chu Nê", width: 640, height: 480 }
        }
      ]
    });
    return;
  }

  if (pathname === "/api/v1/store/articles/cach-khai-am-tu-sa") {
    sendJson(res, 200, {
      article: {
        slug: "cach-khai-am-tu-sa",
        title: "Cách khai ấm tử sa đúng chuẩn cho người mới",
        excerpt: "Hướng dẫn 4 bước khai ấm tử sa nguyên khoáng.",
        publishedAt: "2026-12-01T08:00:00Z",
        category: { name: "Kinh nghiệm dùng ấm", slug: "kinh-nghiem-dung-am" },
        author: { name: "Minh Trà", slug: "minh-tra" }
      },
      coverUrl: `${imgBase}/teapot-1.webp`,
      coverAlt: "Khai ấm tử sa",
      ogUrl: null,
      canonicalUrl: null,
      seoTitle: "Cách khai ấm tử sa đúng chuẩn",
      seoDescription: "Hướng dẫn khai ấm tử sa nguyên khoáng.",
      robotsNoindex: false,
      indexable: seoState.siteIndexable,
      updatedAt: "2026-12-02T08:00:00Z",
      parts: [
        { html: "<p>Trước khi pha trà lần đầu, bạn nên tráng ấm bằng nước sôi sạch để loại bỏ bụi khoáng còn sót lại từ lò nung.</p>", productId: null },
        { html: null, productId: "22222222-2222-4222-8222-222222222201" },
        { html: null, productId: "22222222-2222-4222-8222-222222222299" }
      ],
      embeddedProducts: [
        {
          productId: "22222222-2222-4222-8222-222222222201",
          slug: "am-van-lo-chu-ne",
          name: "Ấm Văn Lộ Chu Nê",
          subtitle: "Chế tác thủ công bởi nghệ nhân Chu Bân",
          price: { effectivePriceVnd: 3500000, originalPriceVnd: 3800000 },
          availability: "in_stock",
          lowStock: true,
          cover: { url: `${imgBase}/teapot-1.webp`, alt: "Ấm Văn Lộ Chu Nê", width: 640, height: 480 }
        }
      ]
    });
    return;
  }

  if (pathname === "/api/v1/store/authors/minh-tra") {
    sendJson(res, 200, {
      slug: "minh-tra",
      name: "Minh Trà",
      jobTitle: "Biên tập viên trà cụ",
      bioHtml: "<p>Người nghiên cứu chất đất tử sa và trà cổ thụ Việt Nam tại Trà Tâm Giao.</p>",
      avatar: { url: `${imgBase}/teapot-3.webp`, alt: "Minh Trà", width: 120, height: 120 },
      updatedAt: "2026-12-01T00:00:00Z",
      articles: {
        items: [
          {
            slug: "cach-khai-am-tu-sa",
            title: "Cách khai ấm tử sa đúng chuẩn cho người mới",
            excerpt: "Hướng dẫn 4 bước khai ấm tử sa nguyên khoáng.",
            publishedAt: "2026-12-01T08:00:00Z",
            category: { name: "Kinh nghiệm dùng ấm", slug: "kinh-nghiem-dung-am" },
            author: { name: "Minh Trà", slug: "minh-tra" }
          }
        ],
        page: 1,
        pageSize: 12,
        totalItems: 1
      }
    });
    return;
  }

  if (pathname === "/api/v1/store/pages/chinh-sach-doi-tra") {
    sendJson(res, 200, {
      slug: "chinh-sach-doi-tra",
      title: "Chính sách đổi trả & bảo hành vận chuyển",
      kind: "policy",
      contentHtml: "<p>Trà Tâm Giao hỗ trợ đổi mới hoặc hoàn tiền trong 7 ngày nếu trà cụ bị vỡ, nứt hoặc lỗi do vận chuyển có video mở hộp.</p>",
      seoTitle: "Chính sách đổi trả",
      seoDescription: "Chính sách đổi trả tại Trà Tâm Giao",
      updatedAt: "2026-12-01T00:00:00Z"
    });
    return;
  }

  if (pathname === "/api/v1/store/pages/cau-hoi-thuong-gap") {
    sendJson(res, 200, {
      slug: "cau-hoi-thuong-gap",
      title: "Câu hỏi thường gặp",
      kind: "custom",
      contentHtml:
        "<h2>Giao hàng</h2><h3>Phí giao hàng bao nhiêu?</h3><p>Đơn từ 1.000.000 đồng: miễn phí.</p><h2>Đổi hàng</h2><h3>Báo lỗi trong bao lâu?</h3><p>Trong vòng 7 ngày.</p>",
      seoTitle: "Câu hỏi thường gặp",
      seoDescription: "Giải đáp khi mua ấm tử sa",
      updatedAt: "2026-12-01T00:00:00Z"
    });
    return;
  }

  if (pathname === "/api/v1/store/provinces") {
    sendJson(res, 200, {
      items: [
        { code: "01", name: "Thành phố Hà Nội", sortOrder: 1 },
        { code: "79", name: "Thành phố Hồ Chí Minh", sortOrder: 2 }
      ]
    });
    return;
  }

  if (pathname === "/api/v1/store/provinces/01/wards") {
    sendJson(res, 200, {
      provinceCode: "01",
      provinceName: "Thành phố Hà Nội",
      items: [{ code: "00001", name: "Phường Láng Hạ", provinceCode: "01" }]
    });
    return;
  }

  if (pathname === "/api/v1/store/provinces/79/wards") {
    sendJson(res, 200, {
      provinceCode: "79",
      provinceName: "Thành phố Hồ Chí Minh",
      items: [{ code: "26734", name: "Phường Bến Nghé", provinceCode: "79" }]
    });
    return;
  }

  // Cart endpoints
  let cartId = cookies.tp_cart;
  const setCookieHeaders: Record<string, string> = {};
  if (!cartId) {
    cartId = crypto.randomUUID();
    setCookieHeaders["Set-Cookie"] = `tp_cart=${cartId}; Path=/; HttpOnly; SameSite=Lax`;
  }

  if (pathname === "/api/v1/store/cart" && method === "GET") {
    sendJson(res, 200, buildCartResponse(cartId), setCookieHeaders);
    return;
  }

  if (pathname === "/api/v1/store/cart" && method === "DELETE") {
    carts.delete(cartId);
    res.writeHead(204, { "Cache-Control": "no-store", ...setCookieHeaders });
    res.end();
    return;
  }

  if (pathname.startsWith("/api/v1/store/cart/items/") && method === "PUT") {
    const variantId = decodeURIComponent(pathname.slice("/api/v1/store/cart/items/".length));
    const body = await readJsonBody(req);
    const qty = Number(body.quantity ?? 0);
    const current = carts.get(cartId) ?? [];
    const next = current.filter((x) => x.variantId !== variantId);
    if (qty > 0 && VARIANTS[variantId]) {
      next.push({ variantId, quantity: Math.min(qty, stockCap(cartId, variantId)) });
    }
    carts.set(cartId, next);
    const view = buildCartResponse(cartId);
    if (qty > stockCap(cartId, variantId)) {
      view.warnings.push({
        code: "quantity_adjusted",
        variantId,
        message: "Số lượng đã được điều chỉnh về mức tối đa có thể mua."
      });
    }
    sendJson(res, 200, view, setCookieHeaders);
    return;
  }

  if (pathname === "/api/v1/store/checkout/quote" && method === "POST") {
    const body = await readJsonBody(req);
    if (body.discountCode && body.referralCode) {
      sendJson(res, 400, { code: "validation_failed", detail: "Chỉ dùng tối đa 1 mã.", status: 400 });
      return;
    }
    const cart = buildCartResponse(cartId);
    let discountVnd = 0;
    let discountLabel: string | null = null;
    if (body.referralCode) {
      const code = String(body.referralCode).trim().toUpperCase();
      if (code === "REF234") {
        if (cart.merchandiseVnd < 500000) {
          sendJson(res, 422, { code: "referral_min_order", status: 422 });
          return;
        }
        discountVnd = 100000;
        discountLabel = `Mã giới thiệu ${code}`;
      } else {
        sendJson(res, 422, { code: "referral_not_found", status: 422 });
        return;
      }
    }
    const afterDiscount = Math.max(0, cart.merchandiseVnd - discountVnd);
    const shippingFeeVnd = afterDiscount >= 2000000 ? 0 : 35000;
    sendJson(res, 200, {
      lines: cart.items.map((i) => ({
        variantId: i.variantId,
        productSlug: i.productSlug,
        productName: i.productName,
        sku: i.sku,
        variantName: i.variantName,
        image: i.image,
        isUniquePiece: i.isUniquePiece,
        quantity: i.quantity,
        listPriceVnd: i.listPriceVnd,
        unitPriceVnd: i.unitPriceVnd,
        priceSource: i.unitPriceVnd < i.listPriceVnd ? "sale" : "list",
        lineTotalVnd: i.lineTotalVnd,
        isAvailable: i.isAvailable,
        unavailableReason: i.unavailableReason
      })),
      merchandiseVnd: cart.merchandiseVnd,
      discountVnd,
      discountLabel,
      shippingFeeVnd,
      totalVnd: afterDiscount + shippingFeeVnd,
      hasUnavailableItems: cart.hasUnavailableItems,
      warnings: cart.warnings
    });
    return;
  }

  if (pathname === "/api/v1/store/checkout/orders" && method === "POST") {
    const idemKey = req.headers["idempotency-key"];
    if (!idemKey || typeof idemKey !== "string") {
      sendJson(res, 400, { code: "validation_failed", detail: "Missing Idempotency-Key", status: 400 });
      return;
    }
    // Like the real API: a known key repeats its answer, replay-only never creates an order.
    const receipt = orderReceipts.get(idemKey);
    if (receipt) {
      sendJson(res, 201, receipt);
      return;
    }
    if (req.headers["idempotency-mode"] === "replay-only") {
      sendJson(res, 409, { code: "idempotency_reconciliation_required", status: 409 });
      return;
    }
    const body = await readJsonBody(req);
    // Like the real API: an order is checked against the saved quantities, not the lowered ones of the quote.
    const short = (carts.get(cartId) ?? []).filter((line) => line.quantity > stockCap(cartId, line.variantId));
    if (short.length > 0) {
      const items = short.map((line) => ({
        variantId: line.variantId,
        sku: VARIANTS[line.variantId].sku,
        available: stockCap(cartId, line.variantId)
      }));
      sendJson(res, 409, { code: "out_of_stock", status: 409, data: { ...items[0], items } });
      return;
    }
    const cart = buildCartResponse(cartId);
    const baseShipping = cart.merchandiseVnd >= 2000000 ? 0 : 35000;
    const simulatedIncrease = body.customerNote === "SIMULATE_PRICE_CHANGE" ? 100000 : 0;
    const serverTotal = cart.merchandiseVnd + baseShipping + simulatedIncrease;
    const expectedTotal = Number(body.expectedTotalVnd ?? 0);

    if (expectedTotal !== serverTotal) {
      sendJson(res, 409, {
        code: "price_changed",
        status: 409,
        data: {
          expectedTotalVnd: expectedTotal,
          quote: {
            lines: cart.items.map((i) => ({
              variantId: i.variantId,
              productSlug: i.productSlug,
              productName: i.productName,
              sku: i.sku,
              variantName: i.variantName,
              image: i.image,
              isUniquePiece: i.isUniquePiece,
              quantity: i.quantity,
              listPriceVnd: i.listPriceVnd,
              unitPriceVnd: i.unitPriceVnd + simulatedIncrease,
              priceSource: "list",
              lineTotalVnd: i.lineTotalVnd + simulatedIncrease,
              isAvailable: true,
              unavailableReason: null
            })),
            merchandiseVnd: cart.merchandiseVnd + simulatedIncrease,
            discountVnd: 0,
            discountLabel: null,
            shippingFeeVnd: baseShipping,
            totalVnd: serverTotal,
            hasUnavailableItems: false,
            warnings: []
          }
        }
      });
      return;
    }

    orderCounter += 1;
    const orderCode = `TH261205-${String(orderCounter).padStart(4, "0")}`;
    const paymentMethod = String(body.paymentMethod ?? "bank_transfer");
    const contact = (body.contact ?? {}) as Record<string, string>;
    const shipping = (body.shipping ?? {}) as Record<string, string>;
    const paymentInstructions =
      paymentMethod === "bank_transfer"
        ? {
            bankName: "Vietcombank",
            accountNumber: "0123456789",
            accountName: "TRA HIEN TEA",
            amountVnd: serverTotal,
            transferContent: orderCode,
            vietQrPayload: `00020101021238570010A00000072701270006970436011001234567890208QRIBFTTA53037045407${serverTotal}5802VN62170813${orderCode}6304ABCD`,
            dueAt: "2026-12-06T15:00:00Z"
          }
        : null;

    orders.set(orderCode, {
      orderCode,
      status: "pending",
      statusLabel: paymentMethod === "bank_transfer" ? "Chờ thanh toán" : "Chờ xác nhận",
      paymentMethod,
      paymentStatus: "unpaid",
      subtotalVnd: cart.merchandiseVnd + simulatedIncrease,
      discountVnd: 0,
      shippingFeeVnd: baseShipping,
      totalVnd: serverTotal,
      paidVnd: 0,
      remainingVnd: serverTotal,
      canCancel: true,
      placedAt: new Date().toISOString(),
      contactName: contact.name ?? "Khách",
      contactPhone: contact.phone ?? "+84912345678",
      receiverName: shipping.receiverName ?? contact.name ?? "Khách",
      receiverPhone: shipping.receiverPhone ?? contact.phone ?? "+84912345678",
      provinceName: shipping.provinceCode === "79" ? "Thành phố Hồ Chí Minh" : "Thành phố Hà Nội",
      wardName: shipping.wardCode === "26734" ? "Phường Bến Nghé" : "Phường Láng Hạ",
      addressLine: shipping.addressLine ?? "123 Đường Láng",
      lines: cart.items.map((i) => ({
        sku: i.sku,
        productName: i.productName,
        variantName: i.variantName,
        quantity: i.quantity,
        unitPriceVnd: i.unitPriceVnd,
        lineTotalVnd: i.lineTotalVnd
      })),
      paymentInstructions
    });
    carts.delete(cartId);

    const created = { orderCode, status: "pending", totalVnd: serverTotal, paymentMethod, paymentInstructions };
    orderReceipts.set(idemKey, created);
    sendJson(res, 201, created);
    return;
  }

  if (pathname === "/api/v1/store/orders/lookup" && method === "POST") {
    const body = await readJsonBody(req);
    const o = orders.get(String(body.code ?? "").trim());
    const phoneDigits = String(body.phone ?? "").replace(/\D/g, "").slice(-9);
    if (!o || !o.contactPhone.replace(/\D/g, "").endsWith(phoneDigits)) {
      sendJson(res, 404, { code: "not_found", status: 404 });
      return;
    }
    sendJson(res, 200, buildLookupView(o));
    return;
  }

  if (pathname === "/api/v1/store/orders/lookup/cancel" && method === "POST") {
    const body = await readJsonBody(req);
    const o = orders.get(String(body.code ?? "").trim());
    if (!o || !o.canCancel) {
      sendJson(res, 409, { code: "invalid_status_transition", status: 409 });
      return;
    }
    o.status = "cancelled";
    o.statusLabel = "Đã hủy";
    o.canCancel = false;
    sendJson(res, 200, buildLookupView(o));
    return;
  }

  // Account auth & dashboard endpoints
  if (pathname === "/api/v1/account/auth/login" && method === "POST") {
    const body = await readJsonBody(req);
    const phone = String(body.phone ?? "");
    const password = String(body.password ?? "");
    // 0912345678: tự tạo hồ sơ, chưa xác minh · 0912345679: đã xác minh · 0912345670: số đã có hồ sơ, chưa xác minh.
    const suffix = /91234567([890])$/.exec(phone)?.[1];
    if (!suffix || password !== "Secret1234") {
      sendJson(res, 401, { code: "invalid_credentials", status: 401 });
      return;
    }
    const sid = crypto.randomUUID();
    sessions.set(sid, {
      profile: {
        accountId: "22222222-2222-4222-8222-222222222201",
        customerId: "33333333-3333-4333-8333-333333333301",
        customerCode: suffix === "0" ? null : "KH-0001",
        phoneE164: `+8491234567${suffix}`,
        fullName: suffix === "0" ? null : "Nguyễn Minh Trà",
        profileLocked: suffix === "0",
        email: "minhtra@example.com",
        emailVerifiedAt: null,
        phoneVerifiedAt: suffix === "9" ? "2026-12-02T00:00:00Z" : null,
        historyUnlockedAt: suffix === "9" ? "2026-12-02T00:00:00Z" : null,
        hasPassword: true,
        linkedProviders: [],
        createdAt: "2026-12-01T00:00:00Z",
        lastLoginAt: new Date().toISOString()
      },
      addresses: [],
      consents: {
        doNotContact: false,
        items: createInitialConsents()
      }
    });
    sendJson(
      res,
      200,
      { account: sessions.get(sid)!.profile, returnUrl: "/tai-khoan" },
      { "Set-Cookie": `tp_customer=${sid}; Path=/; HttpOnly; SameSite=Lax` }
    );
    return;
  }

  if (pathname === "/api/v1/account/auth/logout" && method === "POST") {
    if (cookies.tp_customer) sessions.delete(cookies.tp_customer);
    res.writeHead(204, {
      "Cache-Control": "no-store",
      "Set-Cookie": "tp_customer=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax"
    });
    res.end();
    return;
  }

  if (pathname === "/api/v1/account/auth/forgot-password" && method === "POST") {
    res.writeHead(202, { "Cache-Control": "no-store" });
    res.end();
    return;
  }

  const session = cookies.tp_customer ? sessions.get(cookies.tp_customer) : undefined;
  if (pathname.startsWith("/api/v1/account/")) {
    if (!session) {
      sendJson(res, 401, { code: "unauthenticated", status: 401 });
      return;
    }
    if (pathname === "/api/v1/account/profile" && method === "GET") {
      sendJson(res, 200, session.profile);
      return;
    }
    if (pathname === "/api/v1/account/profile" && method === "PATCH") {
      const body = await readJsonBody(req);
      if (session.profile.profileLocked && "fullName" in body) {
        sendJson(res, 403, { code: "phone_verification_required", status: 403 });
        return;
      }
      if (typeof body.fullName === "string") session.profile.fullName = body.fullName;
      session.profile.email = typeof body.email === "string" ? body.email : null;
      sendJson(res, 200, session.profile);
      return;
    }
    if (pathname === "/api/v1/account/addresses" && method === "GET") {
      sendJson(res, 200, session.addresses);
      return;
    }
    if (pathname === "/api/v1/account/addresses" && method === "POST") {
      const body = await readJsonBody(req);
      const created = {
        id: crypto.randomUUID(),
        label: typeof body.label === "string" ? body.label : null,
        receiverName: String(body.receiverName ?? ""),
        receiverPhone: String(body.receiverPhone ?? ""),
        provinceCode: String(body.provinceCode ?? "01"),
        provinceName: body.provinceCode === "79" ? "Thành phố Hồ Chí Minh" : "Thành phố Hà Nội",
        wardCode: String(body.wardCode ?? "00001"),
        wardName: body.wardCode === "26734" ? "Phường Bến Nghé" : "Phường Láng Hạ",
        wardNameText: null,
        addressLine: String(body.addressLine ?? ""),
        isDefault: Boolean(body.isDefault),
        isLocationActive: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      session.addresses.push(created);
      sendJson(res, 201, created);
      return;
    }
    if (pathname.startsWith("/api/v1/account/addresses/") && method === "DELETE") {
      const id = pathname.slice("/api/v1/account/addresses/".length);
      session.addresses = session.addresses.filter((a) => a.id !== id);
      res.writeHead(204, { "Cache-Control": "no-store" });
      res.end();
      return;
    }
    if (pathname === "/api/v1/account/orders" && method === "GET") {
      const query = url.searchParams;
      const page = Number(query.get("page") ?? 1);
      const pageSize = Number(query.get("pageSize") ?? 10);
      // Newest first, like the real API.
      const list = Array.from(orders.values()).reverse().map((o) => ({
        orderCode: o.orderCode,
        status: o.status,
        statusLabel: o.statusLabel,
        paymentMethod: o.paymentMethod,
        paymentStatus: o.paymentStatus,
        totalVnd: o.totalVnd,
        itemCount: o.lines.length,
        canCancel: o.canCancel,
        placedAt: o.placedAt,
        paymentDueAt: o.paymentInstructions?.dueAt ?? null
      }));
      sendJson(res, 200, { items: list.slice((page - 1) * pageSize, page * pageSize), page, pageSize, totalItems: list.length });
      return;
    }
    const accountOrder = /^\/api\/v1\/account\/orders\/([^/]+)(\/cancel)?$/.exec(pathname);
    if (accountOrder && method === (accountOrder[2] ? "POST" : "GET")) {
      const o = orders.get(decodeURIComponent(accountOrder[1]));
      if (!o) {
        sendJson(res, 404, { code: "not_found", status: 404 });
        return;
      }
      if (accountOrder[2]) {
        if (!o.canCancel) {
          sendJson(res, 409, { code: "invalid_status_transition", status: 409 });
          return;
        }
        o.status = "cancelled";
        o.statusLabel = "Đã hủy";
        o.canCancel = false;
      }
      sendJson(res, 200, {
        ...buildLookupView(o),
        contactName: o.contactName,
        contactPhone: o.contactPhone,
        shipping: {
          receiverName: o.receiverName,
          receiverPhone: o.receiverPhone,
          provinceName: o.provinceName,
          wardName: o.wardName,
          addressLine: "88 Phố Huế"
        }
      });
      return;
    }
    if (
      (pathname === "/api/v1/account/referral" && !session.profile.historyUnlockedAt) ||
      (pathname === "/api/v1/account/consents" && session.profile.profileLocked)
    ) {
      sendJson(res, 403, { code: "phone_verification_required", status: 403 });
      return;
    }
    if (pathname === "/api/v1/account/referral" && method === "GET") {
      sendJson(res, 200, {
        referralCode: "REF234",
        isCodeActive: true,
        codeCreatedAt: "2026-12-01T08:00:00Z",
        welcomeDiscountVnd: 100000,
        welcomeMinOrderVnd: 500000,
        qualifyAfterDays: 7,
        maxRewardsPerYear: 20,
        rewardedThisYearCount: 2,
        summary: {
          totalReferrals: 3,
          pendingCount: 1,
          qualifiedCount: 0,
          rewardedCount: 2,
          rejectedCount: 0
        },
        vouchers: [
          {
            id: "00000000-0000-7000-8000-00000000v001",
            code: "THGT98AB",
            kind: "referral_reward",
            discountType: "fixed",
            discountValue: 150000,
            maxDiscountVnd: null,
            minOrderVnd: 700000,
            startsAt: "2026-12-01T00:00:00Z",
            endsAt: "2027-01-30T00:00:00Z",
            usageLimit: 1,
            usedCount: 0,
            perCustomerLimit: 1,
            customerUsedCount: 0,
            status: "active",
            isUsable: true
          }
        ],
        referrals: [
          {
            id: "00000000-0000-7000-8000-00000000rf01",
            refereeDisplayName: "Nguyễn***",
            status: "rewarded",
            welcomeDiscountVnd: 100000,
            rewardVoucherCode: "THGT98AB",
            createdAt: "2026-11-15T08:00:00Z",
            qualifiedAt: "2026-11-23T08:00:00Z"
          }
        ]
      });
      return;
    }
    if (pathname === "/api/v1/account/consents" && method === "GET") {
      sendJson(res, 200, session.consents);
      return;
    }
    if (pathname === "/api/v1/account/consents" && method === "PUT") {
      const body = await readJsonBody(req);
      const rawItems = Array.isArray(body.items) ? body.items : null;
      if (!rawItems || rawItems.length === 0) {
        sendJson(res, 400, { code: "validation_failed", status: 400 });
        return;
      }
      const now = new Date().toISOString();
      for (const entry of rawItems) {
        if (!entry || typeof entry !== "object") continue;
        const rec = entry as Record<string, unknown>;
        const target = session.consents.items.find(
          (item) => item.channel === rec.channel && item.purpose === rec.purpose
        );
        if (!target || typeof rec.granted !== "boolean") {
          sendJson(res, 400, { code: "validation_failed", status: 400 });
          return;
        }
        if (target.status === "not_set" && !rec.granted) {
          continue;
        }
        if (target.granted === rec.granted) {
          continue;
        }
        target.granted = rec.granted;
        target.status = rec.granted ? "granted" : "revoked";
        target.source = "account";
        target.capturedAt = now;
        target.grantedAt = rec.granted ? now : null;
        target.revokedAt = rec.granted ? null : now;
      }
      sendJson(res, 200, session.consents);
      return;
    }
  }

  sendJson(res, 404, { code: "not_found", status: 404 });
});

void initMockWebpImages().then(
  () => {
    server.listen(port, "127.0.0.1", () => {
      console.log(`mock-store-api listening on http://127.0.0.1:${port}`);
    });
  },
  (err) => {
    console.error("Failed to initialize mock WebP images:", err);
    process.exit(1);
  }
);
