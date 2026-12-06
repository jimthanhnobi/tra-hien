export const RECOMMENDED_ALT_MAX = 125;
export const COVER_MIN_SHORT_EDGE_PX = 1200;

export function toPositiveDim(value: number | string | null | undefined): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return parsed > 0 ? parsed : null;
  }
  return null;
}

function normalizeAltForDuplicateCheck(value: string | null | undefined): string {
  return (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function buildRecommendedAltTemplate(productName?: string | null, materialName?: string | null): string {
  const name = (productName ?? "").trim() || "{tên sản phẩm}";
  const material = (materialName ?? "").trim() || "{chất liệu}";
  return `${name} – ${material} – {góc nhìn}`;
}

export function getProductImageWarnings(
  image: {
    id?: string | null;
    isCover?: boolean;
    altText?: string | null;
    width?: number | string | null;
    height?: number | string | null;
  },
  allImages: ReadonlyArray<{ id?: string | null; altText?: string | null }>
): string[] {
  const warnings: string[] = [];
  const width = toPositiveDim(image.width);
  const height = toPositiveDim(image.height);
  if (image.isCover && width !== null && height !== null && Math.min(width, height) < COVER_MIN_SHORT_EDGE_PX) {
    warnings.push(
      `Ảnh bìa có cạnh ngắn ${Math.min(width, height)} px (< ${COVER_MIN_SHORT_EDGE_PX} px khuyến nghị theo BR-SEO-84).`
    );
  }
  const alt = (image.altText ?? "").trim();
  if (alt.length > RECOMMENDED_ALT_MAX) {
    warnings.push(`ALT dài ${alt.length} ký tự (khuyến nghị ≤ ${RECOMMENDED_ALT_MAX} ký tự theo BR-SEO-83).`);
  }
  const normalized = normalizeAltForDuplicateCheck(alt);
  if (normalized.length > 0) {
    const hasDuplicate = allImages.some(
      other => (image.id ? other.id !== image.id : true) && normalizeAltForDuplicateCheck(other.altText) === normalized
    );
    if (hasDuplicate) {
      warnings.push("ALT trùng với ảnh khác trong cùng sản phẩm (mỗi ảnh nên có ALT riêng theo BR-SEO-83).");
    }
  }
  return warnings;
}
