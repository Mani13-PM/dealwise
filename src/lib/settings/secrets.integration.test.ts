import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { DbHandle } from "@/lib/db/client";
import { merchants, merchantSecrets } from "@/lib/db/schema";
import { seedDemo } from "@/lib/demo/seed";
import { createTestDb } from "@/test/db";
import { deleteSecret, getSecret, saveSecret, SecretError, sellerEnv, settingsView, testConnection, TEST_KEYS_ONLY } from "./index";

/**
 * DW-15 against PGlite: keys are stored encrypted (test 1), the settings view
 * is masked (test 3), a saved key beats the environment and removing it falls
 * back (test 4), nothing logged contains a key (test 5), and a live key is
 * refused (test 6). Stripe and Meta are fakes; every value is fictional.
 */

let handle: DbHandle;
let merchantId: string;
let otherMerchantId: string;

const ENC = { SETTINGS_ENCRYPTION_KEY: randomBytes(32).toString("base64") };
const STRIPE_KEY = `sk_test_${"Fict10nal".repeat(4)}`;
const ENV_STRIPE_KEY = `sk_test_${"EnvOnly00".repeat(4)}`;
const TOKEN = `EAAG${"fictionalToken".repeat(3)}`;
const VERIFY = "fictional-verify-token-0001";

beforeAll(async () => {
  handle = await createTestDb();
  merchantId = (await seedDemo(handle.db, { products: "core" })).merchantId;
  [{ id: otherMerchantId }] = await handle.db.insert(merchants).values({ name: "Other Shop", slug: "other-shop", country: "IN" }).returning({ id: merchants.id });
}, 120_000);
afterAll(async () => handle.close());
afterEach(async () => {
  vi.restoreAllMocks();
  await handle.db.delete(merchantSecrets);
});

function captureLogs(): () => string {
  const lines: string[] = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      lines.push(args.map((a) => (a instanceof Error ? `${a.name} ${a.message} ${a.stack}` : typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    });
  }
  return () => lines.join("\n");
}

describe("DW-15 saved keys", () => {
  it("stores only ciphertext, IV, tag and the last four characters, and reads the key back (test 1)", async () => {
    await saveSecret(handle.db, merchantId, "stripe_secret_key", STRIPE_KEY, ENC);
    const [row] = await handle.db.select().from(merchantSecrets).where(eq(merchantSecrets.merchantId, merchantId));
    expect(row.kind).toBe("stripe_secret_key");
    expect(row.last4).toBe(STRIPE_KEY.slice(-4));
    expect(Buffer.from(row.iv)).toHaveLength(12);
    expect(Buffer.from(row.authTag)).toHaveLength(16);
    const stored = Buffer.concat([Buffer.from(row.ciphertext), Buffer.from(row.iv), Buffer.from(row.authTag), Buffer.from(JSON.stringify({ ...row, ciphertext: null, iv: null, authTag: null }))]);
    expect(stored.includes(Buffer.from(STRIPE_KEY))).toBe(false);
    expect(stored.includes(Buffer.from(STRIPE_KEY.slice(8, 24)))).toBe(false);
    expect(await getSecret(handle.db, merchantId, "stripe_secret_key", ENC)).toBe(STRIPE_KEY);

    // Saving again replaces the one row.
    await saveSecret(handle.db, merchantId, "stripe_secret_key", ENV_STRIPE_KEY, ENC);
    expect(await handle.db.select().from(merchantSecrets)).toHaveLength(1);
    expect(await getSecret(handle.db, merchantId, "stripe_secret_key", ENC)).toBe(ENV_STRIPE_KEY);
  });

  it("can't be read as another shop's key or another kind (test 2)", async () => {
    await saveSecret(handle.db, merchantId, "whatsapp_verify_token", VERIFY, ENC);
    const [row] = await handle.db.select().from(merchantSecrets);
    // Copy the sealed bytes to another shop and another kind: neither decrypts.
    await handle.db.insert(merchantSecrets).values([
      { ...row, merchantId: otherMerchantId },
      { ...row, kind: "whatsapp_access_token" },
    ]);
    const logs = captureLogs();
    expect(await getSecret(handle.db, otherMerchantId, "whatsapp_verify_token", ENC)).toBeNull();
    expect(await getSecret(handle.db, merchantId, "whatsapp_access_token", ENC)).toBeNull();
    expect(await getSecret(handle.db, merchantId, "whatsapp_verify_token", ENC)).toBe(VERIFY);
    expect(logs()).toContain("[settings] saved whatsapp_access_token can't be decrypted");
    expect(logs()).not.toContain(VERIFY);
  });

  it("refuses a live key, a bad format, and saving without an encryption key (test 6)", async () => {
    await expect(saveSecret(handle.db, merchantId, "stripe_secret_key", `sk_live_${"x".repeat(30)}`, ENC)).rejects.toThrow(SecretError);
    await expect(saveSecret(handle.db, merchantId, "stripe_secret_key", `sk_live_${"x".repeat(30)}`, ENC)).rejects.toMatchObject({ issues: [TEST_KEYS_ONLY] });
    await expect(saveSecret(handle.db, merchantId, "whatsapp_phone_number_id", "12ab", ENC)).rejects.toMatchObject({ issues: ["WhatsApp phone number ID: 5 to 20 digits"] });
    await expect(saveSecret(handle.db, merchantId, "whatsapp_verify_token", VERIFY, {})).rejects.toMatchObject({
      issues: ["Saving keys needs SETTINGS_ENCRYPTION_KEY on the server. Ask whoever runs Dealwise to set it."],
    });
    await expect(saveSecret(handle.db, merchantId, "nonsense" as never, VERIFY, ENC)).rejects.toMatchObject({ issues: ["Unknown key type."] });
    expect(await handle.db.select().from(merchantSecrets)).toHaveLength(0);
  });
});

