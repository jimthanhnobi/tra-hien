import type {
  AccountConsentItemView,
  AccountPutConsentsRequest
} from "@/lib/browser-api";

export type AccountConsentChannel = AccountConsentItemView["channel"];
export type AccountConsentPurpose = AccountConsentItemView["purpose"];

export const ACCOUNT_CONSENT_CHANNELS: ReadonlyArray<{
  code: AccountConsentChannel;
  label: string;
  description: string;
}> = [
  {
    code: "zalo_personal",
    label: "Zalo cá nhân",
    description: "Tin nhắn giới thiệu thủ công từ Trà Tâm Giao qua Zalo."
  },
  {
    code: "email",
    label: "Email",
    description: "Bản tin gửi tới địa chỉ email đã đăng ký trong tài khoản."
  },
  {
    code: "sms",
    label: "Tin nhắn SMS",
    description: "Tin nhắn văn bản gửi tới số điện thoại tài khoản của bạn."
  },
  {
    code: "zalo_oa",
    label: "Zalo OA",
    description: "Thông báo qua tài khoản Zalo Official Account của Trà Tâm Giao."
  }
];

export const ACCOUNT_CONSENT_PURPOSES: ReadonlyArray<{
  code: AccountConsentPurpose;
  label: string;
  description: string;
}> = [
  {
    code: "marketing_new_products",
    label: "Sản phẩm mới",
    description: "Tác phẩm mới về, đợt trà theo mùa và ấm độc bản."
  },
  {
    code: "marketing_promotions",
    label: "Khuyến mãi & ưu đãi",
    description: "Chương trình ưu đãi, mã giảm giá và sự kiện trà."
  }
];

export function consentPairKey(
  channel: AccountConsentChannel,
  purpose: AccountConsentPurpose
): string {
  return `${channel}:${purpose}`;
}

export function buildConsentDraft(
  items: ReadonlyArray<AccountConsentItemView>
): Record<string, boolean> {
  const draft: Record<string, boolean> = {};
  for (const ch of ACCOUNT_CONSENT_CHANNELS) {
    for (const p of ACCOUNT_CONSENT_PURPOSES) {
      draft[consentPairKey(ch.code, p.code)] = false;
    }
  }
  for (const item of items) {
    draft[consentPairKey(item.channel, item.purpose)] = item.granted;
  }
  return draft;
}

export function countWithdrawnTransitions(
  currentItems: ReadonlyArray<AccountConsentItemView>,
  draft: Readonly<Record<string, boolean>>
): number {
  let count = 0;
  for (const item of currentItems) {
    const key = consentPairKey(item.channel, item.purpose);
    if (item.granted && draft[key] === false) {
      count += 1;
    }
  }
  return count;
}

export function buildConsentPutPayload(
  draft: Readonly<Record<string, boolean>>
): AccountPutConsentsRequest {
  const items: AccountPutConsentsRequest["items"] = [];
  for (const ch of ACCOUNT_CONSENT_CHANNELS) {
    for (const p of ACCOUNT_CONSENT_PURPOSES) {
      items.push({
        channel: ch.code,
        purpose: p.code,
        granted: Boolean(draft[consentPairKey(ch.code, p.code)])
      });
    }
  }
  return { items };
}

export function consentStatusLabel(status: AccountConsentItemView["status"]): string {
  switch (status) {
    case "granted":
      return "Đang nhận";
    case "revoked":
      return "Đã rút đồng ý";
    default:
      return "Chưa đăng ký";
  }
}

export function consentSourceLabel(source: AccountConsentItemView["source"]): string | null {
  switch (source) {
    case "checkout":
      return "Trang thanh toán";
    case "account":
      return "Trang tài khoản";
    case "staff":
      return "Nhân viên ghi nhận";
    case "import":
      return "Danh sách khách cũ";
    case "link":
      return "Liên kết đăng ký";
    default:
      return null;
  }
}
