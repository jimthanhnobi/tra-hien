import type { SettingsGroup, SettingsValue } from "./settings-api";

export type FieldValue = string | boolean;
export type Edits = Readonly<Record<string, FieldValue>>;
type Values = Readonly<Record<string, SettingsValue>>;

export interface SettingField {
  /** Khóa trong `platform.settings` (docs/spec/03-database.md §5). */
  readonly key: string;
  /** Thuộc tính con, với khóa có giá trị là object hoặc danh sách. */
  readonly prop?: string;
  readonly kind: "text" | "phone" | "url" | "digits" | "integer" | "vnd" | "switch" | "emails" | "asset" | "voucher-type";
  readonly label: string;
  readonly hint?: string;
  readonly unit?: string;
  /** Để trống được lưu thành "không có"; các ô khác không xóa trắng được sau khi đã lưu. */
  readonly nullable?: boolean;
  readonly min?: number;
  readonly max?: number;
  readonly maxLength?: number;
  readonly pattern?: { readonly test: RegExp; readonly message: string };
}

export interface SettingCard {
  readonly title: string;
  readonly fields: readonly SettingField[];
}

export interface SettingSection {
  readonly group: string;
  readonly label: string;
  readonly description: string;
  readonly cards: readonly SettingCard[];
}

const days = { kind: "integer", unit: "ngày" } as const;

