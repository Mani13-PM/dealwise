import { tmpdir } from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests. They build the app and run the production server on port
 * 3100 or E2E_PORT (what Vercel runs; the dev server reloads pages while it compiles), with a fresh
 * embedded database in the system temp folder and no AI key, so the assistant runs in
 * scripted mode and the tests never call Claude or Stripe.
 */
// Several agents may run browser tests on this PC at once: give each run its own
// port with E2E_PORT (default 3100). Each port gets its own database folder.
const PORT = Number(process.env.E2E_PORT ?? 3100);
const BASE_URL = `http://localhost:${PORT}`;
// Outside the project: the dev server watches the project folder, and PGlite
// writes on every request, which made pages reload in a loop.
export const E2E_DATA_DIR = path.join(tmpdir(), `dealwise-e2e-pglite-${PORT}`);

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
    command: `pnpm exec tsx scripts/e2e-reset.ts && pnpm exec tsx scripts/db.ts setup && pnpm exec next build && pnpm exec next start --port ${PORT}`,
    url: `${BASE_URL}/api/health`,
    timeout: 900_000,
    reuseExistingServer: false,
    env: {
      PGLITE_DATA_DIR: E2E_DATA_DIR,
      DATABASE_URL: "",
      APP_BASE_URL: BASE_URL,
      SESSION_SECRET: "e2e-only-session-secret-0123456789abcdef",
      DEMO_PASSWORD: "e2e-demo-password",
      DEMO_BUYER_PASSWORD: "e2e-demo-buyer-password",
      ANTHROPIC_API_KEY: "",
      // Blank too, so a local Gemini key never makes the browser tests call Google.
      GOOGLE_GENERATIVE_AI_API_KEY: "",
      GEMINI_API_KEY: "",
      STRIPE_MODE: "mock",
      WHATSAPP_MODE: "mock",
      // Blank, so a local .env can never send the Settings page's "Test" buttons to Stripe or Meta.
      STRIPE_SHOP_SECRET_KEY: "",
      WHATSAPP_ACCESS_TOKEN: "",
      // Fictional, test-only: 32 bytes ("e2e-only-settings-key-0123456789"), base64 (DW-15).
      SETTINGS_ENCRYPTION_KEY: "ZTJlLW9ubHktc2V0dGluZ3Mta2V5LTAxMjM0NTY3ODk=",
      // Fictional, test-only values so the browser test can sign webhooks.
      WHATSAPP_APP_SECRET: "e2e-only-whatsapp-app-secret",
      WHATSAPP_VERIFY_TOKEN: "e2e-only-verify-token",
      WHATSAPP_PHONE_NUMBER_ID: "100000000000099",
    },
  },
});
