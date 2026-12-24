import { defineConfig } from "@playwright/test";

const useNextStart = process.env.PW_USE_NEXT_START === "1";
const workers = Number(process.env.PW_WORKERS) || 4;
const mockApiUrl = "http://127.0.0.1:3199";
const revalidateSecret = "test-revalidate-secret-p308";
const mediaUploadOrigin = `https://${"0a".repeat(16)}.r2.cloudflarestorage.com`;
const storeInternalSecret = "test-store-internal-secret-p317";

export default defineConfig({
  testDir: "tests/browser",
  fullyParallel: true,
  workers,
  retries: 0,
  timeout: 45_000,
  expect: { timeout: 12_000 },
  outputDir: "../../artifacts/p3-08-browser",
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3102",
    browserName: "chromium",
    trace: "off",
    screenshot: "off"
  },
  webServer: [
    {
      command: "node --import tsx tests/browser/mock-store-api.ts",
      env: { MOCK_API_PORT: "3199" },
      url: `${mockApiUrl}/health`,
      reuseExistingServer: false,
      timeout: 30_000
    },
    useNextStart
      ? {
          command: "corepack pnpm exec next start --hostname 127.0.0.1 --port 3102",
          env: {
            API_INTERNAL_URL: mockApiUrl,
            REVALIDATE_SECRET: revalidateSecret,
            STORE_INTERNAL_SECRET: storeInternalSecret,
            MEDIA_UPLOAD_ORIGIN: mediaUploadOrigin,
            TP_ALLOW_LOCAL_IMAGE_MOCK: "1"
          },
          url: "http://127.0.0.1:3102/api/health",
          reuseExistingServer: false,
          timeout: 120_000
        }
      : {
          command: "corepack pnpm exec next dev --hostname 127.0.0.1 --port 3102",
          env: {
            STORE_TEST_DIST_DIR: ".next-p3-08-test",
            API_INTERNAL_URL: mockApiUrl,
            REVALIDATE_SECRET: revalidateSecret,
            STORE_INTERNAL_SECRET: storeInternalSecret,
            MEDIA_UPLOAD_ORIGIN: mediaUploadOrigin,
            TP_ALLOW_LOCAL_IMAGE_MOCK: "1"
          },
          url: "http://127.0.0.1:3102/api/health",
          reuseExistingServer: false,
          timeout: 120_000
        }
  ]
});
