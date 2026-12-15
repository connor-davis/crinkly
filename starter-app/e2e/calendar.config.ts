// Playwright settings for the timed calendar tests, with their own dev server on port 5183.
import { defineConfig } from "@playwright/test";
import base from "../playwright.config";

// Uses the base settings, and only runs the calendar test file.
export default defineConfig({
  ...base,
  testDir: ".",
  testMatch: "**/calendar.timed.ts",

  // Starts a fresh dev server with the calendar test flag turned on.
  webServer: {
    command: "npm run dev -- --mode e2e --port 5183 --strictPort",
    cwd: process.cwd(),
    url: "http://127.0.0.1:5183",
    reuseExistingServer: false,
    env: { VITE_TEST_CALENDAR: "1" },
  },
});
