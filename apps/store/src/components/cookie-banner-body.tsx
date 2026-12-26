import Link from "next/link";

export function CookieBannerBody() {
  return (
    <>
      <h2 id="tp-cookie-banner-title" className="text-sm font-bold text-[var(--s-ink)] sm:text-base">Tùy chọn cookie phân tích</h2>
      <p className="mt-1 text-[13px] leading-snug text-[var(--s-muted)] sm:mt-2 sm:text-sm sm:leading-relaxed">
        <span className="hidden sm:inline">Trà Tâm Giao chỉ</span>
        <span className="sm:hidden">Chỉ</span> tải Google Analytics 4 sau khi bạn đồng ý để đo lường trải nghiệm mua sắm (không thu thập tên, SĐT, email hay địa chỉ).{" "}
        <span className="hidden sm:inline">Bạn có thể thay đổi hoặc rút lại bất cứ lúc nào tại mục </span>
        <span className="sm:hidden">Đổi ý tại </span>
        <strong className="font-semibold text-[var(--s-ink)]">Cài đặt cookie</strong>
        <span className="hidden sm:inline"> ở chân trang hoặc xem </span>
        <span className="sm:hidden"> cuối trang. </span>
        <Link href="/trang/chinh-sach-bao-mat" className="font-semibold text-[#8A4B16] transition-colors hover:text-[#3B1F11]">Chính sách bảo mật</Link>.
      </p>
    </>
  );
}
