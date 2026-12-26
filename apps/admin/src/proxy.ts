import { NextResponse, type NextRequest } from "next/server";
import { buildAdminContentSecurityPolicy } from "./lib/csp";

const HEADER = "Content-Security-Policy";

/** Next reads the nonce from the request header and puts it on its own scripts. */
export function proxy(request: NextRequest): NextResponse {
  const policy = buildAdminContentSecurityPolicy(
    Buffer.from(crypto.randomUUID()).toString("base64"),
    process.env.NODE_ENV === "development"
  );
  const headers = new Headers(request.headers);
  headers.set(HEADER, policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set(HEADER, policy);
  return response;
}

export const config = { matcher: ["/((?!api/|_next/static|_next/image).*)"] };
