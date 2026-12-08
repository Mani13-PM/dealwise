import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SECRET_ENV_NAMES } from "./secrets";

/**
 * DW-15: every Stripe and WhatsApp client gets the seller's keys through the
 * secrets module (`sellerEnv` / `getSecret`), never straight from
 * process.env, so a key saved in Settings always wins (G22). This scans the
 * app's source; tests and the secrets module itself are exempt.
 */

const SRC = path.resolve(__dirname, "../..");
const SELF = path.resolve(__dirname);

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return full === SELF ? [] : sourceFiles(full);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const names = Object.values(SECRET_ENV_NAMES).join("|");
const DIRECT_READ = new RegExp(String.raw`process\.env(?:\.|\[\s*["'\x60])(?:${names})\b`);
/** The key-using factories must be handed the resolved environment, not left to default to process.env. */
const FACTORY_WITHOUT_ENV = /\b(?:shopCheckoutGateway|adapterFromEnv|whatsappConfigFromEnv)\(\s*(?:process\.env\s*)?\)/;
const FACTORY_DEFAULTING = /function\s+(?:shopCheckoutGateway|adapterFromEnv|whatsappConfigFromEnv)\([^)]*=\s*process\.env/;

describe("DW-15 key access", () => {
  const files = sourceFiles(SRC);

  it("scans the app's source", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.some((f) => f.endsWith(path.join("webhooks", "stripe", "route.ts")))).toBe(true);
  });

  it("never reads a seller key from process.env outside the secrets module", () => {
    const offenders = files.filter((f) => DIRECT_READ.test(readFileSync(f, "utf8"))).map((f) => path.relative(SRC, f));
    expect(offenders).toEqual([]);
  });

  it("hands the Stripe and WhatsApp factories the resolved environment", () => {
    const offenders = files
      .filter((f) => {
        const text = readFileSync(f, "utf8");
        return FACTORY_WITHOUT_ENV.test(text) || FACTORY_DEFAULTING.test(text);
      })
      .map((f) => path.relative(SRC, f));
    expect(offenders).toEqual([]);
  });

  it("would catch the patterns it looks for", () => {
    expect(DIRECT_READ.test("const k = process.env.STRIPE_SHOP_SECRET_KEY;")).toBe(true);
    expect(DIRECT_READ.test('process.env["WHATSAPP_APP_SECRET"]')).toBe(true);
    expect(DIRECT_READ.test("process.env.STRIPE_BILLING_SECRET_KEY")).toBe(false);
    expect(FACTORY_WITHOUT_ENV.test("gateway: shopCheckoutGateway(),")).toBe(true);
    expect(FACTORY_WITHOUT_ENV.test("adapterFromEnv(process.env)")).toBe(true);
    expect(FACTORY_WITHOUT_ENV.test("adapterFromEnv(env)")).toBe(false);
    expect(FACTORY_DEFAULTING.test("export function adapterFromEnv(env: Env = process.env) {")).toBe(true);
  });
});
