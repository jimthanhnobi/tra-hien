"use client";

import Link from "next/link";
import { OosCrestOverlay } from "@/components/ui/oos-crest-overlay";
export { OosCrestOverlay };

export function PdpContactBadge({
  isSold,
  safeZaloUrl,
  safeTelHref
}: {
  isSold: boolean;
  safeZaloUrl: string | null;
  safeTelHref: string | null;
}) {
  const label = isSold ? "Liên hệ tìm mẫu tương tự" : "Liên hệ tư vấn";
  const msg = (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
      <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
    </svg>
  );
  if (safeZaloUrl) {
    return (
      <a href={safeZaloUrl} target="_blank" rel="noopener noreferrer" data-testid="pdp-contact-badge" className="th-pdp-contact-btn">
        {msg}
        {label}
      </a>
    );
  }
  if (safeTelHref) {
    return (
      <a href={safeTelHref} data-testid="pdp-contact-badge" className="th-pdp-contact-btn">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5 shrink-0" aria-hidden="true">
          <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
        </svg>
        {label}
      </a>
    );
  }
  return (
    <Link href="/trang/lien-he" data-testid="pdp-contact-badge" className="th-pdp-contact-btn">
      {msg}
      {label}
    </Link>
  );
}

export default function ProductUnavailablePanel({
  mode = "panel",
  isSold = false,
  brandName = "Trà Tâm Giao",
  safeZaloUrl = null,
  safeTelHref = null,
  hotline,
  feedback,
  video,
  loopVideo = false,
  onVideoEnded
}: {
  mode?: "panel" | "overlay" | "contact" | "feedback" | "video";
  isSold?: boolean;
  brandName?: string;
  safeZaloUrl?: string | null;
  safeTelHref?: string | null;
  hotline?: string | null;
  feedback?: { type: "success" | "error"; message: string } | null;
  video?: { id: string; videoSrc: string; posterSrc: string } | null;
  loopVideo?: boolean;
  onVideoEnded?: () => void;
}) {
  if (mode === "overlay") return <OosCrestOverlay isSold={isSold} testId="pdp-out-of-stock-overlay" />;
  if (mode === "contact") return <PdpContactBadge isSold={isSold} safeZaloUrl={safeZaloUrl} safeTelHref={safeTelHref} />;
  if (mode === "video" && video) {
    return (
      <div className="relative aspect-square w-full overflow-hidden bg-[#18110D]">
        <video
          key={video.id}
          src={video.videoSrc}
          poster={video.posterSrc}
          autoPlay
          muted
          controls
          playsInline
          loop={loopVideo}
          onEnded={onVideoEnded}
          className="h-full w-full object-cover"
          data-testid="pdp-gallery-video-video"
        />
      </div>
    );
  }
  if (mode === "feedback" && feedback) {
    return (
      <div
        role={feedback.type === "error" ? "alert" : "status"}
        data-testid="pdp-cart-feedback"
        className={`th-pdp-fb ${feedback.type === "success" ? "th-pdp-fb-ok" : "th-pdp-fb-err"}`}
      >
        <span className="flex items-center gap-2">
          {feedback.type === "success" ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4 shrink-0" aria-hidden="true">
              <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm-3 10 2 2 4-4" />
            </svg>
          ) : null}
          {feedback.message}
        </span>
        {feedback.type === "success" ? (
          <Link href="/gio-hang" className="font-semibold text-[#8A4B16] transition-colors hover:text-[#3B1F11]">
            Xem giỏ hàng
          </Link>
        ) : null}
      </div>
    );
  }
  if (isSold) {
    return (
      <div
        data-testid="pdp-sold-unique-notice"
        className="rounded-none border border-[#3B1F11] bg-[#FAF6F0] p-4"
      >
        <p className="text-sm font-semibold text-[#0A0A0A]">
          Tác phẩm độc bản này đã có chủ sở hữu.
        </p>
        <p className="mt-1 text-xs text-[#474747]">
          Mời bạn tham khảo các tác phẩm tương tự còn hàng bên dưới hoặc liên hệ để tìm mẫu cùng chất đất/nghệ nhân.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-none border border-[#EAEAEA] bg-[#FAF6F0] p-4">
      <p className="text-sm font-semibold text-[#0A0A0A]">Phiên bản này hiện tạm hết hàng.</p>
      <p className="mt-1 text-xs text-[#474747]">
        Nhắn tin cho {brandName} để nhận thông báo ngay khi có đợt hàng mới.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {safeZaloUrl ? (
          <a
            href={safeZaloUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-[8px] bg-[#3B1F11] px-4 py-2 text-xs font-bold uppercase tracking-wide text-white transition-colors hover:bg-[#9E661F]"
          >
            Báo khi có hàng qua Zalo
          </a>
        ) : (
          <Link
            href="/trang/lien-he"
            className="rounded-[8px] bg-[#3B1F11] px-4 py-2 text-xs font-bold uppercase tracking-wide text-white transition-colors hover:bg-[#9E661F]"
          >
            Báo khi có hàng
          </Link>
        )}
        {hotline && safeTelHref ? (
          <a
            href={safeTelHref}
            className="rounded-[2px] border border-[#CCCCCC] bg-white px-4 py-2 text-xs font-semibold text-[#0A0A0A] transition-colors hover:border-[#3B1F11] hover:text-[#3B1F11]"
          >
            Gọi {hotline}
          </a>
        ) : null}
      </div>
    </div>
  );
}
