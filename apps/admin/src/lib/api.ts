import createClient from "openapi-fetch";
import type { components, paths } from "@teapremium/api-client";
import { fieldText } from "./field-texts";
import { noteServerDate } from "./server-clock";

export type Auth = components["schemas"]["AuthResponse"];
export type Provisioning = components["schemas"]["TotpSetup"];
type Problem = components["schemas"]["ProblemDetails"];

/** Order list and overview re-read this often while their window is in front, so new web orders show up. */
export const LIVE_REFRESH_MS = 60_000;

// ProblemDetails extensions are open JSON, absent from the generated base schema.
function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? value as Record<string, unknown> : {};
}

// DomainException.PublicMessage: the server hides the reason of these refusals; only the code tells them apart.
const GENERAL_RULE_MESSAGE = "Không thể thực hiện thao tác do quy tắc nghiệp vụ.";

/** The server's own Vietnamese reason for a refusal; null when it only answers with its general sentence or a code. */
function serverReason(problem: Problem): string | null {
  const detail = problem.detail?.trim();
  return detail && detail !== GENERAL_RULE_MESSAGE && /[à-ỹđ]/i.test(detail) ? detail : null;
}

const messages: Readonly<Record<string, string>> = {
  invalid_credentials: "Thông tin đăng nhập hoặc mã xác thực chưa đúng. Vui lòng kiểm tra lại.",
  unauthenticated: "Phiên làm việc đã hết hạn. Vui lòng đăng nhập lại.",
  forbidden: "Bạn chưa được cấp quyền thực hiện thao tác này.",
  csrf_invalid: "Phiên bảo vệ đã thay đổi. Vui lòng thử lại thao tác.",
  https_required: "Kết nối quản trị yêu cầu HTTPS. Vui lòng kiểm tra địa chỉ truy cập.",
  totp_invalid: "Mã xác thực chưa đúng hoặc đã hết hạn. Hãy dùng mã mới.",
  validation_failed: "Thông tin chưa hợp lệ. Vui lòng kiểm tra các trường bên dưới.",
  concurrency_conflict: "Dữ liệu có xung đột phiên bản. Vui lòng tải bản mới trước khi lưu lại.",
  slug_exists: "Đường dẫn đã tồn tại. Hãy chọn đường dẫn khác rồi lưu lại.",
  catalog_has_children: "Còn danh mục con bên trong. Hãy xóa hoặc chuyển danh mục con trước.",
  catalog_has_products: "Còn sản phẩm đang dùng mục này. Hãy đổi các sản phẩm đó trước.",
  catalog_used_by_landing_page: "Một trang chủ đề đang dùng mục này. Hãy sửa trang chủ đề đó trước.",
  owner_required: "Chỉ chủ shop mới thực hiện được thao tác này.",
  author_staff_already_linked: "Nhân viên đã được liên kết với tác giả khác. Hãy chọn tài khoản khác.",
  sku_exists: "SKU này đã tồn tại. Hãy chọn mã khác rồi lưu lại.",
  sale_price_overlap: "Thời gian này trùng với một đợt giảm đã đặt. Hãy đổi ngày hoặc bỏ đợt cũ.",
  sku_locked: "Biến thể đã có giao dịch. SKU hiện tại không thể thay đổi.",
  sku_prefix_missing: "Loại sản phẩm chưa có tiền tố SKU. Hãy chọn loại khác hoặc bổ sung tiền tố.",
  material_sku_code_missing: "Chất liệu chưa có mã SKU. Hãy chọn chất liệu khác hoặc bổ sung mã.",
  variant_price_missing: "Biến thể cần giá niêm yết hợp lệ trước khi kích hoạt.",
  redirect_conflict: "Đường dẫn chuyển hướng trùng hoặc tạo vòng lặp. Hãy chọn đích khác.",
  product_type_change_confirmation_required: "Cần xác nhận trước khi đổi loại sản phẩm.",
  sku_code_exists: "Mã SKU chất liệu đã tồn tại. Hãy chọn mã khác rồi lưu lại.",
  product_type_code_exists: "Mã loại sản phẩm đã tồn tại. Hãy chọn mã khác rồi lưu lại.",
  attribute_code_exists: "Mã thuộc tính đã tồn tại trong loại sản phẩm. Hãy chọn mã khác.",
  option_code_exists: "Mã lựa chọn đã tồn tại trong thuộc tính. Hãy chọn mã khác.",
  attribute_in_use: "Thuộc tính đã được sử dụng. Giữ nguyên kiểu, phạm vi, đơn vị và cờ trục biến thể.",
  attribute_has_options: "Thuộc tính đã có lựa chọn. Không thể đổi sang kiểu khác.",
  attribute_not_option: "Chỉ thuộc tính kiểu lựa chọn mới quản lý được các lựa chọn.",
  slug_allocation_exhausted: "Chưa thể cấp đường dẫn tự động. Hãy nhập đường dẫn khác rồi lưu lại.",
  publication_history_unverified: "Cần xác minh lịch sử công khai. Liên hệ người quản lý trước khi sửa.",
  unique_piece_violation: "Sản phẩm độc bản chỉ cho phép tối đa 1 sản phẩm trong kho.",
  out_of_stock: "Số lượng tồn kho không đủ hoặc nhỏ hơn số lượng đang giữ.",
  invalid_status_transition: "Trạng thái chứng từ đã thay đổi, không thể thực hiện thao tác này.",
  idempotency_key_reused: "Yêu cầu xác nhận đã được dùng với nội dung khác. Hãy kiểm tra và thử lại.",
  opening_preview_invalid: "Mã xem trước nhập tồn đầu kỳ không hợp lệ hoặc đã hết hạn 30 phút. Vui lòng chạy thử lại.",
  opening_already_recorded: "Biến thể đã có lịch sử nhập xuất kho, không thể nhập tồn đầu kỳ.",
  stocktake_count_stale: "Số liệu đếm kiểm kê đã lỗi thời do có phiên kiểm kê khác duyệt trước. Hãy hủy phiên này và tạo phiên mới để đếm lại.",
  receipt_lines_invalid: "Một số dòng phiếu nhập không thể ghi vào sổ kho. Vui lòng kiểm tra lỗi trên từng dòng.",
  stocktake_lines_invalid: "Một số dòng kiểm kê không thể duyệt vào sổ kho. Vui lòng kiểm tra lỗi trên từng dòng.",
  inventory_document_codes_exhausted: "Đã hết mã chứng từ trong ngày. Vui lòng liên hệ quản trị viên.",
  file_limit_exceeded: "Tệp vượt quá giới hạn dung lượng (5 MiB) hoặc số dòng cho phép.",
  unsupported_format: "Định dạng tệp không được hỗ trợ. Chỉ chấp nhận tệp CSV hoặc XLSX hợp lệ (không chứa macro hoặc công thức).",
  unsupported_media_type: "Định dạng tệp không được hỗ trợ. Chỉ chấp nhận tệp CSV hoặc XLSX hợp lệ (không chứa macro hoặc công thức).",
  stock_quantity_overflow: "Số lượng tồn kho vượt quá giới hạn cho phép.",
  invalid_stock_movement: "Biến động kho không hợp lệ. Vui lòng kiểm tra lại dữ liệu.",
  stock_ledger_mismatch: "Sổ kho và tồn kho của biến thể đang lệch nhau nên chưa sửa được giá vốn. Hãy đối soát kho trước.",
  cost_not_correctable: "Chỉ sửa được giá vốn của dòng nhập kho hoặc tồn đầu kỳ.",
  sku_identity_changed: "SKU không còn khớp với biến thể lúc chạy thử. Vui lòng chạy thử lại.",
  customer_phone_exists: "Số điện thoại đã tồn tại ở hồ sơ khách hàng khác.",
  customer_erased: "Hồ sơ khách hàng đã được xóa dữ liệu, không thể chỉnh sửa.",
  customer_merged: "Hồ sơ khách hàng đã được gộp vào hồ sơ khác, không thể chỉnh sửa.",
  account_exists: "Khách hàng đã có tài khoản web, không thể đổi hoặc xóa số điện thoại qua thao tác này.",
  customer_has_no_account: "Khách hàng này chưa có tài khoản web để xác minh SĐT.",
  account_not_active: "Tài khoản web của khách hàng không ở trạng thái hoạt động.",
  invalid_phone: "Số điện thoại di động Việt Nam không hợp lệ (10 số đầu 03/05/07/08/09 hoặc +84).",
  contact_required: "Khách hàng phải có ít nhất số điện thoại hoặc tên Zalo.",
  invalid_address_location: "Tỉnh/Thành phố hoặc Phường/Xã không hợp lệ hoặc đã ngừng hoạt động.",
  administrative_data_not_ready: "Danh mục địa giới hành chính (Tỉnh/Phường) chưa được nạp vào hệ thống.",
  tag_name_exists: "Tên nhãn khách hàng đã tồn tại. Hãy chọn tên khác.",
  campaign_interaction_immutable: "Tương tác chiến dịch do hệ thống ghi tự động không thể chỉnh sửa.",
  follow_up_not_scheduled: "Tương tác này chưa có lịch hẹn chăm sóc.",
  follow_up_already_completed: "Lịch hẹn chăm sóc đã được hoàn thành trước đó.",
  order_not_found: "Không tìm thấy đơn hàng liên kết.",
  order_customer_mismatch: "Đơn hàng được chọn không thuộc khách hàng này.",
  invalid_occurred_at: "Thời điểm tương tác không hợp lệ.",
  occurred_at_in_future: "Thời điểm tương tác không được ở trong tương lai.",
  invalid_follow_up_at: "Thời điểm hẹn chăm sóc không hợp lệ.",
  follow_up_before_or_equal_occurred_at: "Thời điểm hẹn chăm sóc phải sau thời điểm tương tác.",
  missing_column: "Tệp thiếu cột bắt buộc. Vui lòng kiểm tra tiêu đề cột trong tệp.",
  unknown_column: "Tệp chứa cột không được hỗ trợ. Vui lòng dùng đúng danh sách cột cho phép.",
  empty_file: "Tệp không có dòng dữ liệu để nhập.",
  expense_window_expired: "Chỉ được sửa hoặc xóa khoản chi phí trong vòng 30 ngày kể từ lúc tạo.",
  campaign_not_available: "Liên kết chiến dịch chưa khả dụng.",
  campaign_code_exists: "Mã chiến dịch đã tồn tại. Hãy chọn mã khác.",
  campaign_closed: "Chiến dịch đã hoàn tất hoặc đã hủy, không thể thay đổi danh sách hoặc cập nhật người nhận.",
  campaign_not_active: "Chỉ có thể gửi tay hoặc bỏ qua người nhận khi chiến dịch đang ở trạng thái Đang chạy (active).",
  customer_not_contactable: "Khách hàng không còn đủ điều kiện liên hệ (đã rút đồng ý nhận tin, chuyển không liên hệ, bị gộp hoặc đã xóa dữ liệu). Hãy bỏ qua người nhận này.",
  care_cooldown_180d: "Khách hàng đã nhận chiến dịch chăm sóc trong vòng 180 ngày qua (BR-CRM-09). Hãy bỏ qua người nhận này.",
  recent_campaign_message: "Khách hàng đã nhận tin từ chiến dịch khác trong khoảng thời gian giãn cách gần đây (BR-MKT-01). Hãy bỏ qua người nhận này.",
  campaign_channel_locked: "Không thể đổi kênh khi chiến dịch đã có chi phí marketing gắn kênh hiện tại.",
  invalid_campaign_expense: "Chỉ khoản chi phí nhóm Marketing mới được gắn chiến dịch.",
  campaign_not_found: "Chiến dịch marketing được chọn không tồn tại.",
  campaign_channel_mismatch: "Kênh chi phí phải khớp với kênh của chiến dịch marketing được chọn.",
  export_limit_exceeded: "Dữ liệu xuất vượt quá giới hạn tối đa (50.000 dòng hoặc 32 MiB). Vui lòng chọn khoảng thời gian ngắn hơn (theo từng tháng).",
  idempotency_reconciliation_required: "Không tìm thấy biên lai thao tác trước đó. Vui lòng kiểm tra lại dữ liệu trước khi thử lại.",
  last_active_owner: "Không thể tắt hoạt động, khóa hoặc gỡ vai trò của chủ shop hoạt động cuối cùng."
};

