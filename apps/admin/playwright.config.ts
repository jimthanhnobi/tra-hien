import { defineConfig } from "@playwright/test";

const useNextStart = process.env.PW_USE_NEXT_START === "1";
const workers = Number(process.env.PW_WORKERS) || 4;

export default defineConfig({
  testDir: "tests/browser", fullyParallel: true, workers, retries: 0,
  timeout: 45_000, expect: { timeout: 12_000 },
  outputDir: "../../artifacts/p0-12-browser", reporter: "list",
  use: { baseURL: "http://127.0.0.1:3101", browserName: "chromium", trace: "off", screenshot: "off" },
  webServer: useNextStart
    ? { command: "corepack pnpm exec next start --hostname 127.0.0.1 --port 3101", url: "http://127.0.0.1:3101", reuseExistingServer: false, timeout: 120_000 }
    : { command: "corepack pnpm exec next dev --hostname 127.0.0.1 --port 3101", env: { ADMIN_TEST_DIST_DIR: ".next-p0-12-test" }, url: "http://127.0.0.1:3101", reuseExistingServer: false, timeout: 120_000 }
});
