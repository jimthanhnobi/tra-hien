export function RichHtml({
  html,
  className = ""
}: {
  html: string | null | undefined;
  className?: string;
}) {
  if (!html || html.trim().length === 0) return null;
  return (
    <div
      className={`prose-store break-words text-[15px] text-[#222222] ${className}`.trim()}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
