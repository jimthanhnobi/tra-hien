import { revalidateTag } from "next/cache";
import { validateRevalidateTags, verifyRevalidateSecret } from "@/lib/revalidate";
import { clearRedirectCache } from "@/lib/seo/redirect-cache";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const secretResult = verifyRevalidateSecret(
    request.headers.get("x-revalidate-secret"),
    process.env.REVALIDATE_SECRET
  );

  if (!secretResult.ok) {
    return Response.json(
      { code: secretResult.code },
      { status: secretResult.status, headers: { "Cache-Control": "no-store" } }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { code: "validation_failed", detail: "Request body must be valid JSON." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const validation = validateRevalidateTags(body);
  if (!validation.ok) {
    return Response.json(
      { code: "validation_failed", detail: validation.error },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  for (const tag of validation.tags) {
    revalidateTag(tag, { expire: 0 });
    if (tag === "redirects") {
      clearRedirectCache();
    }
  }

  return Response.json(
    { revalidated: validation.tags.length, tags: validation.tags },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
