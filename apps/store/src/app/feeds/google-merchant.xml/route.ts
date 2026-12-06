import { renderGoogleMerchantFeedResponse } from "@/lib/seo/merchant-feed-xml";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return renderGoogleMerchantFeedResponse();
}
