import Link from "next/link";
import type { PublicSettings, StoreNavigation } from "@/lib/server-api";

export function SiteFooter({
  navigation,
  settings
}: {
  navigation: StoreNavigation | null;
  settings: PublicSettings | null;
}) {
  const site = settings?.site;
  const brandName = site?.name?.trim() || "Trà Hiên";
  const topCategories = navigation?.categories ?? [];

  return (
    <footer className="mt-16 border-t border-[#DFD6C8] bg-[#F3EDE4] text-[#1C1917]">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-2 lg:grid-cols-4">
        <div>
          <p className="font-serif-store text-lg font-bold text-[#1C1917]">{brandName}</p>
          <p className="mt-2 text-sm text-[#57534E]">
            Trà cụ thủ công tuyển chọn, minh bạch chất đất, thông số và nghệ nhân chế tác.
          </p>
          <ul className="mt-4 space-y-1.5 text-sm text-[#1C1917]">
            {site?.hotline ? (
              <li>
                Hotline:{" "}
                <a href={`tel:${site.hotline.replace(/\s+/g, "")}`} className="font-medium text-[#7C2D12] hover:underline">
                  {site.hotline}
                </a>
              </li>
            ) : null}
            {site?.address ? <li>Địa chỉ: {site.address}</li> : null}
            {site?.openingHours ? <li>Giờ mở cửa: {site.openingHours}</li> : null}
          </ul>
          <div className="mt-4 flex flex-wrap gap-3 text-sm">
            {site?.zaloUrl ? (
              <a
                href={site.zaloUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-[#7C2D12] hover:underline"
              >
                Zalo tư vấn
              </a>
            ) : null}
            {site?.facebookUrl ? (
              <a
                href={site.facebookUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-[#7C2D12] hover:underline"
              >
                Facebook
              </a>
            ) : null}
          </div>
        </div>

        <div>
          <h2 className="text-sm font-bold uppercase tracking-wider text-[#1C1917]">Danh mục trà cụ</h2>
          <ul className="mt-3 space-y-2 text-sm">
            {topCategories.length > 0 ? (
              topCategories.map((cat) => (
                <li key={cat.slug}>
                  <Link href={`/danh-muc/${cat.slug}`} className="text-[#57534E] hover:text-[#7C2D12] hover:underline">
                    {cat.name}
                  </Link>
                </li>
              ))
            ) : (
              <li>
                <Link href="/tim-kiem" className="text-[#57534E] hover:text-[#7C2D12] hover:underline">
                  Khám phá sản phẩm
                </Link>
              </li>
            )}
          </ul>
        </div>

        <div>
          <h2 className="text-sm font-bold uppercase tracking-wider text-[#1C1917]">Khám phá</h2>
          <ul className="mt-3 space-y-2 text-sm">
            <li>
              <Link href="/chat-lieu" className="text-[#57534E] hover:text-[#7C2D12] hover:underline">
                Chất liệu &amp; chất đất
              </Link>
            </li>
            <li>
              <Link href="/nghe-nhan" className="text-[#57534E] hover:text-[#7C2D12] hover:underline">
                Nghệ nhân chế tác
              </Link>
            </li>
            <li>
              <Link href="/kien-thuc" className="text-[#57534E] hover:text-[#7C2D12] hover:underline">
                Kiến thức trà đạo
              </Link>
            </li>
            <li>
              <Link href="/tra-cuu-don" className="text-[#57534E] hover:text-[#7C2D12] hover:underline">
                Tra cứu đơn hàng
              </Link>
            </li>
            <li>
              <Link href="/tai-khoan" className="text-[#57534E] hover:text-[#7C2D12] hover:underline">
                Tài khoản khách hàng
              </Link>
            </li>
          </ul>
        </div>

        <div>
          <h2 className="text-sm font-bold uppercase tracking-wider text-[#1C1917]">Chính sách &amp; Hỗ trợ</h2>
          <ul className="mt-3 space-y-2 text-sm">
            <li>
              <Link href="/trang/gioi-thieu" className="text-[#57534E] hover:text-[#7C2D12] hover:underline">
                Giới thiệu {brandName}
              </Link>
            </li>
            <li>
              <Link href="/trang/chinh-sach-doi-tra" className="text-[#57534E] hover:text-[#7C2D12] hover:underline">
                Chính sách đổi trả &amp; bảo hành vận chuyển
              </Link>
            </li>
            <li>
              <Link href="/trang/chinh-sach-van-chuyen" className="text-[#57534E] hover:text-[#7C2D12] hover:underline">
                Chính sách giao hàng &amp; thanh toán
              </Link>
            </li>
            <li>
              <Link href="/trang/chinh-sach-bao-mat" className="text-[#57534E] hover:text-[#7C2D12] hover:underline">
                Chính sách bảo mật thông tin
              </Link>
            </li>
            <li>
              <Link href="/trang/dieu-khoan-su-dung" className="text-[#57534E] hover:text-[#7C2D12] hover:underline">
                Điều khoản sử dụng
              </Link>
            </li>
          </ul>
        </div>
      </div>

      <div className="border-t border-[#DFD6C8]">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-3 px-4 py-4 text-xs text-[#57534E] sm:flex-row sm:items-center sm:px-6">
          <p>© {new Date().getFullYear()} {brandName}. Bảo lưu mọi quyền.</p>
          {/* Dedicated cookie preferences slot reserved for P3-18 consent management */}
          <div data-cookie-settings-slot="p3-18" className="flex items-center gap-3">
            <Link
              href="/trang/chinh-sach-bao-mat#cookie"
              data-testid="footer-cookie-settings"
              className="rounded border border-[#DFD6C8] bg-white px-2.5 py-1 font-medium text-[#1C1917] hover:border-[#7C2D12] hover:text-[#7C2D12]"
            >
              Cài đặt cookie
            </Link>
          </div>
        </div>
      </div>
    </footer>
  );
}
