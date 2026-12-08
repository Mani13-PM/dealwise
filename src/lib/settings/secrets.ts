import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { DEFAULT_GRAPH_VERSION, whatsappMode } from "@/lib/channels/whatsapp/adapter";
import { maskPhone } from "@/lib/crm/identity";
import type { Db } from "@/lib/db/client";
import { merchantSecrets } from "@/lib/db/schema";
import { stripeMode, type StripeMode } from "@/lib/stripe";
import { assertTestKey, stripeClient } from "@/lib/stripe/gateway";

/**
 * The seller's own Stripe and WhatsApp keys (DW-15, G22), stored with
 * AES-256-GCM under SETTINGS_ENCRYPTION_KEY. A saved key wins over the
 * server's environment variable of the same purpose; the environment is the
 * default. Keys are decrypted only on the server, never sent to the browser
 * and never logged: a failure is logged by kind only.
 */

export type Env = Record<string, string | undefined>;

export const SECRET_KINDS = [
  "stripe_secret_key",
  "stripe_webhook_secret",
  "whatsapp_access_token",
  "whatsapp_app_secret",
  "whatsapp_phone_number_id",
  "whatsapp_verify_token",
] as const;
export type SecretKind = (typeof SECRET_KINDS)[number];

/** The environment variable each saved key replaces. */
export const SECRET_ENV_NAMES: Record<SecretKind, string> = {
  stripe_secret_key: "STRIPE_SHOP_SECRET_KEY",
  stripe_webhook_secret: "STRIPE_SHOP_WEBHOOK_SECRET",
  whatsapp_access_token: "WHATSAPP_ACCESS_TOKEN",
  whatsapp_app_secret: "WHATSAPP_APP_SECRET",
  whatsapp_phone_number_id: "WHATSAPP_PHONE_NUMBER_ID",
  whatsapp_verify_token: "WHATSAPP_VERIFY_TOKEN",
};

export const SECRET_LABELS: Record<SecretKind, string> = {
  stripe_secret_key: "Stripe secret key",
  stripe_webhook_secret: "Stripe webhook signing secret",
  whatsapp_access_token: "WhatsApp access token",
  whatsapp_app_secret: "WhatsApp app secret",
  whatsapp_phone_number_id: "WhatsApp phone number ID",
  whatsapp_verify_token: "WhatsApp verify token",
};

export const TEST_KEYS_ONLY = "This demo accepts test keys only.";
const NO_ENCRYPTION_KEY = "Saving keys needs SETTINGS_ENCRYPTION_KEY on the server. Ask whoever runs Dealwise to set it.";

export class SecretError extends Error {
  constructor(readonly issues: string[]) {
    super(issues.join("; "));
    this.name = "SecretError";
  }
}

const isKind = (kind: string): kind is SecretKind => (SECRET_KINDS as readonly string[]).includes(kind);

// ---------------------------------------------------------------------------
// Encryption
// ---------------------------------------------------------------------------

/**
 * SETTINGS_ENCRYPTION_KEY: 32 random bytes, base64 (or base64url). Unset means
 * saved keys can't be used; anything else that isn't 32 bytes is a
 * configuration error and stops the caller rather than being guessed at.
 */
export function parseEncryptionKey(env: Env): Buffer | null {
  const raw = env.SETTINGS_ENCRYPTION_KEY?.trim();
  if (!raw) return null;
  const key = /^[A-Za-z0-9+/_-]+={0,2}$/.test(raw) ? Buffer.from(raw, raw.includes("-") || raw.includes("_") ? "base64url" : "base64") : Buffer.alloc(0);
  if (key.length !== 32) throw new Error("SETTINGS_ENCRYPTION_KEY must be 32 bytes, base64 encoded.");
  return key;
}

export interface Sealed {
  ciphertext: Uint8Array;
  iv: Uint8Array;
  authTag: Uint8Array;
}

const additionalData = (merchantId: string, kind: SecretKind) => Buffer.from(`${merchantId}:${kind}`, "utf8");

export function encryptSecret(key: Buffer, merchantId: string, kind: SecretKind, value: string): Sealed {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(additionalData(merchantId, kind));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return { ciphertext, iv, authTag: cipher.getAuthTag() };
}

/** Throws when the key, merchant, kind or any byte differs from what was sealed. */
export function decryptSecret(key: Buffer, merchantId: string, kind: SecretKind, sealed: Sealed): string {
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv));
  decipher.setAAD(additionalData(merchantId, kind));
  decipher.setAuthTag(Buffer.from(sealed.authTag));
  return Buffer.concat([decipher.update(Buffer.from(sealed.ciphertext)), decipher.final()]).toString("utf8");
}

// ---------------------------------------------------------------------------
// Formats
// ---------------------------------------------------------------------------

