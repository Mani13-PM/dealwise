import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests. They start their own dev server on port 3100 with a fresh
 * embedded database in .data/e2e and no AI key, so the assistant runs in
 * scripted mode and the tests never call Claude or Stripe.
 */
const PORT = 3100;
const BASE_URL = `http://localhost:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: { baseURL: BASE_URL, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `pnpm exec tsx scripts/e2e-reset.ts && pnpm exec tsx scripts/db.ts setup && pnpm exec next dev --port ${PORT}`,
    url: `${BASE_URL}/api/health`,
    timeout: 300_000,
    reuseExistingServer: false,
    env: {
      PGLITE_DATA_DIR: "./.data/e2e",
      DATABASE_URL: "",
      APP_BASE_URL: BASE_URL,
      SESSION_SECRET: "e2e-only-session-secret-0123456789abcdef",
      DEMO_PASSWORD: "e2e-demo-password",
      ANTHROPIC_API_KEY: "",
      STRIPE_MODE: "mock",
      WHATSAPP_MODE: "mock",
    },
  },
});
