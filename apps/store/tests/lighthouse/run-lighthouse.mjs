import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const storeRoot = path.resolve(__dirname, "../..");

const MOCK_PORT = Number(process.env.LHCI_MOCK_API_PORT ?? "3199");
const STORE_PORT = Number(process.env.LHCI_STORE_PORT ?? "3102");
const MOCK_BASE = `http://127.0.0.1:${MOCK_PORT}`;
const STORE_BASE = `http://127.0.0.1:${STORE_PORT}`;
const REVALIDATE_SECRET = "test-revalidate-secret-lhci";
const JS_GZIP_BUDGET_BYTES = 150 * 1024; // BR-SEO-86: <= 150 KB gzip first-load JS per page

const TARGET_PATHS = [
  "/",
  "/danh-muc/am-tu-sa",
  "/san-pham/am-van-lo-chu-ne",
  "/kien-thuc/cach-khai-am-tu-sa"
];

// BR-SEO-85 / AC-P3-08 require 0.85 on every page. GAP-DEPLOY-04: the Owner accepted 0.75 for the
// product page until the storefront UI changes are finished; restore 0.85 with that speed work.
const MIN_PERFORMANCE = 0.85;
const MIN_PERFORMANCE_PRODUCT = 0.75;

function lighthouseAssertions(url, minPerformance) {
  return {
    matchingUrlPattern: url,
    aggregationMethod: "median",
    assertions: {
      "categories:performance": ["error", { minScore: minPerformance }],
      "categories:seo": ["error", { minScore: 1.0 }],
      "categories:accessibility": ["error", { minScore: 0.9 }],
      "categories:best-practices": ["error", { minScore: 0.9 }]
    }
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForHttpOk(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastError = "no response";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      if (res.ok) return;
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await sleep(300);
  }
  throw new Error(`Timed out waiting for ${url} (${lastError})`);
}

function runProcess(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: "inherit",
      ...options
    });
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(" ")} failed with code=${code} signal=${signal}`));
    });
  });
}

function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  try {
    child.kill("SIGTERM");
  } catch {
    // Ignore already-exited child.
  }
}

function resolveChromePath() {
  if (process.env.LHCI_CHROME_PATH && fs.existsSync(process.env.LHCI_CHROME_PATH)) {
    return process.env.LHCI_CHROME_PATH;
  }
  const { chromium } = require("@playwright/test");
  const execPath = chromium.executablePath();
  if (!execPath || !fs.existsSync(execPath)) {
    throw new Error(`Playwright Chromium binary not found at: ${execPath}`);
  }
  return execPath;
}

async function verifyNextImageEndpoint() {
  const sampleUrl = `${STORE_BASE}/api/v1/store/mock-img/teapot-1.webp`;
  const probeUrl = `${STORE_BASE}/_next/image?url=${encodeURIComponent(sampleUrl)}&w=640&q=75`;
  const res = await fetch(probeUrl, {
    headers: { Accept: "image/avif,image/webp,image/*,*/*;q=0.8" }
  });
  const contentType = res.headers.get("content-type") ?? "";
  if (res.status !== 200 || (!contentType.includes("image/webp") && !contentType.includes("image/avif"))) {
    throw new Error(
      `/_next/image probe failed: status=${res.status}, content-type=${contentType}`
    );
  }
  const buf = await res.arrayBuffer();
  if (buf.byteLength <= 0) {
    throw new Error("/_next/image probe returned empty body");
  }
  console.log(
    `[lhci] /_next/image probe OK: status=200 content-type=${contentType} bytes=${buf.byteLength}`
  );
}

function verifyJsBudgetAndZeroExternalFonts(lhciDir) {
  const files = fs
    .readdirSync(lhciDir)
    .filter((name) => name.startsWith("lhr-") && name.endsWith(".json"))
    .sort();
  if (files.length === 0) {
    throw new Error(`No Lighthouse LHR JSON reports found in ${lhciDir}`);
  }

  const byPath = new Map();
  for (const file of files) {
    const lhr = JSON.parse(fs.readFileSync(path.join(lhciDir, file), "utf8"));
    const finalUrl = lhr.finalDisplayedUrl || lhr.finalUrl || lhr.requestedUrl;
    const pathname = new URL(finalUrl).pathname;
    if (!byPath.has(pathname)) byPath.set(pathname, []);
    byPath.get(pathname).push(lhr);
  }

  const distDir = path.join(storeRoot, process.env.STORE_TEST_DIST_DIR ?? ".next");
  const failures = [];

  for (const targetPath of TARGET_PATHS) {
    const runs = byPath.get(targetPath);
    if (!runs || runs.length < 3) {
      failures.push(
        `Expected 3 LHR runs for ${targetPath}, found ${runs ? runs.length : 0}`
      );
      continue;
    }

    const perfScores = runs.map((r) => Math.round((r.categories?.performance?.score ?? 0) * 100));
    const seoScores = runs.map((r) => Math.round((r.categories?.seo?.score ?? 0) * 100));
    const a11yScores = runs.map((r) => Math.round((r.categories?.accessibility?.score ?? 0) * 100));
    const bpScores = runs.map((r) => Math.round((r.categories?.["best-practices"]?.score ?? 0) * 100));

    const median = (arr) => {
      const sorted = [...arr].sort((a, b) => a - b);
      return sorted[Math.floor(sorted.length / 2)];
    };

    // Inspect network requests across ALL runs (not only run #1) for JS gzip budget,
    // zero external Google Fonts, and /_next/image HTTP 200.
    let maxGzipJsBytes = 0;
    let maxChunkCount = 0;

    for (let runIndex = 0; runIndex < runs.length; runIndex++) {
      const runNumber = runIndex + 1;
      const networkItems = runs[runIndex].audits?.["network-requests"]?.details?.items ?? [];
      const seenScriptPaths = new Set();
      let totalGzipJsBytes = 0;
      const externalFontRequests = [];
      const failedImageRequests = [];

      for (const item of networkItems) {
        const itemUrl = String(item.url ?? "");
        if (/fonts\.googleapis\.com|fonts\.gstatic\.com/i.test(itemUrl)) {
          externalFontRequests.push(itemUrl);
        }
        if (itemUrl.includes("/_next/image") && Number(item.statusCode) !== 200) {
          failedImageRequests.push(`${itemUrl} (${item.statusCode})`);
        }
        if (item.resourceType === "Script" && itemUrl.startsWith(STORE_BASE)) {
          const scriptPathname = new URL(itemUrl).pathname;
          if (scriptPathname.startsWith("/_next/static/") && !seenScriptPaths.has(scriptPathname)) {
            seenScriptPaths.add(scriptPathname);
            const relStatic = scriptPathname.slice("/_next/".length);
            const diskPath = path.join(distDir, relStatic);
            if (fs.existsSync(diskPath)) {
              const raw = fs.readFileSync(diskPath);
              totalGzipJsBytes += zlib.gzipSync(raw).length;
            } else {
              totalGzipJsBytes += Number(item.transferSize ?? item.resourceSize ?? 0);
            }
          }
        }
      }

      if (totalGzipJsBytes > maxGzipJsBytes) {
        maxGzipJsBytes = totalGzipJsBytes;
        maxChunkCount = seenScriptPaths.size;
      }

      if (totalGzipJsBytes > JS_GZIP_BUDGET_BYTES) {
        const runJsKb = (totalGzipJsBytes / 1024).toFixed(1);
        failures.push(
          `BR-SEO-86 JS gzip budget exceeded on ${targetPath} (run #${runNumber}): ${runJsKb} KB > 150.0 KB (${totalGzipJsBytes} bytes)`
        );
      }
      if (externalFontRequests.length > 0) {
        failures.push(
          `BR-SEO-87 external font requests detected on ${targetPath} (run #${runNumber}): ${externalFontRequests.join(", ")}`
        );
      }
      if (failedImageRequests.length > 0) {
        failures.push(
          `BR-SEO-84 /_next/image failures on ${targetPath} (run #${runNumber}): ${failedImageRequests.join(", ")}`
        );
      }
    }

    const maxJsKb = (maxGzipJsBytes / 1024).toFixed(1);
    console.log(
      `[lhci] ${targetPath} -> median Perf=${median(perfScores)} SEO=${median(seoScores)} A11y=${median(a11yScores)} BP=${median(bpScores)} | max first-load JS=${maxJsKb} KB gzip (${maxChunkCount} chunks across ${runs.length} runs)`
    );
  }

  if (failures.length > 0) {
    throw new Error(`Lighthouse custom budget/invariant checks failed:\n- ${failures.join("\n- ")}`);
  }
}

