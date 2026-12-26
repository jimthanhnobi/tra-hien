import createClient from "openapi-fetch";
import type { components, paths } from "@teapremium/api-client";

export type StoreCartView = components["schemas"]["StoreCartView"];
export type StoreCartItemView = components["schemas"]["StoreCartItemView"];
export type StoreCheckoutQuoteRequest = components["schemas"]["StoreCheckoutQuoteRequest"];
export type StoreCheckoutQuoteView = components["schemas"]["StoreCheckoutQuoteView"];
export type PlaceStoreOrderRequest = components["schemas"]["PlaceStoreOrderRequest"];
export type StoreOrderCreatedView = components["schemas"]["StoreOrderCreatedView"];
export type StoreOrderLookupView = components["schemas"]["StoreOrderLookupView"];
export type StoreProvinceListView = components["schemas"]["StoreProvinceListView"];
export type StoreWardListView = components["schemas"]["StoreWardListView"];
export type AccountProfileView = components["schemas"]["AccountProfileView"];
export type AccountAddressView = components["schemas"]["AccountAddressView"];
export type AccountOrderSummaryView = components["schemas"]["AccountOrderSummaryView"];
export type AccountOrderDetailView = components["schemas"]["AccountOrderDetailView"];
export type AccountCreateAddressRequest = components["schemas"]["AccountCreateAddressRequest"];
export type AccountPatchAddressRequest = components["schemas"]["AccountPatchAddressRequest"];
export type AccountConsentsView = components["schemas"]["AccountConsentsView"];
export type AccountConsentItemView = components["schemas"]["AccountConsentItemView"];
export type AccountPutConsentsRequest = components["schemas"]["AccountPutConsentsRequest"];
export type AccountReferralView = components["schemas"]["AccountReferralView"];
export type AccountReferralSummaryView = components["schemas"]["AccountReferralSummaryView"];
export type AccountReferralHistoryItemView = components["schemas"]["AccountReferralHistoryItemView"];
export type AccountAvailableVoucherView = components["schemas"]["AccountAvailableVoucherView"];
export type CsrfResponse = components["schemas"]["CsrfResponse"];
export type ReviewUploadIntent = components["schemas"]["UploadIntent"];
export type ReviewAssetView = components["schemas"]["AssetView"];
export type SubmittedProductReviewView = components["schemas"]["SubmittedProductReviewView"];
export type SubmitProductReviewRequest = components["schemas"]["SubmitProductReviewRequest"];

type Problem = components["schemas"]["ProblemDetails"];

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

