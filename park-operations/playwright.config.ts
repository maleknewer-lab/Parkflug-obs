import { defineConfig, devices } from "@playwright/test";

// End-to-end tests (docs/test-plan.md). They run against a running app:
//   local:   E2E_BASE_URL unset → http://localhost:3000 (start `npm run dev` first)
//   staging: E2E_BASE_URL=https://<staging host> + E2E_*_EMAIL / E2E_*_PASSWORD of the test logins
// Logins and secrets come from the environment only (never from the code).
// Test data: customer e-mails @example.test, last names starting with TEST (CLAUDE.md rule 3).
export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false, // the app rate-limits per client: keep requests in order
  workers: 1,
  retries: 0,
  reporter: [["list"], ["html", { open: "never", outputFolder: "e2e-report" }]],
  globalSetup: "./e2e/global-setup.ts",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    locale: "de-DE",
    timezoneId: "Europe/Berlin",
    trace: "off",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "phone", use: { ...devices["Pixel 7"] }, grep: /@phone/ },
  ],
});
