// Playwright settings for the phone tap-budget test, with its own dev server on port 5183.
import { defineConfig } from "@playwright/test";
import calendar from "./calendar.config";

// Reuses the calendar settings, but only runs the tap-budget test file.
export default defineConfig({ ...calendar, testMatch: "**/ux.timed.ts" });
