import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";
import { DEFAULT_BRAND_NAME, resolveSiteHost } from "@/lib/seo/config";

export const dynamic = "force-dynamic";

function cleanParam(value: string | null, maxLen: number): string {
  if (!value) return "";
  return value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

/**
 * BR-SEO-33: Dynamic 1200x630 Open Graph image route placed at /og (outside /api/*).
 * Accepts safe text query params only (no arbitrary external URL fetching -> zero SSRF risk).
 */
export async function GET(request: NextRequest): Promise<Response> {
  const { searchParams } = request.nextUrl;
  const title =
    cleanParam(searchParams.get("title"), 90) ||
    `${DEFAULT_BRAND_NAME} — Trà cụ thủ công tuyển chọn`;
  const subtitle =
    cleanParam(searchParams.get("subtitle"), 140) ||
    "Ấm tử sa nguyên khoáng, chất đất minh bạch, nghệ nhân chế tác.";
  const badge = cleanParam(searchParams.get("badge"), 40) || DEFAULT_BRAND_NAME.toUpperCase();
  const price = cleanParam(searchParams.get("price"), 32);

  return new ImageResponse(
    (
      <div
        style={{
          width: "1200px",
          height: "630px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 64px",
          background: "linear-gradient(135deg, #FAF7F2 0%, #F3EDE4 55%, #E8DDD0 100%)",
          color: "#1C1917",
          border: "16px solid #7C2D12",
          fontFamily: "serif"
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between"
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              background: "#7C2D12",
              color: "#FAF7F2",
              padding: "10px 24px",
              borderRadius: "999px",
              fontSize: "22px",
              fontWeight: 700,
              letterSpacing: "0.08em"
            }}
          >
            {badge}
          </div>
          {price ? (
            <div
              style={{
                display: "flex",
                background: "#FFFFFF",
                color: "#7C2D12",
                border: "2px solid #7C2D12",
                padding: "10px 24px",
                borderRadius: "12px",
                fontSize: "28px",
                fontWeight: 700
              }}
            >
              {price}
            </div>
          ) : null}
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "20px"
          }}
        >
          <div
            style={{
              fontSize: "54px",
              fontWeight: 700,
              lineHeight: 1.2,
              color: "#1C1917"
            }}
          >
            {title}
          </div>
          <div
            style={{
              fontSize: "26px",
              lineHeight: 1.45,
              color: "#57534E"
            }}
          >
            {subtitle}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            borderTop: "2px solid #DFD6C8",
            paddingTop: "20px",
            fontSize: "22px",
            color: "#7C2D12",
            fontWeight: 600
          }}
        >
          <span>Trà cụ thủ công · Ấm tử sa nguyên khoáng</span>
          <span>{resolveSiteHost()}</span>
        </div>
      </div>
    ),
    {
      width: 1200,
      height: 630,
      headers: {
        "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400"
      }
    }
  );
}
