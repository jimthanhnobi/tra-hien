export function PromoBadgeOverlay({
  kind,
  label
}: {
  kind: "sale" | "bestseller" | "hot";
  label: string;
}) {
  const subTag = kind === "sale" ? "ƯU ĐÃI" : kind === "bestseller" ? "TOP" : "NỔI BẬT";
  return (
    <span
      data-testid="card-promo-ribbon"
      aria-hidden="true"
      className={`th-promo-badge th-promo-badge-${kind}`}
    >
      <span className="th-promo-cord" />
      <span className="th-promo-eyelet" />
      <span className="th-promo-body">
        <span className="th-promo-sub">{subTag}</span>
        <span className="th-promo-text">{label}</span>
      </span>
    </span>
  );
}