const ERROR_MESSAGES: Record<string, string> = {
  validation_failed: "Thông tin chưa hợp lệ. Vui lòng kiểm tra các trường được đánh dấu.",
  unauthenticated: "Vui lòng đăng nhập để tiếp tục.",
  forbidden: "Bạn không có quyền thực hiện thao tác này.",
  csrf_invalid: "Phiên bảo vệ đã hết hạn. Vui lòng thử lại.",
  not_found: "Không tìm thấy dữ liệu yêu cầu.",
  invalid_credentials: "Số điện thoại hoặc mật khẩu chưa chính xác.",
  account_exists: "Số điện thoại này đã được đăng ký tài khoản.",
  invalid_phone: "Số điện thoại di động Việt Nam không hợp lệ (10 số đầu 03/05/07/08/09 hoặc +84).",
  out_of_stock: "Một số sản phẩm trong giỏ hiện không đủ tồn kho.",
  price_changed: "Giá sản phẩm hoặc phí vận chuyển vừa thay đổi. Vui lòng kiểm tra báo giá mới.",
  cart_has_unavailable_items: "Giỏ hàng có sản phẩm không còn khả dụng. Vui lòng cập nhật giỏ hàng trước khi đặt đơn.",
  cart_empty: "Giỏ hàng của bạn đang trống.",
  too_many_pending_orders: "Bạn đang có quá nhiều đơn hàng chờ thanh toán hoặc đặt trong ngày. Vui lòng hoàn tất hoặc liên hệ shop.",
  payment_method_unavailable: "Phương thức thanh toán này hiện tạm ngưng. Vui lòng chọn phương thức khác.",
  referral_not_available: "Mã giới thiệu chỉ áp dụng cho đơn đặt hàng trực tuyến.",
  referral_not_found: "Mã giới thiệu không tồn tại. Vui lòng kiểm tra lại.",
  referral_disabled: "Mã giới thiệu này hiện không còn hiệu lực.",
  referral_self_not_allowed: "Không thể tự sử dụng mã giới thiệu của chính mình.",
  referral_not_eligible: "Mã giới thiệu chỉ áp dụng cho đơn hàng đầu tiên của khách hàng mới.",
  referral_min_order: "Đơn hàng chưa đạt giá trị tối thiểu để áp dụng mã giới thiệu.",
  voucher_not_found: "Mã giảm giá không tồn tại.",
  voucher_disabled: "Mã giảm giá hiện đang tạm ngưng.",
  voucher_not_started: "Mã giảm giá chưa đến thời gian áp dụng.",
  voucher_expired: "Mã giảm giá đã hết hạn.",
  voucher_usage_exhausted: "Mã giảm giá đã hết lượt sử dụng.",
  voucher_not_for_customer: "Mã giảm giá không áp dụng cho tài khoản này.",
  voucher_customer_limit: "Bạn đã sử dụng hết lượt của mã giảm giá này.",
  voucher_min_order: "Đơn hàng chưa đạt giá trị tối thiểu để áp dụng mã giảm giá.",
  order_has_payments: "Đơn hàng đã có thanh toán xác nhận, không thể tự hủy. Vui lòng liên hệ shop để được hỗ trợ.",
  invalid_status_transition: "Trạng thái đơn hàng đã thay đổi, không thể thực hiện thao tác này.",
  idempotency_key_reused: "Yêu cầu đặt đơn bị trùng mã giao dịch với nội dung khác. Vui lòng kiểm tra lại.",
  idempotency_reconciliation_required:
    "Không thể xác nhận trạng thái lần đặt đơn trước. Vui lòng kiểm tra tại trang Tra cứu đơn trước khi đặt lại.",
  review_token_invalid: "Liên kết đánh giá không hợp lệ hoặc đã hết hạn.",
  review_not_eligible: "Đơn hàng này không đủ điều kiện đánh giá.",
  review_already_submitted: "Bạn đã gửi đánh giá cho sản phẩm trong đơn hàng này.",
  review_media_invalid: "Chỉ chấp nhận ảnh JPEG, PNG, WebP hoặc AVIF có dung lượng tối đa 5 MiB.",
  review_media_limit_exceeded: "Mỗi đánh giá chỉ được đính kèm tối đa 3 ảnh.",
  invalid_review_media: "Ảnh đính kèm không hợp lệ hoặc không thuộc phiên đánh giá này.",
  upload_expired: "Phiên tải ảnh đã hết hạn. Vui lòng thử tải lại.",
  upload_content_invalid: "Tệp tải lên không phải ảnh hợp lệ.",
  upload_content_mismatch: "Tệp tải lên không khớp với kích thước hoặc định dạng đã khai báo.",
  rate_limited: "Bạn thao tác quá nhanh. Vui lòng chờ ít phút rồi thử lại."
};

export class StoreApiError extends Error {
  readonly fields: Record<string, string[]> = {};
  readonly data: Record<string, unknown> = {};
  readonly code: string;

  constructor(readonly status: number, value: unknown) {
    const body = asRecord(value);
    const problem: Problem = body;
    const code = typeof body.code === "string" ? body.code : "";
    const message =
      status === 429
        ? ERROR_MESSAGES.rate_limited
        : ERROR_MESSAGES[code] ??
          (typeof problem.detail === "string" && problem.detail.trim().length > 0
            ? problem.detail
            : status === 401
              ? ERROR_MESSAGES.unauthenticated
              : status === 403
                ? ERROR_MESSAGES.forbidden
                : status === 404
                  ? ERROR_MESSAGES.not_found
                  : status === 409
                    ? "Dữ liệu đã thay đổi hoặc có xung đột. Vui lòng kiểm tra lại."
                    : status === 422
                      ? "Không thể thực hiện yêu cầu. Vui lòng kiểm tra lại thông tin."
                      : problem.title ?? "Không thể kết nối máy chủ. Vui lòng thử lại.");
    super(message);
    this.name = "StoreApiError";
    this.code = code;
    this.data = asRecord(body.data);
    for (const [key, messages] of Object.entries(asRecord(body.errors))) {
      if (Array.isArray(messages) && messages.every((x) => typeof x === "string")) {
        this.fields[key] = messages;
      }
    }
  }
}

/** Only a readable refusal is an answer. Anything else (no connection, 5xx, an unreadable body) leaves the result open. */
export function isUncertainNetworkError(error: unknown): boolean {
  return !(error instanceof StoreApiError) || error.status >= 500 || error.status === 0;
}