export const settingSections: readonly SettingSection[] = [
  {
    group: "site",
    label: "Cửa hàng",
    description: "Thông tin liên hệ khách nhìn thấy ở chân trang, nút liên hệ và kết quả tìm kiếm. Ô để trống sẽ không hiện trên website.",
    cards: [
      {
        title: "Thông tin liên hệ",
        fields: [
          { key: "site.name", kind: "text", label: "Tên website" },
          { key: "site.hotline", kind: "phone", label: "Hotline", nullable: true },
          { key: "site.zalo_url", kind: "url", label: "Liên kết Zalo", hint: "Nhập số Zalo hoặc liên kết. Số tự đổi thành liên kết khi lưu.", nullable: true },
          { key: "site.facebook_url", kind: "url", label: "Liên kết Facebook", hint: "Ví dụ facebook.com/ten-trang", nullable: true },
          { key: "site.address", kind: "text", label: "Địa chỉ cửa hàng", nullable: true },
          { key: "site.opening_hours", kind: "text", label: "Giờ mở cửa", hint: "Ví dụ 8:00–21:00 hằng ngày", nullable: true }
        ]
      },
      {
        title: "Ảnh mặc định",
        fields: [
          {
            key: "site.logo_asset_id",
            kind: "asset",
            label: "Logo cho công cụ tìm kiếm",
            hint: "Gửi cho Google trong dữ liệu có cấu trúc. Logo ở đầu trang web không đổi theo ô này."
          },
          {
            key: "site.default_og_asset_id",
            kind: "asset",
            label: "Ảnh chia sẻ mặc định",
            hint: "Hiện khi chia sẻ liên kết của trang không có ảnh riêng."
          }
        ]
      }
    ]
  },
  {
    group: "payment",
    label: "Thanh toán",
    description: "Phương thức khách được chọn và tài khoản nhận chuyển khoản trên mã VietQR.",
    cards: [
      {
        title: "Phương thức thanh toán",
        fields: [
          { key: "payment.methods_enabled", prop: "bank_transfer", kind: "switch", label: "Chuyển khoản ngân hàng (VietQR)" },
          { key: "payment.methods_enabled", prop: "cod", kind: "switch", label: "Thanh toán khi nhận hàng (COD)" }
        ]
      },
      {
        title: "Tài khoản nhận tiền",
        fields: [
          { key: "payment.bank", prop: "bank_name", kind: "text", label: "Tên ngân hàng", maxLength: 200 },
          {
            key: "payment.bank",
            prop: "bin",
            kind: "digits",
            label: "Mã BIN ngân hàng",
            hint: "6 chữ số dùng cho VietQR, hỏi ngân hàng hoặc xem trong ứng dụng ngân hàng.",
            pattern: { test: /^\d{6}$/, message: "Mã BIN gồm đúng 6 chữ số." }
          },
          {
            key: "payment.bank",
            prop: "account_number",
            kind: "digits",
            label: "Số tài khoản",
            pattern: { test: /^\d{1,19}$/, message: "Số tài khoản chỉ gồm chữ số, tối đa 19 số." }
          },
          { key: "payment.bank", prop: "account_name", kind: "text", label: "Tên chủ tài khoản", maxLength: 200 }
        ]
      }
    ]
  },
  {
    group: "shipping",
    label: "Vận chuyển",
    description: "Phí giao hàng áp dụng cho đơn mới trên website và đơn nhân viên tạo.",
    cards: [
      {
        title: "Phí giao hàng",
        fields: [
          { key: "shipping.flat_fee_vnd", kind: "vnd", label: "Phí giao hàng đồng giá", min: 0 },
          {
            key: "shipping.free_threshold_vnd",
            kind: "vnd",
            label: "Miễn phí giao hàng từ",
            hint: "Để trống nếu không miễn phí giao hàng.",
            nullable: true,
            min: 0
          }
        ]
      }
    ]
  },
  {
    group: "orders",
    label: "Đơn hàng",
    description: "Quy tắc giữ hàng, xác nhận và giảm giá khi xử lý đơn.",
    cards: [
      {
        title: "Quy tắc đơn hàng",
        fields: [
          {
            key: "orders.bank_transfer_hold_hours",
            kind: "integer",
            unit: "giờ",
            label: "Giữ hàng chờ chuyển khoản",
            hint: "Quá thời gian này, đơn chưa thanh toán tự hủy và trả hàng về kho.",
            min: 1
          },
          { key: "orders.max_quantity_per_line_web", kind: "integer", label: "Số lượng tối đa mỗi sản phẩm khi đặt trên web", min: 1 },
          {
            key: "orders.max_staff_discount_percent",
            kind: "integer",
            unit: "%",
            label: "Mức giảm giá tối đa nhân viên tự áp dụng",
            hint: "Giảm nhiều hơn mức này chỉ chủ shop làm được.",
            min: 0,
            max: 100
          },
          { key: "orders.cod_requires_call", kind: "switch", label: "Phải gọi xác nhận trước khi xác nhận đơn COD" },
          { key: "orders.auto_confirm_on_full_payment", kind: "switch", label: "Tự xác nhận đơn khi khách đã chuyển đủ tiền" }
        ]
      }
    ]
  },
  {
    group: "notify",
    label: "Thông báo",
    description: "Nơi nhận tin khi có đơn mới và cảnh báo vận hành. Máy chủ gửi thư và Telegram được cài lúc triển khai.",
    cards: [
      {
        title: "Nơi nhận thông báo của cửa hàng",
        fields: [
          { key: "notify.shop_emails", kind: "emails", label: "Email nhận thông báo", hint: "Mỗi dòng một email. Để trống nếu không nhận qua email." },
          { key: "notify.telegram_chat_id", kind: "text", label: "Mã nhóm Telegram (chat ID)", hint: "Để trống để tắt Telegram.", nullable: true }
        ]
      }
    ]
  },
  {
    group: "referral",
    label: "Giới thiệu bạn bè",
    description: "Ưu đãi cho khách mới dùng mã giới thiệu và quà cho người giới thiệu.",
    cards: [
      {
        title: "Ưu đãi cho khách mới",
        fields: [
          { key: "referral.welcome_discount_vnd", kind: "vnd", label: "Số tiền giảm cho đơn đầu tiên", min: 0 },
          { key: "referral.welcome_min_order_vnd", kind: "vnd", label: "Đơn tối thiểu để được giảm", min: 0 }
        ]
      },
      {
        title: "Quà cho người giới thiệu",
        fields: [
          { key: "referral.reward_voucher", prop: "type", kind: "voucher-type", label: "Loại mã quà tặng" },
          { key: "referral.reward_voucher", prop: "value", kind: "vnd", label: "Giá trị mã quà tặng", hint: "Số tiền (đồng), hoặc số phần trăm nếu chọn giảm theo phần trăm.", min: 1 },
          { key: "referral.reward_voucher", prop: "max_discount_vnd", kind: "vnd", label: "Giảm tối đa", hint: "Để trống nếu không giới hạn.", nullable: true, min: 0 },
          { key: "referral.reward_voucher", prop: "min_order_vnd", kind: "vnd", label: "Đơn tối thiểu để dùng mã quà tặng", min: 0 },
          { key: "referral.reward_voucher", prop: "valid_days", ...days, label: "Mã quà tặng có hạn", min: 1 },
          { key: "referral.qualify_after_days", ...days, label: "Tặng quà sau khi giao thành công", min: 0 },
          { key: "referral.max_rewards_per_year", kind: "integer", unit: "lần", label: "Số lần nhận quà tối đa mỗi năm", min: 1 }
        ]
      }
    ]
  },
  {
    group: "marketing",
    label: "Marketing",
    description: "Giới hạn gửi tin và cách ghi nhận nguồn đơn hàng.",
    cards: [
      {
        title: "Gửi tin và ghi nguồn đơn",
        fields: [
          { key: "marketing.min_days_between_messages", ...days, label: "Khoảng cách tối thiểu giữa hai lần nhắn cùng một khách", min: 0 },
          {
            key: "marketing.attribution_requires_cookie_consent",
            kind: "switch",
            label: "Chỉ ghi nguồn đơn từ liên kết theo dõi khi khách đồng ý cookie đo lường"
          }
        ]
      }
    ]
  },
  {
    group: "seo",
    label: "SEO & đo lường",
    description: "Tên thương hiệu trên Google, mã Google Analytics và thời gian giao hàng gửi cho công cụ tìm kiếm.",
    cards: [
      {
        title: "Thương hiệu và đo lường",
        fields: [
          { key: "seo.brand_name", kind: "text", label: "Tên thương hiệu", nullable: true, maxLength: 100 },
          {
            key: "seo.analytics",
            prop: "ga4_measurement_id",
            kind: "text",
            label: "Mã đo lường Google Analytics 4",
            hint: "Dạng G-XXXXXXXXXX. Để trống để tắt. Chỉ chạy sau khi khách đồng ý cookie.",
            nullable: true,
            pattern: { test: /^G-[A-Z0-9]{4,20}$/, message: "Mã có dạng G- rồi tới 4–20 chữ in hoa hoặc số." }
          }
        ]
      },
      {
        title: "Thời gian giao hàng",
        fields: [
          { key: "seo.handling_days", prop: "min", ...days, label: "Chuẩn bị hàng, nhanh nhất", min: 0 },
          { key: "seo.handling_days", prop: "max", ...days, label: "Chuẩn bị hàng, lâu nhất", min: 0 },
          { key: "seo.transit_days", prop: "min", ...days, label: "Vận chuyển, nhanh nhất", min: 0 },
          { key: "seo.transit_days", prop: "max", ...days, label: "Vận chuyển, lâu nhất", min: 0 }
        ]
      },
      {
        title: "Sản phẩm độc bản",
        fields: [
          { key: "seo.sold_unique_keep_days", ...days, label: "Giữ trang sản phẩm độc bản sau khi bán", min: 1 }
        ]
      }
    ]
  },
  {
    group: "retention",
    label: "Lưu trữ",
    description: "Dữ liệu cũ hơn số ngày này bị xóa hẳn, không khôi phục được.",
    cards: [
      {
        title: "Thời gian lưu dữ liệu",
        fields: [
          { key: "retention.carts_days", ...days, label: "Giỏ hàng bỏ quên", min: 1 },
          { key: "retention.link_clicks_days", ...days, label: "Lượt bấm liên kết theo dõi", min: 1 },
          { key: "retention.notification_logs_days", ...days, label: "Nhật ký gửi thông báo", min: 1 },
          { key: "retention.web_vitals_days", ...days, label: "Số đo tốc độ trang", min: 1 },
          { key: "retention.abandoned_upload_hours", kind: "integer", unit: "giờ", label: "Ảnh tải lên dở dang", min: 1 }
        ]
      }
    ]
  }
];

