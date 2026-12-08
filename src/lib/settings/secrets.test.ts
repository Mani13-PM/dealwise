import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  decryptSecret,
  encryptSecret,
  parseEncryptionKey,
  SECRET_ENV_NAMES,
  SECRET_KINDS,
  SecretError,
  TEST_KEYS_ONLY,
  validateSecret,
  type SecretKind,
} from "./secrets";

/**
 * DW-15 without a database: the encryption key, AES-256-GCM sealing with the
 * merchant and kind as additional data, and the format checks for each kind.
 * Every value here is fictional.
 */

const KEY = randomBytes(32);
const STRIPE_KEY = `sk_test_${"A1b2C3d4".repeat(4)}`;

function issues(kind: SecretKind, value: string): string[] {
  try {
    validateSecret(kind, value);
  } catch (error) {
    if (error instanceof SecretError) return error.issues;
    throw error;
  }
  return [];
}

describe("DW-15 encryption key", () => {
  it("reads 32 base64 bytes, treats an empty value as not set, and refuses anything else", () => {
    expect(parseEncryptionKey({})).toBeNull();
    expect(parseEncryptionKey({ SETTINGS_ENCRYPTION_KEY: "  " })).toBeNull();
    expect(parseEncryptionKey({ SETTINGS_ENCRYPTION_KEY: ` ${KEY.toString("base64")} ` })?.equals(KEY)).toBe(true);
    expect(parseEncryptionKey({ SETTINGS_ENCRYPTION_KEY: KEY.toString("base64url") })?.equals(KEY)).toBe(true);
    expect(() => parseEncryptionKey({ SETTINGS_ENCRYPTION_KEY: randomBytes(16).toString("base64") })).toThrow(/32 bytes/);
    expect(() => parseEncryptionKey({ SETTINGS_ENCRYPTION_KEY: "not base64 at all!" })).toThrow(/32 bytes/);
  });
});

describe("DW-15 sealing", () => {
  it("round-trips, uses a fresh IV each time, and keeps no plain text (test 1)", () => {
    const a = encryptSecret(KEY, "merchant-1", "stripe_secret_key", STRIPE_KEY);
    const b = encryptSecret(KEY, "merchant-1", "stripe_secret_key", STRIPE_KEY);
    expect(a.iv).toHaveLength(12);
    expect(a.authTag).toHaveLength(16);
    expect(Buffer.from(a.iv).equals(Buffer.from(b.iv))).toBe(false);
    expect(Buffer.from(a.ciphertext).equals(Buffer.from(b.ciphertext))).toBe(false);
    expect(Buffer.from(a.ciphertext).includes(Buffer.from(STRIPE_KEY))).toBe(false);
    expect(decryptSecret(KEY, "merchant-1", "stripe_secret_key", a)).toBe(STRIPE_KEY);
  });

  it("fails to decrypt for another merchant, another kind, another key or a changed byte (test 2)", () => {
    const sealed = encryptSecret(KEY, "merchant-1", "whatsapp_verify_token", "fictional-verify-token-0001");
    expect(() => decryptSecret(KEY, "merchant-2", "whatsapp_verify_token", sealed)).toThrow();
    expect(() => decryptSecret(KEY, "merchant-1", "whatsapp_access_token", sealed)).toThrow();
    expect(() => decryptSecret(randomBytes(32), "merchant-1", "whatsapp_verify_token", sealed)).toThrow();
    const tampered = Buffer.from(sealed.ciphertext);
    tampered[0] ^= 1;
    expect(() => decryptSecret(KEY, "merchant-1", "whatsapp_verify_token", { ...sealed, ciphertext: tampered })).toThrow();
  });
});

describe("DW-15 key formats", () => {
  it("refuses live Stripe keys with the demo's message (test 6)", () => {
    expect(issues("stripe_secret_key", `sk_live_${"x".repeat(30)}`)).toEqual([TEST_KEYS_ONLY]);
    expect(issues("stripe_secret_key", `rk_live_${"x".repeat(30)}`)).toEqual([TEST_KEYS_ONLY]);
  });

  it("accepts each kind's format after trimming and names the field on a mistake", () => {
    expect(validateSecret("stripe_secret_key", `  ${STRIPE_KEY}\n`)).toBe(STRIPE_KEY);
    expect(issues("stripe_secret_key", "sk_test_short")).toEqual(["Stripe secret key: paste the full key that starts with sk_test_"]);
    expect(issues("stripe_secret_key", `pk_test_${"x".repeat(30)}`)).toEqual(["Stripe secret key: paste the full key that starts with sk_test_"]);

    expect(validateSecret("stripe_webhook_secret", `whsec_${"Ab12".repeat(8)}`)).toBe(`whsec_${"Ab12".repeat(8)}`);
    expect(issues("stripe_webhook_secret", "whsec_short")).toEqual(["Stripe webhook signing secret: paste the full secret that starts with whsec_"]);

    expect(validateSecret("whatsapp_access_token", "E".repeat(20))).toBe("E".repeat(20));
    expect(issues("whatsapp_access_token", "E".repeat(19))).toEqual(["WhatsApp access token: 20 to 1024 characters, no spaces"]);
    expect(issues("whatsapp_access_token", `${"E".repeat(20)} x`)).toEqual(["WhatsApp access token: 20 to 1024 characters, no spaces"]);
    expect(issues("whatsapp_access_token", "E".repeat(1025))).toEqual(["WhatsApp access token: 20 to 1024 characters, no spaces"]);

    expect(validateSecret("whatsapp_app_secret", "0123456789abcdef0123456789abcdef")).toBe("0123456789abcdef0123456789abcdef");
    expect(issues("whatsapp_app_secret", "0123456789ABCDEF0123456789ABCDEF")).toEqual(["WhatsApp app secret: 32 characters, 0-9 and a-f"]);

    expect(validateSecret("whatsapp_phone_number_id", "100000000000099")).toBe("100000000000099");
    expect(issues("whatsapp_phone_number_id", "1234")).toEqual(["WhatsApp phone number ID: 5 to 20 digits"]);

    expect(validateSecret("whatsapp_verify_token", "fictional-token-16")).toBe("fictional-token-16");
    expect(issues("whatsapp_verify_token", "short")).toEqual(["WhatsApp verify token: 16 to 128 characters, no spaces"]);
  });

  it("asks for a value when the field is empty", () => {
    expect(issues("whatsapp_verify_token", "   ")).toEqual(["WhatsApp verify token: paste a value"]);
  });

  it("maps every kind to the environment variable it replaces", () => {
    expect(SECRET_KINDS.map((k) => SECRET_ENV_NAMES[k])).toEqual([
      "STRIPE_SHOP_SECRET_KEY",
      "STRIPE_SHOP_WEBHOOK_SECRET",
      "WHATSAPP_ACCESS_TOKEN",
      "WHATSAPP_APP_SECRET",
      "WHATSAPP_PHONE_NUMBER_ID",
      "WHATSAPP_VERIFY_TOKEN",
    ]);
  });
});
