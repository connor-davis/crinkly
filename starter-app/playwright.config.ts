import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  timeout: 45000,
  expect: { timeout: 12000 },
  webServer: {
    command: "npm run dev -- --mode e2e --port 5183",
    // Only the mocked browser push service consumes this test key.
    env: { VITE_PUSH_PUBLIC_KEY: "dGVzdA" },
    url: "http://127.0.0.1:5183",
    reuseExistingServer: false,
  },
  use: {
    baseURL: "http://127.0.0.1:5183",
    viewport: { width: 375, height: 812 },
  },
  projects: [
    { name: "chromium", use: { browserName: "chromium" } },
    { name: "firefox", use: { browserName: "firefox" } },
    { name: "webkit", use: { browserName: "webkit" } },
  ],
});