export function extractPriceChangedQuote(error: unknown): StoreCheckoutQuoteView | null {
  if (!(error instanceof StoreApiError) || error.status !== 409 || error.code !== "price_changed") {
    return null;
  }
  const candidate = error.data.quote;
  if (!candidate || typeof candidate !== "object") return null;
  const rec = candidate as Record<string, unknown>;
  if (typeof rec.totalVnd !== "number" || !Array.isArray(rec.lines)) return null;
  return candidate as StoreCheckoutQuoteView;
}

/** A stalled connection must end as an error the customer can retry, not as a button that spins forever. */
export const BROWSER_TIMEOUT_MS = 20_000;
/** Longer than the server needs even when busy: giving up early leaves the customer unsure whether an order exists. */
export const ORDER_TIMEOUT_MS = 60_000;
export const PHOTO_UPLOAD_TIMEOUT_MS = 120_000;

/** Undefined in browsers without AbortSignal.timeout, which then wait as before. */
export function timeoutSignal(ms: number): AbortSignal | undefined {
  return AbortSignal.timeout?.(ms);
}

const ALLOWED_PREFIXES = ["/api/v1/store/", "/api/v1/account/"] as const;

export class StoreBrowserApi {
  private readonly fetcher: typeof fetch;
  private readonly baseUrl: string;
  readonly client;

  constructor(
    fetcher: typeof fetch = (...args) => fetch(...args),
    baseUrl = ""
  ) {
    // Each request gets its own limit here, so waiting for the CSRF token does not eat into the order's time.
    this.fetcher = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const isOrder = url.endsWith("/api/v1/store/checkout/orders");
      return fetcher(input, { ...init, signal: timeoutSignal(isOrder ? ORDER_TIMEOUT_MS : BROWSER_TIMEOUT_MS) });
    };
    this.baseUrl = baseUrl;
    this.client = createClient<paths>({
      baseUrl: this.baseUrl,
      credentials: "include",
      cache: "no-store",
      fetch: this.fetcher
    });

