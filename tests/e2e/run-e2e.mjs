#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

import { startFakeSmtpServer } from "./lib/fake-smtp.mjs";
import { startHttpsReverseProxies } from "./lib/https-proxy.mjs";
import { startEphemeralPostgres } from "./lib/postgres.mjs";
import { seedE2eEnvironment } from "./lib/seed.mjs";
import { generateEphemeralTlsCert } from "./lib/tls.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");

function log(msg) {
  process.stdout.write(`[e2e-harness] ${msg}\n`);
}

function allocatePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

function waitForHttp(url, timeoutMs, procRef, label) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      if (procRef && procRef.exitCode !== null) {
        reject(new Error(`${label} exited prematurely with code ${procRef.exitCode}`));
        return;
      }
      if (Date.now() > deadline) {
        reject(new Error(`Timed out waiting for ${label} at ${url}`));
        return;
      }
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 400) {
          resolve();
        } else {
          setTimeout(attempt, 350);
        }
      });
      req.on("error", () => setTimeout(attempt, 350));
      req.setTimeout(2000, () => {
        req.destroy();
        setTimeout(attempt, 350);
      });
    };
    attempt();
  });
}

function resolveApiDllPath() {
  const candidates = [
    path.join(repoRoot, "backend", "src", "TeaPremium.Api", "bin", "Debug", "net10.0", "TeaPremium.Api.dll"),
    path.join(repoRoot, "backend", "src", "TeaPremium.Api", "bin", "Release", "net10.0", "TeaPremium.Api.dll")
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    `Built TeaPremium.Api.dll not found. Build backend/src/TeaPremium.Api before running E2E. Checked: ${candidates.join(", ")}`
  );
}