describe("DW-15 saved key versus environment (test 4, G22)", () => {
  it("uses the saved key, then the environment once it is removed", async () => {
    const env = { ...ENC, STRIPE_MODE: "test", STRIPE_SHOP_SECRET_KEY: ENV_STRIPE_KEY, WHATSAPP_VERIFY_TOKEN: "env-verify-token-000001" };
    expect(await getSecret(handle.db, merchantId, "stripe_secret_key", env)).toBe(ENV_STRIPE_KEY);
    expect(await getSecret(handle.db, merchantId, "whatsapp_access_token", env)).toBeNull();

    await saveSecret(handle.db, merchantId, "stripe_secret_key", STRIPE_KEY, env);
    await saveSecret(handle.db, merchantId, "whatsapp_access_token", TOKEN, env);
    expect(await getSecret(handle.db, merchantId, "stripe_secret_key", env)).toBe(STRIPE_KEY);
    const resolved = await sellerEnv(handle.db, merchantId, env);
    expect(resolved).toMatchObject({ STRIPE_MODE: "test", STRIPE_SHOP_SECRET_KEY: STRIPE_KEY, WHATSAPP_ACCESS_TOKEN: TOKEN, WHATSAPP_VERIFY_TOKEN: "env-verify-token-000001" });
    // Another shop doesn't see this shop's keys.
    expect((await sellerEnv(handle.db, otherMerchantId, env)).STRIPE_SHOP_SECRET_KEY).toBe(ENV_STRIPE_KEY);

    expect(await deleteSecret(handle.db, merchantId, "stripe_secret_key")).toBe(true);
    expect(await deleteSecret(handle.db, merchantId, "stripe_secret_key")).toBe(false);
    expect(await getSecret(handle.db, merchantId, "stripe_secret_key", env)).toBe(ENV_STRIPE_KEY);
    expect((await sellerEnv(handle.db, merchantId, env)).STRIPE_SHOP_SECRET_KEY).toBe(ENV_STRIPE_KEY);
  });

  it("falls back to the environment and asks to re-enter when the encryption key changed", async () => {
    await saveSecret(handle.db, merchantId, "whatsapp_verify_token", VERIFY, ENC);
    const changed = { SETTINGS_ENCRYPTION_KEY: randomBytes(32).toString("base64"), WHATSAPP_VERIFY_TOKEN: "env-verify-token-000001" };
    const logs = captureLogs();
    expect(await getSecret(handle.db, merchantId, "whatsapp_verify_token", changed)).toBe("env-verify-token-000001");
    const view = await settingsView(handle.db, merchantId, changed);
    expect(view.secrets.find((s) => s.kind === "whatsapp_verify_token")).toMatchObject({ source: "environment", unreadable: true, masked: "•••• 0001" });
    // With no encryption key at all, saved keys can't be read either, and saving is refused.
    const none = await settingsView(handle.db, merchantId, {});
    expect(none.encryption).toBe("missing");
    expect(none.secrets.find((s) => s.kind === "whatsapp_verify_token")).toMatchObject({ source: "missing", unreadable: true, masked: null });
    expect(logs()).not.toContain(VERIFY);
  });

  it("refuses to run with a malformed encryption key instead of guessing", async () => {
    await expect(getSecret(handle.db, merchantId, "stripe_secret_key", { SETTINGS_ENCRYPTION_KEY: "too-short" })).rejects.toThrow(/SETTINGS_ENCRYPTION_KEY must be 32 bytes/);
  });
});

