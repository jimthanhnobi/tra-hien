import http from "node:http";
import https from "node:https";
import net from "node:net";

const SHOP_PUBLIC_API_RE = /^\/api\/v1\/(store|account)(\/|$)/i;
const ADMIN_API_RE = /^\/api\/v1\/admin(\/|$)/i;
const ADMIN_GEO_API_RE = /^\/api\/v1\/store\/provinces(\/|$)/i;

// Every browser here connects from 127.0.0.1. A spec names the visitor in this header, and the proxy turns it into
// X-Forwarded-For the way Caddy does with the real address, so each visitor has their own rate limits.
const VISITOR_IP_HEADER = "x-e2e-visitor-ip";

function forwardRequest(req, res, targetPort, publicHost) {
  const headers = {};
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    const name = req.rawHeaders[i];
    const value = req.rawHeaders[i + 1];
    const lower = name.toLowerCase();
    // Strip untrusted proxy/internal headers from client requests, mirroring Caddyfile.
    if (
      lower === "x-forwarded-for" ||
      lower === "x-forwarded-proto" ||
      lower === "x-forwarded-host" ||
      lower === "x-store-internal-secret" ||
      lower === VISITOR_IP_HEADER ||
      lower === "host"
    ) {
      continue;
    }
    if (headers[lower] === undefined) {
      headers[lower] = value;
    } else if (Array.isArray(headers[lower])) {
      headers[lower].push(value);
    } else {
      headers[lower] = [headers[lower], value];
    }
  }

  headers.host = publicHost;
  headers["x-forwarded-proto"] = "https";
  headers["x-forwarded-host"] = publicHost;
  const visitorIp = req.headers[VISITOR_IP_HEADER];
  headers["x-forwarded-for"] = net.isIPv4(visitorIp ?? "") ? visitorIp : "127.0.0.1";

  const upstreamReq = http.request(
    {
      hostname: "127.0.0.1",
      port: targetPort,
      path: req.url,
      method: req.method,
      headers
    },
    (upstreamRes) => {
      // The API log has no paths, so a refused request would otherwise be hard to name.
      if (upstreamRes.statusCode === 429) {
        console.log(`[e2e-proxy] 429 ${req.method} ${(req.url || "/").split("?")[0]} visitor=${headers["x-forwarded-for"]}`);
      }
      const outHeaders = {};
      for (const [k, v] of Object.entries(upstreamRes.headers)) {
        if (v !== undefined) {
          outHeaders[k] = v;
        }
      }
      res.writeHead(upstreamRes.statusCode || 502, outHeaders);
      upstreamRes.pipe(res);
    }
  );

  upstreamReq.on("error", (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ code: "bad_gateway", detail: err.message }));
    } else {
      res.destroy();
    }
  });

  req.pipe(upstreamReq);
}

/**
 * Starts two HTTPS reverse proxy listeners mimicking infra/caddy/Caddyfile:
 * - shop.e2e.local:<shopHttpsPort>  -> /api/v1/{store,account}/* & /health/ready to API, else Store
 * - admin.e2e.local:<adminHttpsPort> -> /api/v1/admin/* & /api/v1/store/provinces* to API, else Admin
 */
export async function startHttpsReverseProxies({
  certPem,
  keyPem,
  apiPort,
  storePort,
  adminPort,
  shopHttpsPort,
  adminHttpsPort
}) {
  const shopPublicHost = `shop.e2e.local:${shopHttpsPort}`;
  const adminPublicHost = `admin.e2e.local:${adminHttpsPort}`;

  const shopServer = https.createServer({ key: keyPem, cert: certPem }, (req, res) => {
    const pathname = (req.url || "/").split("?")[0];
    if (pathname === "/health/ready" || SHOP_PUBLIC_API_RE.test(pathname)) {
      forwardRequest(req, res, apiPort, shopPublicHost);
      return;
    }
    if (pathname.startsWith("/api/")) {
      res.writeHead(404, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ code: "not_found" }));
      return;
    }
    forwardRequest(req, res, storePort, shopPublicHost);
  });

  const adminServer = https.createServer({ key: keyPem, cert: certPem }, (req, res) => {
    const pathname = (req.url || "/").split("?")[0];
    if (ADMIN_API_RE.test(pathname) || ADMIN_GEO_API_RE.test(pathname)) {
      forwardRequest(req, res, apiPort, adminPublicHost);
      return;
    }
    if (pathname.startsWith("/api/")) {
      res.writeHead(404, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ code: "not_found" }));
      return;
    }
    forwardRequest(req, res, adminPort, adminPublicHost);
  });

  await Promise.all([
    new Promise((resolve, reject) => {
      shopServer.once("error", reject);
      shopServer.listen(shopHttpsPort, "127.0.0.1", resolve);
    }),
    new Promise((resolve, reject) => {
      adminServer.once("error", reject);
      adminServer.listen(adminHttpsPort, "127.0.0.1", resolve);
    })
  ]);

  function closeServerWithTimeout(server, timeoutMs = 3000) {
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(done, timeoutMs);
      timer.unref();
      server.close(done);
      server.closeAllConnections?.();
    });
  }

  return {
    shopOrigin: `https://${shopPublicHost}`,
    adminOrigin: `https://${adminPublicHost}`,
    close: async () => {
      await Promise.all([
        closeServerWithTimeout(shopServer),
        closeServerWithTimeout(adminServer)
      ]);
    }
  };
}
