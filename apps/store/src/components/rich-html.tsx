import { withImageCaptions } from "@/lib/image-captions";

export function RichHtml({
  html,
  className = "",
  imageCaptions = false
}: {
  html: string | null | undefined;
  className?: string;
  /** Hiện alt của ảnh thành dòng chú thích dưới ảnh. */
  imageCaptions?: boolean;
}) {
  if (!html || html.trim().length === 0) return null;
  return (
    <div
      className={`prose-store break-words text-[15px] text-[#222222] ${className}`.trim()}
      dangerouslySetInnerHTML={{ __html: imageCaptions ? withImageCaptions(html) : html }}
    />
  );
}
