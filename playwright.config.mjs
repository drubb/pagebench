import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  // The release workflow uploads these traces. Open one with "npx playwright show-trace <zip>".
  use: { trace: process.env.CI ? "retain-on-failure" : "off" },
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
});
