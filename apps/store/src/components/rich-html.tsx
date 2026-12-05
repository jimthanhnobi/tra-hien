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
      className={`prose-store ${className}`.trim()}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