describe("DW-15 settings view (test 3)", () => {
  it("returns masked values and sources only, never the key, even right after saving", async () => {
    const env = { ...ENC, STRIPE_MODE: "mock", WHATSAPP_MODE: "meta", WHATSAPP_APP_SECRET: "fedcba9876543210fedcba9876543210" };
    await saveSecret(handle.db, merchantId, "stripe_secret_key", STRIPE_KEY, env);
    await saveSecret(handle.db, merchantId, "whatsapp_verify_token", VERIFY, env);
    const view = await settingsView(handle.db, merchantId, env);
    expect(view).toMatchObject({ encryption: "ready", stripeMode: "mock", whatsappMode: "meta" });
    expect(view.secrets.map((s) => [s.kind, s.source, s.masked])).toEqual([
      ["stripe_secret_key", "saved", `•••• ${STRIPE_KEY.slice(-4)}`],
      ["stripe_webhook_secret", "missing", null],
      ["whatsapp_access_token", "missing", null],
      ["whatsapp_app_secret", "environment", "•••• 3210"],
      ["whatsapp_phone_number_id", "missing", null],
      ["whatsapp_verify_token", "saved", "•••• 0001"],
    ]);
    const json = JSON.stringify(view);
    for (const secret of [STRIPE_KEY, VERIFY, env.WHATSAPP_APP_SECRET]) expect(json).not.toContain(secret.slice(0, -4));
  });
});

describe("DW-15 test connection", () => {
  it("checks the Stripe key with the account it belongs to and reports only the country or an error code", async () => {
    const env = { ...ENC, STRIPE_SHOP_SECRET_KEY: ENV_STRIPE_KEY };
    await saveSecret(handle.db, merchantId, "stripe_secret_key", STRIPE_KEY, env);
    const used: string[] = [];
    const ok = await testConnection(handle.db, merchantId, "stripe", {
      env,
      stripe: (key) => {
        used.push(key);
        return { accounts: { retrieveCurrent: async () => ({ country: "IN" }) } };
      },
    });
    expect(used).toEqual([STRIPE_KEY]);
    expect(ok).toEqual({ ok: true, message: "Connected to a Stripe sandbox account in IN." });

    const logs = captureLogs();
    const refused = await testConnection(handle.db, merchantId, "stripe", {
      env,
      stripe: () => ({
        accounts: {
          retrieveCurrent: async () => {
            throw Object.assign(new Error(`Invalid API Key provided: ${STRIPE_KEY}`), { type: "StripeAuthenticationError", statusCode: 401 });
          },
        },
      }),
    });
    expect(refused).toEqual({ ok: false, message: "Stripe refused the key (StripeAuthenticationError)." });
    expect(JSON.stringify(refused)).not.toContain(STRIPE_KEY);
    expect(logs()).not.toContain(STRIPE_KEY.slice(8));

    await deleteSecret(handle.db, merchantId, "stripe_secret_key");
    expect(await testConnection(handle.db, merchantId, "stripe", { env: ENC, stripe: () => { throw new Error("not called"); } })).toEqual({
      ok: false,
      message: "No Stripe secret key is saved here or set on the server.",
    });
    expect(await testConnection(handle.db, merchantId, "stripe", { env: { ...ENC, STRIPE_SHOP_SECRET_KEY: `sk_live_${"x".repeat(30)}` }, stripe: () => { throw new Error("not called"); } })).toEqual({
      ok: false,
      message: TEST_KEYS_ONLY,
    });
  });

  it("checks WhatsApp with the phone number node and shows the number masked (test 5: nothing logged)", async () => {
    const env = { ...ENC, WHATSAPP_GRAPH_VERSION: "v26.0" };
    await saveSecret(handle.db, merchantId, "whatsapp_access_token", TOKEN, env);
    await saveSecret(handle.db, merchantId, "whatsapp_phone_number_id", "100000000000099", env);
    const logs = captureLogs();
    const calls: { url: string; auth: string | null }[] = [];
    const fetchOk = (async (url: string, init?: RequestInit) => {
      calls.push({ url, auth: new Headers(init?.headers).get("authorization") });
      return Response.json({ display_phone_number: "+1 555-0100", id: "100000000000099" });
    }) as unknown as typeof fetch;
    expect(await testConnection(handle.db, merchantId, "whatsapp", { env, fetch: fetchOk })).toEqual({ ok: true, message: "Connected to WhatsApp number +•••0100." });
    expect(calls).toEqual([{ url: "https://graph.facebook.com/v26.0/100000000000099?fields=display_phone_number", auth: `Bearer ${TOKEN}` }]);

    const fetchRefused = (async () => Response.json({ error: { message: `bad token ${TOKEN}`, code: 190 } }, { status: 401 })) as unknown as typeof fetch;
    expect(await testConnection(handle.db, merchantId, "whatsapp", { env, fetch: fetchRefused })).toEqual({ ok: false, message: "Meta refused the request (HTTP 401, code 190)." });
    const fetchDown = (async () => {
      throw Object.assign(new Error(`connect failed for ${TOKEN}`), { name: "TimeoutError" });
    }) as unknown as typeof fetch;
    expect(await testConnection(handle.db, merchantId, "whatsapp", { env, fetch: fetchDown })).toEqual({ ok: false, message: "Couldn't reach Meta (TimeoutError)." });

    await deleteSecret(handle.db, merchantId, "whatsapp_phone_number_id");
    expect(await testConnection(handle.db, merchantId, "whatsapp", { env, fetch: fetchOk })).toEqual({
      ok: false,
      message: "Save the WhatsApp access token and phone number ID first.",
    });
    expect(logs()).not.toContain(TOKEN.slice(4));
  });
});
