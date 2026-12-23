import { defineConfig, devices } from "@playwright/test";
import { loadStagingEnv } from "./lib/staging/guard";

loadStagingEnv();

export default defineConfig({
  testDir: "./e2e/staging",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  timeout: 120_000,
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report" }],
  ],
  outputDir: "test-results",
  use: {
    baseURL: process.env.E2E_STAGING_BASE_URL || "http://127.0.0.1:3000",
    trace: "retain-on-failure",
    video: "off",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