const PRINTABLE = /^[\x21-\x7E]+$/;
const FORMATS: Record<SecretKind, { test: (v: string) => boolean; issue: string }> = {
  stripe_secret_key: { test: (v) => /^sk_test_[A-Za-z0-9]{20,}$/.test(v), issue: "paste the full key that starts with sk_test_" },
  stripe_webhook_secret: { test: (v) => /^whsec_[A-Za-z0-9]{20,}$/.test(v), issue: "paste the full secret that starts with whsec_" },
  whatsapp_access_token: { test: (v) => v.length >= 20 && v.length <= 1024 && PRINTABLE.test(v), issue: "20 to 1024 characters, no spaces" },
  whatsapp_app_secret: { test: (v) => /^[a-f0-9]{32}$/.test(v), issue: "32 characters, 0-9 and a-f" },
  whatsapp_phone_number_id: { test: (v) => /^\d{5,20}$/.test(v), issue: "5 to 20 digits" },
  whatsapp_verify_token: { test: (v) => v.length >= 16 && v.length <= 128 && PRINTABLE.test(v), issue: "16 to 128 characters, no spaces" },
};

/** The trimmed value, or a SecretError naming the field. Live Stripe keys are refused outright. */
export function validateSecret(kind: SecretKind, raw: string): string {
  if (!isKind(kind)) throw new SecretError(["Unknown key type."]);
  const value = raw.trim();
  const label = SECRET_LABELS[kind];
  if (!value) throw new SecretError([`${label}: paste a value`]);
  if (kind === "stripe_secret_key" && /^(sk|rk)_live_/.test(value)) throw new SecretError([TEST_KEYS_ONLY]);
  if (!FORMATS[kind].test(value)) throw new SecretError([`${label}: ${FORMATS[kind].issue}`]);
  return value;
}

// ---------------------------------------------------------------------------
// Saving and reading
// ---------------------------------------------------------------------------

export async function saveSecret(db: Db, merchantId: string, kind: SecretKind, raw: string, env: Env = process.env): Promise<{ last4: string }> {
  const value = validateSecret(kind, raw);
  const key = parseEncryptionKey(env);
  if (!key) throw new SecretError([NO_ENCRYPTION_KEY]);
  const sealed = encryptSecret(key, merchantId, kind, value);
  const last4 = value.slice(-4);
  await db
    .insert(merchantSecrets)
    .values({ merchantId, kind, ...sealed, last4 })
    .onConflictDoUpdate({ target: [merchantSecrets.merchantId, merchantSecrets.kind], set: { ...sealed, last4, updatedAt: new Date() } });
  return { last4 };
}

/** True when a saved key was removed; the environment's key, if any, applies again. */
export async function deleteSecret(db: Db, merchantId: string, kind: SecretKind): Promise<boolean> {
  const removed = await db
    .delete(merchantSecrets)
    .where(and(eq(merchantSecrets.merchantId, merchantId), eq(merchantSecrets.kind, kind)))
    .returning({ kind: merchantSecrets.kind });
  return removed.length > 0;
}

interface Resolved {
  value: string | null;
  source: "saved" | "environment" | "missing";
  /** A saved key exists but can't be decrypted (the encryption key changed or is unset). */
  unreadable: boolean;
}

async function resolveAll(db: Db, merchantId: string, env: Env): Promise<Record<SecretKind, Resolved>> {
  const key = parseEncryptionKey(env);
  const rows = await db.select().from(merchantSecrets).where(eq(merchantSecrets.merchantId, merchantId));
  const saved = new Map(rows.map((r) => [r.kind, r]));
  const out = {} as Record<SecretKind, Resolved>;
  for (const kind of SECRET_KINDS) {
    const row = saved.get(kind);
    let unreadable = false;
    if (row) {
      try {
        if (!key) throw new Error("no key");
        out[kind] = { value: decryptSecret(key, merchantId, kind, row), source: "saved", unreadable: false };
        continue;
      } catch {
        unreadable = true;
        console.warn(`[settings] saved ${kind} can't be decrypted; re-enter it in Settings`);
      }
    }
    const fromEnv = env[SECRET_ENV_NAMES[kind]]?.trim();
    out[kind] = fromEnv ? { value: fromEnv, source: "environment", unreadable } : { value: null, source: "missing", unreadable };
  }
  return out;
}

/** Server only: the key in use for this shop (saved, else environment), or null. */
export async function getSecret(db: Db, merchantId: string, kind: SecretKind, env: Env = process.env): Promise<string | null> {
  return (await resolveAll(db, merchantId, env))[kind].value;
}

/**
 * The environment with this shop's saved keys in place of the server's. Hand
 * it to `shopCheckoutGateway`, `adapterFromEnv` and `whatsappConfigFromEnv`;
 * modes and other settings pass through unchanged.
 */
