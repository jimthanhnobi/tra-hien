import { permanentRedirect } from "next/navigation";

export default async function ArticleDetailAliasRedirect({
  params
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  permanentRedirect(`/kien-thuc/${encodeURIComponent(slug)}`);
}