export class ApiError extends Error {
  /** As the server sent them, codes included: compare with these, show `fieldTexts`. */
  readonly fields: Record<string, string[]> = {};
  readonly data: Record<string, unknown> = {};
  readonly code: string;
  constructor(readonly status: number, value: unknown) {
    const body = record(value);
    const problem: Problem = body;
    const code = typeof body.code === "string" ? body.code : "";
    super(status === 429 ? "Có quá nhiều yêu cầu. Vui lòng chờ một phút rồi thử lại."
      : messages[code] ?? (status === 403 ? messages.forbidden
        : status === 401 ? messages.unauthenticated
          : status === 404 ? "Không tìm thấy dữ liệu. Dữ liệu có thể đã được thay đổi hoặc gỡ bỏ."
            : status === 409 ? serverReason(problem) ?? "Thao tác có xung đột. Hãy kiểm tra thông tin trước khi thử lưu lại."
              : status === 422 ? serverReason(problem) ?? "Chưa thể thực hiện thao tác. Vui lòng kiểm tra lại thông tin rồi thử lại."
                : problem.detail ?? problem.title ?? "Không thể kết nối. Vui lòng thử lại."));
    this.code = code;
    this.data = record(body.data);
    for (const [key, values] of Object.entries(record(body.errors))) {
      if (Array.isArray(values) && values.every(x => typeof x === "string")) this.fields[key] = values;
    }
    const conflictFields: Record<string, string> = {
      slug_exists: "slug", sku_exists: "sku", sku_locked: "sku", redirect_conflict: "redirectTo", sku_code_exists: "skuCode", product_type_code_exists: "code",
      attribute_code_exists: "code", option_code_exists: "code", slug_allocation_exhausted: "slug",
      customer_phone_exists: "phone", tag_name_exists: "name"
    };
    if (status === 409 && conflictFields[code] && !this.fields[conflictFields[code]]) this.fields[conflictFields[code]] = [this.message];
  }

