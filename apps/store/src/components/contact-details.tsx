import type { PublicSettings } from "@/lib/server-api";
import { toSafeHttpsUrl, toSafeTelHref } from "@/components/floating-contact-dock";

const LINK_CLASS =
  "font-medium text-[#1F4437] underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]";

/** Shop details on /trang/lien-he, from the same Admin settings as the footer (BR-SEO-97). */
export function ContactDetails({ settings }: { settings: PublicSettings | null }) {
  const site = settings?.site;
  const hotline = site?.hotline?.trim();
  const address = site?.address?.trim();
  const openingHours = site?.openingHours?.trim();
  const telHref = toSafeTelHref(hotline);
  const zaloUrl = toSafeHttpsUrl(site?.zaloUrl);
  const facebookUrl = toSafeHttpsUrl(site?.facebookUrl);

  const rows = [
    hotline
      ? { label: "Điện thoại", value: telHref ? <a href={telHref} className={LINK_CLASS}>{hotline}</a> : hotline }
      : null,
    address ? { label: "Địa chỉ", value: address } : null,
    openingHours ? { label: "Giờ làm việc", value: openingHours } : null,
    zaloUrl
      ? { label: "Zalo", value: <a href={zaloUrl} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>Nhắn Zalo cho cửa hàng</a> }
      : null,
    facebookUrl
      ? { label: "Facebook", value: <a href={facebookUrl} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>Trang Facebook của cửa hàng</a> }
      : null
  ].filter((row) => row !== null);
  if (rows.length === 0) return null;

  return (
    <dl className="mb-6 divide-y divide-[#EAEAEA] border-b border-[#EAEAEA] text-[15px] text-[#222222]">
      {rows.map((row) => (
        <div key={row.label} className="flex flex-col gap-1 py-3 sm:flex-row sm:gap-4">
          <dt className="shrink-0 text-[#474747] sm:w-32">{row.label}</dt>
          <dd className="min-w-0 break-words">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
