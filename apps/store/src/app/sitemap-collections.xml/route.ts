import { renderChildSitemapResponse } from "@/lib/seo/sitemap-xml";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return renderChildSitemapResponse("collections");
}
