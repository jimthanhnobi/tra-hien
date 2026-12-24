import Link from "next/link";

export function CookieBannerBody() {
  return (
    <>
      <h2 id="tp-cookie-banner-title" className="text-base font-bold text-[var(--s-ink)]">Tùy chọn cookie phân tích</h2>
      <p className="mt-2 text-sm leading-relaxed text-[var(--s-muted)]">
        Trà Tâm Giao chỉ tải Google Analytics 4 sau khi bạn đồng ý để đo lường trải nghiệm mua sắm (không thu thập tên, SĐT, email hay địa chỉ). Bạn có thể thay đổi hoặc rút lại bất cứ lúc nào tại mục{" "}
        <strong className="font-semibold text-[var(--s-ink)]">Cài đặt cookie</strong> ở chân trang hoặc xem{" "}
        <Link href="/trang/chinh-sach-bao-mat" className="font-semibold text-[#8A4B16] transition-colors hover:text-[#3B1F11]">Chính sách bảo mật</Link>.
      </p>
    </>
  );
}
