import Link from "next/link";
import type { PublicSettings, StoreNavigation } from "@/lib/server-api";
import { DEFAULT_BRAND_NAME, LOGO_WORDMARK } from "@/lib/seo/config";
import { CookieSettingsTrigger } from "@/components/cookie-settings-trigger";
import { toSafeHttpsUrl, toSafeTelHref } from "@/components/floating-contact-dock";
import { StoreImage } from "@/components/store-image";

const FOOTER_LINK_CLASS =
  "text-[14px] text-[var(--th-ftr-muted)] transition-colors hover:text-[var(--th-ftr-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]";

/** Nhiều danh mục hơn số này thì chia hai cột, để cột danh mục không dài hơn các cột bên cạnh. */
const SINGLE_COLUMN_MAX = 7;

export function SiteFooter({
  navigation,
  settings
}: {
  navigation: StoreNavigation | null;
  settings: PublicSettings | null;
}) {
  const site = settings?.site;
  const brandName = site?.name?.trim() || DEFAULT_BRAND_NAME;
  const hotline = site?.hotline?.trim() || null;
  const safeTelHref = toSafeTelHref(hotline);
  const address = site?.address?.trim() || null;
  const openingHours = site?.openingHours?.trim() || null;
  const safeZaloUrl = toSafeHttpsUrl(site?.zaloUrl);
  const safeFacebookUrl = toSafeHttpsUrl(site?.facebookUrl);
  const topCategories = navigation?.categories ?? [];
  const splitCategories = topCategories.length > SINGLE_COLUMN_MAX;

  return (
    <footer className="border-t border-[var(--th-ftr-border)] bg-[var(--th-ftr-bg)] text-[var(--th-ftr-ink)] transition-colors duration-300">
      <div className="mx-auto w-full max-w-[1440px] px-5 pb-11 pt-14 sm:px-8 lg:px-[52px] lg:pb-[44px] lg:pt-[72px]">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-2 lg:grid-cols-[1.1fr_1.4fr_0.9fr_1.1fr]">
          <div className="space-y-4">
            <Link
              href="/"
              className="group inline-flex items-center gap-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--tea-btn)]"
            >
              <span className="relative h-[52px] w-[52px] shrink-0">
                <StoreImage
                  src="/images/logo-tam-giao-mark.png"
                  alt={brandName}
                  width={52}
                  height={52}
                  sizes="52px"
                  loading="eager"
                  className="th-ftr-logo-light h-full w-full object-contain"
                />
                <StoreImage
                  src="/images/logo-tam-giao-mark-light.png"
                  alt={brandName}
                  width={52}
                  height={52}
                  sizes="52px"
                  loading="eager"
                  className="th-ftr-logo-dark h-full w-full object-contain"
                />
              </span>
              <div>
                <p className="font-serif-store text-[20px] font-normal leading-snug text-[var(--th-ftr-ink)] transition-colors group-hover:text-[var(--th-ftr-accent)]">
                  {LOGO_WORDMARK}
                </p>
                <p className="mt-0.5 text-[13.5px] text-[var(--th-ftr-muted)]">
                  Thưởng trà, thưởng an nhiên.
                </p>
              </div>
            </Link>

            {hotline || address || openingHours ? (
              <ul className="space-y-2 text-[14px] text-[var(--th-ftr-muted)]">
                {hotline ? (
                  <li>
                    Hotline:{" "}
                    {safeTelHref ? (
                      <a href={safeTelHref} className={FOOTER_LINK_CLASS}>
                        {hotline}
                      </a>
                    ) : (
                      hotline
                    )}
                  </li>
                ) : null}
                {address ? <li>Địa chỉ: {address}</li> : null}
                {openingHours ? <li>Giờ mở cửa: {openingHours}</li> : null}
              </ul>
            ) : null}

            {safeFacebookUrl || safeZaloUrl ? (
              <div className="flex flex-wrap gap-4">
                {safeZaloUrl ? (
                  <a
                    href={safeZaloUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={FOOTER_LINK_CLASS}
                  >
                    Zalo tư vấn
                  </a>
                ) : null}
                {safeFacebookUrl ? (
                  <a
                    href={safeFacebookUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={FOOTER_LINK_CLASS}
                  >
                    Facebook
                  </a>
                ) : null}
              </div>
            ) : null}
          </div>

          <div>
            <h2 className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[var(--th-ftr-ink)]">
              Danh mục trà cụ
            </h2>
            <ul
              className={splitCategories ? "mt-4 grid grid-flow-col grid-cols-2 gap-x-5 gap-y-2.5" : "mt-4 space-y-2.5"}
              style={splitCategories ? { gridTemplateRows: `repeat(${Math.ceil(topCategories.length / 2)}, auto)` } : undefined}
            >
              {topCategories.length > 0 ? (
                topCategories.map((cat) => (
                  <li key={cat.slug}>
                    <Link href={`/danh-muc/${cat.slug}`} className={FOOTER_LINK_CLASS}>
                      {cat.name}
                    </Link>
                  </li>
                ))
              ) : (
                <li>
                  <Link href="/cua-hang" className={FOOTER_LINK_CLASS}>
                    Khám phá sản phẩm
                  </Link>
                </li>
              )}
            </ul>
          </div>

          <div>
            <h2 className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[var(--th-ftr-ink)]">
              Khám phá
            </h2>
            <ul className="mt-4 space-y-2.5">
              <li>
                <Link href="/chat-lieu" className={FOOTER_LINK_CLASS}>
                  Chất liệu &amp; chất đất
                </Link>
              </li>
              <li>
                <Link href="/nghe-nhan" className={FOOTER_LINK_CLASS}>
                  Nghệ nhân chế tác
                </Link>
              </li>
              <li>
                <Link href="/kien-thuc" className={FOOTER_LINK_CLASS}>
                  Kiến thức trà đạo
                </Link>
              </li>
              <li>
                <Link href="/tra-cuu-don" className={FOOTER_LINK_CLASS}>
                  Tra cứu đơn hàng
                </Link>
              </li>
              <li>
                <Link href="/tai-khoan" className={FOOTER_LINK_CLASS}>
                  Tài khoản khách hàng
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h2 className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[var(--th-ftr-ink)]">
              Chính sách &amp; Hỗ trợ
            </h2>
            <ul className="mt-4 space-y-2.5">
              <li>
                <Link href="/trang/gioi-thieu" className={FOOTER_LINK_CLASS}>
                  Giới thiệu {brandName}
                </Link>
              </li>
              <li>
                <Link href="/trang/lien-he" className={FOOTER_LINK_CLASS}>
                  Liên hệ
                </Link>
              </li>
              <li>
                <Link href="/trang/cau-hoi-thuong-gap" className={FOOTER_LINK_CLASS}>
                  Câu hỏi thường gặp
                </Link>
              </li>
              <li>
                <Link href="/trang/chinh-sach-doi-tra" className={FOOTER_LINK_CLASS}>
                  Chính sách đổi trả &amp; bảo hành vận chuyển
                </Link>
              </li>
              <li>
                <Link href="/trang/chinh-sach-van-chuyen" className={FOOTER_LINK_CLASS}>
                  Chính sách giao hàng
                </Link>
              </li>
              <li>
                <Link href="/trang/chinh-sach-thanh-toan" className={FOOTER_LINK_CLASS}>
                  Chính sách thanh toán
                </Link>
              </li>
              <li>
                <Link href="/trang/chinh-sach-bao-mat" className={FOOTER_LINK_CLASS}>
                  Chính sách bảo mật thông tin
                </Link>
              </li>
              <li>
                <Link href="/trang/dieu-khoan-su-dung" className={FOOTER_LINK_CLASS}>
                  Điều khoản sử dụng
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-col items-start justify-between gap-3 border-t border-[var(--th-ftr-border)] pb-16 pt-6 text-[13px] text-[var(--th-ftr-muted)] sm:flex-row sm:items-center sm:pr-20 md:pb-0 2xl:pr-0">
          <p>© {new Date().getFullYear()} {brandName}</p>
          <div className="flex flex-wrap items-center gap-4">
            <span>Ấm tử sa và trà cụ tuyển chọn</span>
            {/* Cookie preferences trigger wired for P3-18 consent management */}
            <div data-cookie-settings-slot="p3-18" className="flex items-center">
              <CookieSettingsTrigger />
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
}