export const fieldId = (field: Pick<SettingField, "key" | "prop">) =>
  field.prop ? field.key + "." + field.prop : field.key;

const isObject = (value: SettingsValue | undefined): value is Record<string, SettingsValue> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const fieldsOf = (section: SettingSection) => section.cards.flatMap(card => card.fields);
const group = new Intl.NumberFormat("vi-VN");

/** What the stored value looks like in its input. */
export function savedValue(field: SettingField, values: Values): FieldValue {
  const stored = values[field.key];
  if (field.key === "payment.methods_enabled") return Array.isArray(stored) && stored.includes(field.prop!);
  const value = field.prop ? (isObject(stored) ? stored[field.prop] : undefined) : stored;
  if (field.kind === "switch") return value === true;
  if (field.kind === "emails") return Array.isArray(value) ? value.join("\n") : "";
  if (field.kind === "voucher-type") return typeof value === "string" ? value : "fixed";
  if (field.kind === "vnd" && typeof value === "number") return group.format(value);
  return value === undefined || value === null ? "" : String(value);
}

function isPhone(value: string): boolean {
  if (!/^\+?[\d\s.\-()]+$/.test(value)) return false;
  const digits = value.replace(/\D/g, "").length;
  return digits >= 8 && digits <= 15;
}

/** Accepts what the Owner naturally types: a Zalo phone number, or a link without `https://`. */
function completeLink(field: SettingField, text: string): string {
  if (field.key === "site.zalo_url" && isPhone(text)) return `https://zalo.me/${text.replace(/\D/g, "")}`;
  return text && !/^[a-z][a-z\d+.-]*:/i.test(text) ? `https://${text}` : text;
}

