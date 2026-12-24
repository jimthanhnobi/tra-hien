import { formatVnd } from "@/lib/format";

export function PdpAvailabilityBadges({
  availability,
  lowStock,
  fallbackText
}: {
  availability: string;
  lowStock?: boolean;
  fallbackText: string;
}) {
  const m =
    availability === "in_stock"
      ? ["in", "ok", "Còn hàng"]
      : availability === "out_of_stock"
        ? ["out", "out", "Hết hàng"]
        : availability === "sold"
          ? ["sold", "sold", "Đã bán"]
          : null;
  return (
    <>
      <span data-testid="pdp-availability" className={m ? `th-pdp-badge th-pdp-badge-${m[0]}` : "th-pdp-badge-fallback"}>
        {m ? <span aria-hidden="true" className={`th-status-dot th-status-dot-${m[1]}`} /> : null}
        {m ? m[2] : fallbackText}
      </span>
      {availability === "in_stock" && lowStock ? (
        <span className="th-pdp-badge th-pdp-badge-low">
          <span aria-hidden="true" className="th-status-dot th-status-dot-warn" />Sắp hết hàng
        </span>
      ) : null}
    </>
  );
}

type SpecAttribute = { code: string; name: string; formatted: string };

/** The rows of a variant, then those of the product that the variant does not state itself. */
export function PdpSpecRows({ variant = [], product }: { variant?: SpecAttribute[]; product: SpecAttribute[] }) {
  const stated = new Set(variant.map((attr) => attr.code));
  return [...variant, ...product.filter((attr) => !stated.has(attr.code))].map((attr) => (
    <div key={attr.code} className="th-pdp-spec-row">
      <dt>{attr.name}</dt>
      <dd>{attr.formatted}</dd>
    </div>
  ));
}

export function PdpPrice({ effectiveVnd, originalVnd }: { effectiveVnd: number; originalVnd: number | null }) {
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <span className="th-pdp-price" data-testid="pdp-effective-price">{formatVnd(effectiveVnd)}</span>
      {originalVnd !== null && originalVnd > effectiveVnd ? (
        <span className="th-pdp-orig-price" data-testid="pdp-original-price">{formatVnd(originalVnd)}</span>
      ) : null}
    </div>
  );
}

export function PdpSkuRow({ sku }: { sku: string }) {
  return (
    <div className="th-pdp-spec-row">
      <dt>Mã sản phẩm</dt>
      <dd><span className="font-mono text-xs text-[#1F1E1C]" data-testid="pdp-selected-sku">{sku}</span></dd>
    </div>
  );
}