function startChild(name, command, args, options, logDir) {
  const logStream = fs.createWriteStream(path.join(logDir, `${name}.log`), { flags: "a" });
  const child = spawn(command, args, {
    stdio: ["ignore", "pipe", "pipe"],
    ...options
  });
  child.stdout.pipe(logStream);
  child.stderr.pipe(logStream);
  child.on("close", () => {
    logStream.end();
  });
  return child;
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  try {
    child.kill("SIGTERM");
  } catch {
    return;
  }
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        if (child.exitCode === null) child.kill("SIGKILL");
      } catch {
        // ignore
      }
      resolve();
    }, 5000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function main() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "tp-e2e-"));
  const logDir = path.join(tempDir, "logs");
  fs.mkdirSync(logDir, { recursive: true });

  const children = [];
  let pg = null;
  let smtp = null;
  let proxies = null;
  let cleanupPromise = null;

  const cleanup = () => {
    if (cleanupPromise) return cleanupPromise;
    cleanupPromise = (async () => {
      log("Cleaning up E2E stack...");
      try {
        await Promise.allSettled(children.map((c) => stopChild(c)));
      } finally {
        // Always remove the ephemeral PG17 container even if child shutdown or server close fails/times out.
        if (pg) {
          try {
            pg.stop();
          } catch {
            // Best-effort container teardown.
          }
        }
      }
      await Promise.allSettled([
        proxies ? proxies.close() : Promise.resolve(),
        smtp ? smtp.close() : Promise.resolve()
      ]);
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // ignore temp cleanup errors
      }
    })();
    return cleanupPromise;
  };

  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => {
      void cleanup().finally(() => process.exit(130));
    });
  }

  try {
    const apiDllPath = resolveApiDllPath();
    const revalidateSecret = `e2e-revalidate-${crypto.randomBytes(12).toString("hex")}`;
    const storeInternalSecret = `e2e-internal-${crypto.randomBytes(12).toString("hex")}`;
    const adminImportManifestSha = crypto.createHash("sha256").update("teapremium-e2e-vn-admin-v1", "utf8").digest("hex");

    log("1/7 Generating ephemeral self-signed TLS certificate & SPKI pin...");
    const tls = generateEphemeralTlsCert(tempDir);

    log("2/7 Allocating loopback ports and starting fake loopback SMTP capture server...");
    const [apiPort, storePort, adminPort, shopHttpsPort, adminHttpsPort] = await Promise.all([
      allocatePort(),
      allocatePort(),
      allocatePort(),
      allocatePort(),
      allocatePort()
    ]);
    smtp = await startFakeSmtpServer();

    log("3/7 Starting ephemeral PostgreSQL 17, provisioning roles, and applying EF migrations...");
    pg = await startEphemeralPostgres(repoRoot);

    log("4/7 Starting real ASP.NET Core API (tp_app, ASPNETCORE_ENVIRONMENT=CI, ExpireUnpaidOrders=2s)...");
    const apiProc = startChild(
      "api",
      "dotnet",
      [apiDllPath],
      {
        cwd: repoRoot,
        env: {
          ...process.env,
          ASPNETCORE_ENVIRONMENT: "CI",
          ASPNETCORE_URLS: `http://127.0.0.1:${apiPort}`,
          ConnectionStrings__Default: pg.appConnectionString,
          Iam__AdminHost: "admin.e2e.local",
          Iam__TrustedProxies__0: "127.0.0.1",
          Iam__TrustedProxies__1: "::1",
          AdministrativeImport__TrustedManifestSha256__0: adminImportManifestSha,
          Jobs__ExpireUnpaidOrders__PollIntervalSeconds: "2",
          OutboxDispatcher__PollInterval: "00:00:00.500",
          SMTP_HOST: smtp.smtpHost,
          SMTP_PORT: String(smtp.smtpPort),
          SMTP_USE_TLS: "false",
          SMTP_FROM_EMAIL: "no-reply@teapremium.local",
          SMTP_FROM_NAME: "Trà Hiên E2E",
          Notifications__CustomerEmailEnabledFromUtc: "2020-01-01T00:00:00Z",
          Notifications__StoreBaseUrl: `https://shop.e2e.local:${shopHttpsPort}`,
          Notifications__AdminBaseUrl: `https://admin.e2e.local:${adminHttpsPort}`,
          STORE_REVALIDATE_URL: `http://127.0.0.1:${storePort}/api/revalidate`,
          REVALIDATE_SECRET: revalidateSecret,
          STORE_INTERNAL_SECRET: storeInternalSecret
        }
      },
      logDir
    );
    children.push(apiProc);
    await waitForHttp(`http://127.0.0.1:${apiPort}/health/ready`, 60_000, apiProc, "API");

    log("5/7 Starting Store & Admin Next.js production servers and Node HTTPS reverse proxies...");
    const storeProc = startChild(
      "store",
      "corepack",
      ["pnpm", "--filter", "@teapremium/store", "exec", "next", "start", "--hostname", "127.0.0.1", "--port", String(storePort)],
      {
        cwd: repoRoot,
        env: {
          ...process.env,
          API_INTERNAL_URL: `http://127.0.0.1:${apiPort}`,
          SITE_URL: `https://shop.e2e.local:${shopHttpsPort}`,
          SITE_INDEXABLE: "false",
          REVALIDATE_SECRET: revalidateSecret,
          STORE_INTERNAL_SECRET: storeInternalSecret
        }
      },
      logDir
    );
    children.push(storeProc);

    const adminProc = startChild(
      "admin",
      "corepack",
      ["pnpm", "--filter", "@teapremium/admin", "exec", "next", "start", "--hostname", "127.0.0.1", "--port", String(adminPort)],
      {
        cwd: repoRoot,
        env: {
          ...process.env
        }
      },
      logDir
    );
    children.push(adminProc);

    await Promise.all([
      waitForHttp(`http://127.0.0.1:${storePort}/api/health`, 90_000, storeProc, "Store"),
      waitForHttp(`http://127.0.0.1:${adminPort}/login`, 90_000, adminProc, "Admin")
    ]);

    proxies = await startHttpsReverseProxies({
      certPem: tls.certPem,
      keyPem: tls.keyPem,
      apiPort,
      storePort,
      adminPort,
      shopHttpsPort,
      adminHttpsPort
    });

    log("6/7 Seeding Owner (+ real TOTP), settings, provinces/wards, products, and stock...");
    const seeded = await seedE2eEnvironment({
      repoRoot,
      apiDllPath,
      pg,
      adminHttpsPort,
      certPem: tls.certPem,
      adminImportManifestSha
    });
    smtp.clearMessages();

    const runtimeConfig = {
      shopOrigin: proxies.shopOrigin,
      adminOrigin: proxies.adminOrigin,
      spkiPin: tls.spkiPin,
      smtpInspectorUrl: smtp.inspectorUrl,
      pg: {
        containerName: pg.containerName,
        dbName: pg.dbName,
        ownerPassword: pg.ownerPassword
      },
      owner: seeded.owner,
      sales: seeded.sales,
      products: seeded.products,
      inventoryProducts: seeded.inventoryProducts,
      storeProducts: seeded.storeProducts
    };
    const runtimeConfigPath = path.join(tempDir, "runtime.json");
    fs.writeFileSync(runtimeConfigPath, JSON.stringify(runtimeConfig, null, 2), "utf8");

    log("7/7 Running Playwright full-stack E2E suite (orders + warehouse)...");
    const playwrightExitCode = await new Promise((resolve, reject) => {
      const pw = spawn(
        "corepack",
        [
          "pnpm",
          "--filter",
          "@teapremium/store",
          "exec",
          "playwright",
          "test",
          "--config",
          path.join(repoRoot, "tests", "e2e", "playwright.config.cjs")
        ],
        {
          cwd: repoRoot,
          stdio: "inherit",
          env: {
            ...process.env,
            E2E_RUNTIME_CONFIG: runtimeConfigPath,
            NODE_PATH: path.join(repoRoot, "apps", "store", "node_modules")
          }
        }
      );
      children.push(pw);
      pw.on("error", reject);
      pw.on("exit", (code) => resolve(code ?? 1));
    });

    if (playwrightExitCode !== 0) {
      log(`Playwright exited with ${playwrightExitCode}. Dumping tail of service logs for diagnostics:`);
      for (const name of ["api", "store", "admin"]) {
        const logFile = path.join(logDir, `${name}.log`);
        if (fs.existsSync(logFile)) {
          const lines = fs.readFileSync(logFile, "utf8").split(/\r?\n/).slice(-40).join("\n");
          process.stderr.write(`\n--- ${name}.log (tail) ---\n${lines}\n`);
        }
      }
    }

    await cleanup();
    process.exit(playwrightExitCode);
  } catch (err) {
    process.stderr.write(`[e2e-harness] FATAL: ${err instanceof Error ? err.stack || err.message : String(err)}\n`);
    for (const name of ["api", "store", "admin"]) {
      const logFile = path.join(logDir, `${name}.log`);
      if (fs.existsSync(logFile)) {
        const lines = fs.readFileSync(logFile, "utf8").split(/\r?\n/).slice(-40).join("\n");
        process.stderr.write(`\n--- ${name}.log (tail) ---\n${lines}\n`);
      }
    }
    await cleanup();
    process.exit(1);
  }
}

void main();