function normalized(field: SettingField, value: FieldValue): FieldValue {
  if (typeof value === "boolean") return value;
  if (field.kind === "vnd") return value.replaceAll(".", "").trim();
  return field.kind === "url" ? completeLink(field, value.trim()) : value.trim();
}

export function changedFields(section: SettingSection, values: Values, edits: Edits): SettingField[] {
  return fieldsOf(section).filter(field => {
    const edit = edits[fieldId(field)];
    return edit !== undefined && normalized(field, edit) !== normalized(field, savedValue(field, values));
  });
}

/**
 * What was typed, together with the saved copy it was typed over. Saving sends the version of that copy, never a
 * newer one that was only fetched in the background, so another person's change is refused instead of overwritten.
 */
export interface SettingsDraft {
  readonly base: SettingsGroup;
  readonly edits: Edits;
  /** Fields somebody else changed since the typing began. */
  readonly changedElsewhere: readonly string[];
}

/** Moves what was typed onto a newer saved copy; nothing is returned when that copy already says the same. */
export function rebaseDraft(section: SettingSection, draft: SettingsDraft, latest: SettingsGroup): SettingsDraft | undefined {
  if (!changedFields(section, latest.values, draft.edits).length) return undefined;
  const moved = fieldsOf(section)
    .filter(field => savedValue(field, latest.values) !== savedValue(field, draft.base.values))
    .map(fieldId);
  return { base: latest, edits: draft.edits, changedElsewhere: [...new Set([...draft.changedElsewhere, ...moved])] };
}

/** The saved value in words, for the note beside a field somebody else changed. */
export function savedText(field: SettingField, values: Values): string {
  const saved = savedValue(field, values);
  if (typeof saved === "boolean") return saved ? "bật" : "tắt";
  if (field.kind === "asset") return saved ? "ảnh khác" : "không có ảnh";
  if (field.kind === "voucher-type") return saved === "percent" ? "giảm theo phần trăm" : "giảm số tiền cố định";
  return saved.split("\n").join(", ") || "để trống";
}

