"use client";

/**
 * Shown when the layout itself fails, so nothing of the shop (styles, header) can be counted on.
 * Without this file every page also ships the larger English error page of Next.js.
 */
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="vi">
      <body style={{ textAlign: "center", padding: "20vh 16px" }}>
        <h1>Không thể tải trang lúc này</h1>
        <p>Vui lòng thử lại sau ít phút.</p>
        <button type="button" onClick={() => reset()}>Thử lại</button>
      </body>
    </html>
  );
}
