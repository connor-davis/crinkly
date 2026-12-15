// Playwright settings for the worker browser test, with their own dev server on port 5183.
import { defineConfig } from "@playwright/test";
import calendar from "./calendar.config";

// Reuses the calendar settings, but only runs the worker browser test file.
export default defineConfig({
  ...calendar,
  testMatch: "**/worker.browser.ts",

  // Starts a fresh dev server with the worker test flag turned on.
  webServer: {
    command: "npm run dev -- --mode e2e --port 5183 --strictPort",
    cwd: process.cwd(),
    url: "http://127.0.0.1:5183",
    reuseExistingServer: false,
    env: { VITE_TEST_WORKER: "1" },
  },
});