export type ParsedSettings =
  | { readonly ok: true; readonly values: Record<string, SettingsValue> }
  | { readonly ok: false; readonly errors: Readonly<Record<string, string>> };

/** Reads the form into the exact shape the API accepts, only for keys that changed. */
export function parseSettings(section: SettingSection, values: Values, edits: Edits): ParsedSettings {
  const errors: Record<string, string> = {};
  const result: Record<string, SettingsValue> = {};
  const keys = new Set(changedFields(section, values, edits).map(field => field.key));

  for (const key of keys) {
    const fields = fieldsOf(section).filter(field => field.key === key);
    const parsed: Record<string, SettingsValue> = {};
    for (const field of fields) {
      const id = fieldId(field);
      const outcome = parseField(field, edits[id] ?? savedValue(field, values));
      if ("error" in outcome) errors[id] = outcome.error;
      else parsed[field.prop ?? ""] = outcome.value;
    }
    if (fields.some(field => errors[fieldId(field)])) continue;

    if (key === "payment.methods_enabled") {
      const methods = fields.map(field => field.prop!).filter(method => parsed[method]);
      if (!methods.length) errors[fieldId(fields[0]!)] = "Bật ít nhất một phương thức thanh toán.";
      result[key] = methods;
      continue;
    }
    if (key === "referral.reward_voucher" && parsed.type === "percent" && Number(parsed.value) > 100) {
      errors[key + ".value"] = "Giảm theo phần trăm tối đa là 100.";
    }
    if ("min" in parsed && "max" in parsed && Number(parsed.min) > Number(parsed.max)) {
      errors[key + ".max"] = "Số ngày lâu nhất phải bằng hoặc lớn hơn số ngày nhanh nhất.";
    }
    result[key] = fields[0]!.prop ? parsed : parsed[""]!;
  }

  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, values: result };
}

function parseField(field: SettingField, input: FieldValue): { value: SettingsValue } | { error: string } {
  if (typeof input === "boolean") return { value: input };
  const text = input.trim();

  if (field.kind === "emails") {
    const emails = text.split(/[\s,;]+/).filter(Boolean);
    const wrong = emails.find(email => !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>".]+$/.test(email));
    return wrong ? { error: `"${wrong}" chưa đúng dạng email.` } : { value: [...new Set(emails)] };
  }
  if (!text) return field.nullable ? { value: null } : { error: "Mục này không được để trống." };

  if (field.kind === "integer" || field.kind === "vnd") {
    const digits = field.kind === "vnd" && /^\d{1,3}(\.\d{3})+$/.test(text) ? text.replaceAll(".", "") : text;
    const amount = Number(digits);
    if (!/^\d+$/.test(digits) || !Number.isSafeInteger(amount)) return { error: "Nhập số nguyên, không có chữ hay số thập phân." };
    // int32 is what the days and hours settings are read as.
    const max = field.max ?? (field.kind === "vnd" ? 10_000_000_000 : 100_000);
    const min = field.min ?? 0;
    return amount < min || amount > max ? { error: `Nhập số từ ${group.format(min)} đến ${group.format(max)}.` } : { value: amount };
  }
  if (field.kind === "url") {
    const link = completeLink(field, text);
    try {
      const url = new URL(link);
      if (url.protocol === "https:" && url.hostname.includes(".") && !url.username && !url.password) return { value: link };
    } catch {
      // Reported below.
    }
    return { error: "Nhập liên kết đầy đủ, bắt đầu bằng https://" };
  }
  if (field.kind === "phone") {
    return isPhone(text) ? { value: text } : { error: "Số điện thoại cần từ 8 đến 15 chữ số, ví dụ 0912 345 678." };
  }
  if (field.maxLength && text.length > field.maxLength) return { error: `Tối đa ${field.maxLength} ký tự.` };
  if (field.pattern && !field.pattern.test.test(text)) return { error: field.pattern.message };
  return { value: text };
}