  /** `fields` in words staff can read. */
  get fieldTexts(): Record<string, string[]> {
    return Object.fromEntries(Object.entries(this.fields).map(([key, values]) => [key, values.map(value => fieldText(value, messages))]));
  }
}

export function isConcurrencyConflict(error: unknown): boolean {
  return error instanceof ApiError && error.status === 409 && error.code === "concurrency_conflict";
}

const ADMINISTRATIVE_GEO_SCHEMA_PATHS = new Set<string>([
  "/api/v1/store/provinces",
  "/api/v1/store/provinces/{code}/wards"
]);

export class AdminApi {
  private readonly fetcher: typeof fetch;
  onUnauthorized: () => void = () => {};
  readonly client;
  constructor(fetcher: typeof fetch = (...args) => fetch(...args)) {
    this.fetcher = fetcher;
    this.client = this.forActor();
  }

  forActor(expectedActor?: string) {
    const client = createClient<paths>({
      credentials: "include", cache: "no-store", fetch: this.fetcher
    });
    client.use({
      onRequest: async ({ request, schemaPath }) => {
        if (!schemaPath.startsWith("/api/v1/admin/")) throw new Error("Unsupported admin API path");
        if (!["GET", "HEAD", "OPTIONS"].includes(request.method)) {
          // Fresh token per unsafe operation, memory only; never replay a mutation.
          const csrf = await this.refreshCsrf();
          if (expectedActor !== undefined && csrf.actorId !== expectedActor) {
            throw new ApiError(409, { code: "order_actor_changed" });
          }
          request.headers.set("X-CSRF-TOKEN", csrf.token);
        }
        return request;
      },
      onResponse: async ({ response, schemaPath }) => {
        noteServerDate(response.headers.get("Date"));
        if (!response.ok) {
          if (response.status === 401 && !schemaPath.endsWith("/login") && !schemaPath.endsWith("/me")) this.onUnauthorized();
          const body: unknown = await response.clone().json().catch(() => ({}));
          throw new ApiError(response.status, body);
        }
      }
    });
    return client;
  }
  /**
   * Creates a strictly allowlisted, read-only `openapi-fetch` client bound to `@teapremium/api-client`
   * ONLY for `GET /api/v1/store/provinces` and `GET /api/v1/store/provinces/{code}/wards` (`GAP-P214-01 = A`).
   * Keeps `this.client`'s strict `/api/v1/admin/` guard completely unchanged and never sends credentials or CSRF.
   */
  createAdministrativeGeoClient() {
    const geoClient = createClient<paths>({
      credentials: "omit",
      cache: "no-store",
      fetch: this.fetcher
    });
    geoClient.use({
      onRequest: ({ request, schemaPath }) => {
        if (request.method !== "GET" || !ADMINISTRATIVE_GEO_SCHEMA_PATHS.has(schemaPath)) {
          throw new Error("Unsupported reference API path");
        }
        return request;
      },
      onResponse: async ({ response }) => {
        noteServerDate(response.headers.get("Date"));
        if (!response.ok) {
          const body: unknown = await response.clone().json().catch(() => ({}));
          throw new ApiError(response.status, body);
        }
      }
    });
    return geoClient;
  }
  async refreshCsrf() {
    const { data } = await this.client.GET("/api/v1/admin/auth/csrf");
    if (!data?.token) throw new ApiError(502, {});
    return data;
  }
  async me(signal?: AbortSignal) {
    try {
      const { data } = await this.client.GET("/api/v1/admin/auth/me", { signal });
      if (!data) throw new ApiError(502, {});
      return data;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return null;
      throw error;
    }
  }
  async login(body: components["schemas"]["LoginRequest"]) {
    await this.client.POST("/api/v1/admin/auth/login", { body });
  }
  async logout() { await this.client.POST("/api/v1/admin/auth/logout"); }
  async changePassword(body: components["schemas"]["PasswordRequest"]) {
    await this.client.POST("/api/v1/admin/auth/change-password", { body });
  }
  async setupTotp() {
    const { data } = await this.client.POST("/api/v1/admin/auth/totp/setup");
    if (!data) throw new ApiError(502, {});
    return data;
  }
  async verifyTotp(body: components["schemas"]["TotpRequest"]) {
    await this.client.POST("/api/v1/admin/auth/totp/verify", { body });
  }
}