async function main() {
  const distDir = path.join(storeRoot, process.env.STORE_TEST_DIST_DIR ?? ".next");
  const buildIdPath = path.join(distDir, "BUILD_ID");
  if (!fs.existsSync(buildIdPath)) {
    throw new Error(
      `Production Next.js build not found (${buildIdPath}). Run "pnpm --filter @teapremium/store run build" first.`
    );
  }

  // Clear Next.js runtime fetch/image disk caches before starting so prior Playwright runs
  // (which exercise SITE_INDEXABLE=false) cannot leak stale noindex responses into Lighthouse.
  fs.rmSync(path.join(distDir, "cache", "fetch-cache"), { recursive: true, force: true });
  fs.rmSync(path.join(distDir, "cache", "images"), { recursive: true, force: true });

  const chromePath = resolveChromePath();
  const nextBin = require.resolve("next/dist/bin/next");
  const lhciBin = require.resolve("@lhci/cli/src/cli.js");
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "tra-hien-lhci-"));
  const lhciDir = path.join(tempRoot, ".lighthouseci");
  const configPath = path.join(tempRoot, "lighthouserc.json");

  const mockProc = spawn(process.execPath, ["--import", "tsx", "tests/browser/mock-store-api.ts"], {
    cwd: storeRoot,
    env: {
      ...process.env,
      MOCK_API_PORT: String(MOCK_PORT)
    },
    stdio: "inherit"
  });

  let storeProc = null;

  try {
    await waitForHttpOk(`${MOCK_BASE}/health`, 30_000);

    // Ensure SITE_INDEXABLE=true in mock API before running Lighthouse SEO audits.
    await fetch(`${MOCK_BASE}/__test/seo-control`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ siteIndexable: true })
    });

    storeProc = spawn(
      process.execPath,
      [nextBin, "start", "--hostname", "127.0.0.1", "--port", String(STORE_PORT)],
      {
        cwd: storeRoot,
        env: {
          ...process.env,
          API_INTERNAL_URL: MOCK_BASE,
          SITE_INDEXABLE: "true",
          REVALIDATE_SECRET,
          TP_ALLOW_LOCAL_IMAGE_MOCK: "1"
        },
        stdio: "inherit"
      }
    );

    await waitForHttpOk(`${STORE_BASE}/api/health`, 60_000);
    await verifyNextImageEndpoint();

    // Warm up the 4 pages once so Next image cache & ISR data cache reflect realistic runtime behavior,
    // and fail fast if any target URL leaks a noindex header or robots meta tag.
    for (const targetPath of TARGET_PATHS) {
      const res = await fetch(`${STORE_BASE}${targetPath}`, { cache: "no-store" });
      if (!res.ok) {
        throw new Error(`Warmup request for ${targetPath} returned HTTP ${res.status}`);
      }
      const html = await res.text();
      const xRobots = (res.headers.get("x-robots-tag") ?? "").toLowerCase();
      const hasNoindexMeta =
        /<meta\b[^>]*\bname=["']robots["'][^>]*\bcontent=["'][^"']*noindex/i.test(html) ||
        /<meta\b[^>]*\bcontent=["'][^"']*noindex[^"']*["'][^>]*\bname=["']robots["']/i.test(html);
      if (xRobots.includes("noindex") || hasNoindexMeta) {
        throw new Error(
          `Warmup request for ${targetPath} returned noindex (X-Robots-Tag="${xRobots || "none"}"); stale cache or SITE_INDEXABLE misconfiguration.`
        );
      }
    }

    const lhciConfig = {
      ci: {
        collect: {
          url: TARGET_PATHS.map((p) => `${STORE_BASE}${p}`),
          numberOfRuns: 3,
          chromePath,
          settings: {
            formFactor: "mobile",
            chromeFlags: "--headless=new --no-sandbox --disable-dev-shm-usage --disable-gpu",
            onlyCategories: ["performance", "accessibility", "best-practices", "seo"]
          }
        },
        assert: {
          // The two patterns are complements, so every measured page is checked by exactly one.
          assertMatrix: [
            lighthouseAssertions("/san-pham/", MIN_PERFORMANCE_PRODUCT),
            lighthouseAssertions("^(?!.*/san-pham/)", MIN_PERFORMANCE)
          ]
        }
      }
    };

    fs.writeFileSync(configPath, JSON.stringify(lhciConfig, null, 2), "utf8");

    console.log(`[lhci] Running Lighthouse CI (mobile, 3 runs x 4 URLs) using ${chromePath}`);
    await runProcess(process.execPath, [lhciBin, "collect", `--config=${configPath}`], {
      cwd: tempRoot,
      env: { ...process.env, CHROME_PATH: chromePath }
    });

    await runProcess(process.execPath, [lhciBin, "assert", `--config=${configPath}`], {
      cwd: tempRoot,
      env: { ...process.env, CHROME_PATH: chromePath }
    });

    verifyJsBudgetAndZeroExternalFonts(lhciDir);
    console.log(
      `[lhci] LIGHTHOUSE CHECKS PASSED (AC-P3-08, BR-SEO-85..87). Product page performance limit is temporarily ${MIN_PERFORMANCE_PRODUCT} instead of ${MIN_PERFORMANCE} (GAP-DEPLOY-04).`
    );
  } finally {
    stopChild(storeProc);
    stopChild(mockProc);
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error("[lhci] FAILED:", err instanceof Error ? err.message : err);
  process.exit(1);
});