    this.client.use({
      onRequest: async ({ request, schemaPath }) => {
        if (!ALLOWED_PREFIXES.some((prefix) => schemaPath.startsWith(prefix))) {
          throw new Error(`Unsupported storefront API path: ${schemaPath}`);
        }
        if (!["GET", "HEAD", "OPTIONS"].includes(request.method.toUpperCase())) {
          const csrf = await this.fetchFreshCsrf();
          request.headers.set("X-CSRF-TOKEN", csrf.token);
        }
        return request;
      },
      onResponse: async ({ response }) => {
        if (!response.ok) {
          const body: unknown = await response.clone().json().catch(() => ({}));
          throw new StoreApiError(response.status, body);
        }
      }
    });
  }

  async fetchFreshCsrf(): Promise<CsrfResponse> {
    const response = await this.fetcher(`${this.baseUrl}/api/v1/store/auth/csrf`, {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/json" }
    });
    if (!response.ok) {
      const body: unknown = await response.json().catch(() => ({}));
      throw new StoreApiError(response.status, body);
    }
    const payload = (await response.json()) as Partial<CsrfResponse>;
    if (!payload.token || typeof payload.token !== "string") {
      throw new StoreApiError(500, { detail: "Không nhận được mã bảo mật CSRF hợp lệ." });
    }
    return { token: payload.token, actorId: payload.actorId ?? null };
  }

  async getCart(): Promise<StoreCartView> {
    const { data } = await this.client.GET("/api/v1/store/cart");
    return data!;
  }

  async putCartItem(variantId: string, quantity: number): Promise<StoreCartView> {
    const { data } = await this.client.PUT("/api/v1/store/cart/items/{variantId}", {
      params: { path: { variantId } },
      body: { quantity }
    });
    return data!;
  }

  async clearCart(): Promise<void> {
    await this.client.DELETE("/api/v1/store/cart");
  }

  async getProvinces(): Promise<StoreProvinceListView> {
    const { data } = await this.client.GET("/api/v1/store/provinces");
    return data!;
  }

  async getWards(provinceCode: string): Promise<StoreWardListView> {
    const { data } = await this.client.GET("/api/v1/store/provinces/{code}/wards", {
      params: { path: { code: provinceCode } }
    });
    return data!;
  }

  async quoteCheckout(body: StoreCheckoutQuoteRequest): Promise<StoreCheckoutQuoteView> {
    const { data } = await this.client.POST("/api/v1/store/checkout/quote", { body });
    return data!;
  }

  async placeOrder(
    body: PlaceStoreOrderRequest,
    idempotencyKey: string,
    mode?: "replay-only"
  ): Promise<StoreOrderCreatedView> {
    const { data } = await this.client.POST("/api/v1/store/checkout/orders", {
      params: {
        header: {
          "Idempotency-Key": idempotencyKey,
          ...(mode ? { "Idempotency-Mode": mode } : {})
        }
      },
      body
    });
    // Not a StoreApiError: without an order code nobody can tell whether the order exists.
    if (!data?.orderCode) throw new Error("no order code");
    return data;
  }

  async lookupOrder(code: string, phone: string): Promise<StoreOrderLookupView> {
    const { data } = await this.client.POST("/api/v1/store/orders/lookup", {
      body: { code, phone }
    });
    return data!;
  }

  async cancelLookupOrder(code: string, phone: string, reason?: string): Promise<StoreOrderLookupView> {
    const { data } = await this.client.POST("/api/v1/store/orders/lookup/cancel", {
      body: { code, phone, reason: reason?.trim() || null }
    });
    return data!;
  }

  async getAccountProfile(): Promise<AccountProfileView> {
    const { data } = await this.client.GET("/api/v1/account/profile");
    return data!;
  }

  /** `fullName` null = giữ nguyên tên, dùng khi hồ sơ còn khóa chờ xác minh số điện thoại. */
  async patchAccountProfile(fullName: string | null, email?: string | null): Promise<AccountProfileView> {
    const { data } = await this.client.PATCH("/api/v1/account/profile", {
      body: { ...(fullName === null ? {} : { fullName }), email: email?.trim() || null }
    });
    return data!;
  }

  async sendEmailVerification(): Promise<void> {
    await this.client.POST("/api/v1/account/profile/send-email-verification");
  }

  async loginAccount(phone: string, password: string) {
    const { data } = await this.client.POST("/api/v1/account/auth/login", {
      body: { phone, password }
    });
    return data!;
  }

  async registerAccount(body: {
    phone: string;
    fullName: string;
    password: string;
    email?: string | null;
  }) {
    const { data } = await this.client.POST("/api/v1/account/auth/register", {
      body: {
        phone: body.phone,
        fullName: body.fullName,
        password: body.password,
        email: body.email?.trim() || null
      }
    });
    return data!;
  }

  async completeGoogleProfile(phone: string, fullName: string) {
    const { data } = await this.client.POST("/api/v1/account/auth/complete-profile", {
      body: { phone, fullName }
    });
    return data!;
  }

  async logoutAccount(): Promise<void> {
    await this.client.POST("/api/v1/account/auth/logout");
  }

  async forgotPassword(email: string): Promise<void> {
    await this.client.POST("/api/v1/account/auth/forgot-password", {
      body: { email }
    });
  }

  async resetPassword(token: string, newPassword: string): Promise<void> {
    await this.client.POST("/api/v1/account/auth/reset-password", {
      body: { token, newPassword }
    });
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    await this.client.POST("/api/v1/account/auth/change-password", {
      body: { currentPassword, newPassword }
    });
  }

  async verifyEmail(token: string) {
    const { data } = await this.client.POST("/api/v1/account/auth/verify-email", {
      body: { token }
    });
    return data!;
  }

  async getAccountAddresses(): Promise<AccountAddressView[]> {
    const { data } = await this.client.GET("/api/v1/account/addresses");
    return data ?? [];
  }

  async createAccountAddress(body: AccountCreateAddressRequest): Promise<AccountAddressView> {
    const { data } = await this.client.POST("/api/v1/account/addresses", { body });
    return data!;
  }

  async patchAccountAddress(id: string, body: AccountPatchAddressRequest): Promise<AccountAddressView> {
    const { data } = await this.client.PATCH("/api/v1/account/addresses/{id}", {
      params: { path: { id } },
      body
    });
    return data!;
  }

  async deleteAccountAddress(id: string): Promise<void> {
    await this.client.DELETE("/api/v1/account/addresses/{id}", {
      params: { path: { id } }
    });
  }

  async getAccountOrders(page = 1, pageSize = 10) {
    const { data } = await this.client.GET("/api/v1/account/orders", {
      params: { query: { page, pageSize } }
    });
    return data!;
  }

  async getAccountOrderDetail(code: string): Promise<AccountOrderDetailView> {
    const { data } = await this.client.GET("/api/v1/account/orders/{code}", {
      params: { path: { code } }
    });
    return data!;
  }

  async cancelAccountOrder(code: string, reason?: string): Promise<AccountOrderDetailView> {
    const { data } = await this.client.POST("/api/v1/account/orders/{code}/cancel", {
      params: { path: { code } },
      body: { reason: reason?.trim() || null }
    });
    return data!;
  }

  async getAccountConsents(): Promise<AccountConsentsView> {
    const { data } = await this.client.GET("/api/v1/account/consents");
    return data!;
  }

  async putAccountConsents(body: AccountPutConsentsRequest): Promise<AccountConsentsView> {
    const { data } = await this.client.PUT("/api/v1/account/consents", { body });
    return data!;
  }

  async getAccountReferral(): Promise<AccountReferralView> {
    const { data } = await this.client.GET("/api/v1/account/referral");
    return data!;
  }

  async createReviewUploadIntent(body: {
    token: string;
    fileName: string;
    mimeType: string;
    byteSize: number;
  }): Promise<ReviewUploadIntent> {
    const { data } = await this.client.POST("/api/v1/store/reviews/upload-intents", {
      body
    });
    return data!;
  }

  async completeReviewUploadIntent(id: string, token: string): Promise<ReviewAssetView> {
    const { data } = await this.client.POST("/api/v1/store/reviews/upload-intents/{id}/complete", {
      params: { path: { id } },
      body: { token }
    });
    return data!;
  }

  async submitProductReview(body: SubmitProductReviewRequest): Promise<SubmittedProductReviewView> {
    const { data } = await this.client.POST("/api/v1/store/reviews", { body });
    return data!;
  }
}