export async function sellerEnv(db: Db, merchantId: string, env: Env = process.env): Promise<Env> {
  const resolved = await resolveAll(db, merchantId, env);
  const out: Env = { ...env };
  for (const kind of SECRET_KINDS) out[SECRET_ENV_NAMES[kind]] = resolved[kind].value ?? undefined;
  return out;
}

export interface SecretStatus {
  kind: SecretKind;
  label: string;
  envName: string;
  source: Resolved["source"];
  /** "•••• " and the last four characters; null when no key is in use. */
  masked: string | null;
  unreadable: boolean;
}

export interface SettingsView {
  encryption: "ready" | "missing";
  stripeMode: StripeMode;
  whatsappMode: "mock" | "meta";
  secrets: SecretStatus[];
}

/** What the Settings page may show. The full value is never included, even right after saving. */
export async function settingsView(db: Db, merchantId: string, env: Env = process.env): Promise<SettingsView> {
  const resolved = await resolveAll(db, merchantId, env);
  return {
    encryption: parseEncryptionKey(env) ? "ready" : "missing",
    stripeMode: stripeMode(env),
    whatsappMode: whatsappMode(env),
    secrets: SECRET_KINDS.map((kind) => {
      const { value, source, unreadable } = resolved[kind];
      return { kind, label: SECRET_LABELS[kind], envName: SECRET_ENV_NAMES[kind], source, masked: value ? `•••• ${value.slice(-4)}` : null, unreadable };
    }),
  };
}

// ---------------------------------------------------------------------------
// Test connection
// ---------------------------------------------------------------------------

export interface ConnectionResult {
  ok: boolean;
  message: string;
}

interface StripeAccountsClient {
  accounts: { retrieveCurrent: () => Promise<{ country?: string | null }> };
}

export interface ConnectionDeps {
  env?: Env;
  /** Builds the Stripe client for a key; the real one by default. */
  stripe?: (key: string) => StripeAccountsClient;
  fetch?: typeof fetch;
}

const errorName = (error: unknown) => (error instanceof Error ? error.name : "unknown");

/**
 * The Settings page's "Test" buttons. Stripe: retrieve the key's own account
 * (GET /v1/account). WhatsApp: read the phone number node's
 * display_phone_number. Only a country, a masked number or an error code
 * comes back; Stripe's and Meta's messages are dropped because they can echo
 * the key.
 */
export async function testConnection(db: Db, merchantId: string, target: "stripe" | "whatsapp", deps: ConnectionDeps = {}): Promise<ConnectionResult> {
  const env = await sellerEnv(db, merchantId, deps.env ?? process.env);
  if (target === "stripe") {
    const key = env[SECRET_ENV_NAMES.stripe_secret_key];
    if (!key) return { ok: false, message: "No Stripe secret key is saved here or set on the server." };
    try {
      assertTestKey(key, SECRET_ENV_NAMES.stripe_secret_key);
    } catch {
      return { ok: false, message: TEST_KEYS_ONLY };
    }
    try {
      const account = await (deps.stripe ?? stripeClient)(key).accounts.retrieveCurrent();
      return { ok: true, message: `Connected to a Stripe sandbox account${account.country ? ` in ${account.country}` : ""}.` };
    } catch (error) {
      const e = error as { type?: unknown; code?: unknown };
      const code = typeof e.code === "string" ? e.code : typeof e.type === "string" ? e.type : errorName(error);
      return { ok: false, message: `Stripe refused the key (${code}).` };
    }
  }

  const token = env[SECRET_ENV_NAMES.whatsapp_access_token];
  const phoneNumberId = env[SECRET_ENV_NAMES.whatsapp_phone_number_id];
  if (!token || !phoneNumberId) return { ok: false, message: "Save the WhatsApp access token and phone number ID first." };
  const version = env.WHATSAPP_GRAPH_VERSION?.trim() || DEFAULT_GRAPH_VERSION;
  let response: Response;
  try {
    response = await (deps.fetch ?? fetch)(`https://graph.facebook.com/${version}/${encodeURIComponent(phoneNumberId)}?fields=display_phone_number`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
  } catch (error) {
    return { ok: false, message: `Couldn't reach Meta (${errorName(error)}).` };
  }
  const body = (await response.json().catch(() => null)) as { display_phone_number?: unknown; error?: { code?: unknown } } | null;
  if (!response.ok) {
    const code = typeof body?.error?.code === "number" ? `, code ${body.error.code}` : "";
    return { ok: false, message: `Meta refused the request (HTTP ${response.status}${code}).` };
  }
  const digits = typeof body?.display_phone_number === "string" ? body.display_phone_number.replace(/\D/g, "") : "";
  return { ok: true, message: digits ? `Connected to WhatsApp number ${maskPhone(digits)}.` : "Connected to WhatsApp." };
}
