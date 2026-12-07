import type { NextRequest } from "next/server";
import { resolveApiInternalBaseUrl } from "@/lib/server-api";

export const dynamic = "force-dynamic";

const ALLOWED_TOP_SEGMENTS = new Set(["store", "account"]);

const FORWARDED_REQUEST_HEADERS = [
  "accept",
  "accept-language",
  "content-type",
  "cookie",
  "x-csrf-token",
  "idempotency-key",
  "idempotency-mode",
  "x-correlation-id",
  "user-agent",
  "origin",
  "referer",
  "x-forwarded-for",
  "x-forwarded-proto",
  "x-forwarded-host"
];

const FORWARDED_RESPONSE_HEADERS = [
  "content-type",
  "cache-control",
  "location",
  "x-correlation-id",
  "retry-after",
  "vary"
];

export function buildUpstreamUrl(baseUrl: string, segments: string[], search: string): string | null {
  if (segments.length === 0) return null;
  const top = segments[0];
  if (!ALLOWED_TOP_SEGMENTS.has(top)) return null;
  // GAP-P317-01 & GAP-P5-04: server-to-server internal endpoints must NEVER be reachable via public proxy.
  if (top === "store" && segments[1]?.toLowerCase() === "not-found") {
    return null;
  }
  if (
    top === "store" &&
    segments[1]?.toLowerCase() === "links" &&
    segments[3]?.toLowerCase() === "click"
  ) {
    return null;
  }
  for (const segment of segments) {
    if (!segment || segment === "." || segment === ".." || segment.includes("\\") || segment.includes("\0")) {
      return null;
    }
  }
  const encodedPath = segments.map((s) => encodeURIComponent(s)).join("/");
  return `${baseUrl}/api/v1/${encodedPath}${search}`;
}

async function proxyRequest(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> }
): Promise<Response> {
  const baseUrl = resolveApiInternalBaseUrl();
  if (!baseUrl) {
    return Response.json(
      {
        title: "Dịch vụ API chưa được cấu hình",
        status: 503,
        code: "api_unavailable",
        detail: "API_INTERNAL_URL chưa được cấu hình trên máy chủ cửa hàng."
      },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  const { path } = await context.params;
  const upstreamUrl = buildUpstreamUrl(baseUrl, path ?? [], request.nextUrl.search);
  if (!upstreamUrl) {
    return Response.json(
      { title: "Not Found", status: 404, code: "not_found" },
      { status: 404, headers: { "Cache-Control": "no-store" } }
    );
  }

  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }

  const method = request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
  const body = hasBody ? await request.arrayBuffer() : undefined;

  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      method,
      headers,
      body: body && body.byteLength > 0 ? body : undefined,
      redirect: "manual",
      cache: "no-store"
    });
  } catch {
    return Response.json(
      {
        title: "Không thể kết nối máy chủ API",
        status: 502,
        code: "bad_gateway",
        detail: "Máy chủ dữ liệu tạm thời không phản hồi."
      },
      { status: 502, headers: { "Cache-Control": "no-store" } }
    );
  }

  const outHeaders = new Headers();
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const value = upstream.headers.get(name);
    if (value !== null) outHeaders.set(name, value);
  }
  if (!outHeaders.has("cache-control")) {
    outHeaders.set("cache-control", "no-store");
  }
  const cookies = typeof upstream.headers.getSetCookie === "function" ? upstream.headers.getSetCookie() : [];
  for (const cookie of cookies) {
    outHeaders.append("set-cookie", cookie);
  }

  const responseBody = method === "HEAD" || upstream.status === 204 || upstream.status === 304
    ? null
    : await upstream.arrayBuffer();

  return new Response(responseBody, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: outHeaders
  });
}

export const GET = proxyRequest;
export const POST = proxyRequest;
export const PUT = proxyRequest;
export const PATCH = proxyRequest;
export const DELETE = proxyRequest;
export const HEAD = proxyRequest;
export const OPTIONS = proxyRequest;