export type CheckoutSubmitState =
  | { phase: "idle" }
  | { phase: "submitting"; key: string; replayOnly: boolean }
  | { phase: "uncertain"; key: string; body: PlaceStoreOrderRequest; error: unknown }
  | { phase: "reconcile"; key: string; error: unknown };

/** A random UUID v4. crypto.randomUUID is missing in older browsers, crypto.getRandomValues is not. */
export function newOrderKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

/**
 * Idempotent checkout order submitter enforcing Idempotency-Key + replay-only
 * semantics per 05-api.md §1 & 02-architecture.md §5.3:
 * - First dispatch uses a fresh UUID Idempotency-Key without Idempotency-Mode.
 * - On uncertain transport/5xx failure, keeps the same key AND the same body and forces
 *   `Idempotency-Mode: replay-only` on retry so a duplicate order is never created, even
 *   when the form was edited in between: the first question is whether that order exists.
 * - On a definite refusal of that replay (e.g. 403 after the session ended), nothing more can be
 *   learned by asking again, so it also moves to `reconcile`. 408 and 429 stay retryable.
 * - On deterministic rejection of a first dispatch (e.g. 409 price_changed / 400 / 422), resets key
 *   so the user can submit an updated request safely.
 * - On `idempotency_reconciliation_required`, moves to `reconcile` state so the
 *   user is instructed to check order lookup before placing a new order. Only
 *   `confirmNoOrder()` (the user's own answer) leaves that state.
 */
export class CheckoutOrderSubmitter {
  private state: CheckoutSubmitState = { phase: "idle" };
  private readonly newKey: () => string;

  constructor(
    private readonly api: Pick<StoreBrowserApi, "placeOrder">,
    newKey: () => string = newOrderKey
  ) {
    this.newKey = newKey;
  }

  getState(): CheckoutSubmitState {
    return this.state;
  }

  /** The customer checked and there is no order: the next submit is a new one. */
  confirmNoOrder(): void {
    if (this.state.phase === "reconcile") this.state = { phase: "idle" };
  }

  async submit(body: PlaceStoreOrderRequest): Promise<StoreOrderCreatedView> {
    let key: string;
    let mode: "replay-only" | undefined;
    let sent = body;

    if (this.state.phase === "uncertain") {
      key = this.state.key;
      sent = this.state.body;
      mode = "replay-only";
    } else if (this.state.phase === "reconcile") {
      throw new StoreApiError(409, { code: "idempotency_reconciliation_required" });
    } else {
      key = this.newKey();
      mode = undefined;
    }

    this.state = { phase: "submitting", key, replayOnly: mode === "replay-only" };

    try {
      const created = await this.api.placeOrder(sent, key, mode);
      this.state = { phase: "idle" };
      return created;
    } catch (error) {
      const refusedReplay =
        mode === "replay-only" &&
        error instanceof StoreApiError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 408 &&
        error.status !== 429;
      if (
        refusedReplay ||
        (error instanceof StoreApiError && error.code === "idempotency_reconciliation_required")
      ) {
        this.state = { phase: "reconcile", key, error };
      } else if (mode === "replay-only" || isUncertainNetworkError(error)) {
        this.state = { phase: "uncertain", key, body: sent, error };
      } else {
        this.state = { phase: "idle" };
      }
      throw error;
    }
  }
}

export const storeApi = new StoreBrowserApi();
