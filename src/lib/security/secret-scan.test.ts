import { describe, expect, it } from "vitest";
import { findSecrets, preview, SECRET_PATTERNS } from "./secret-scan";

/**
 * DW-16 step 5: the secret patterns. Sample values are built at run time
 * from pieces, so this file itself never contains anything the scan flags.
 */

const join = (...parts: string[]) => parts.join("");
const SAMPLES: Record<string, string> = {
  "Stripe secret or restricted key": join("sk", "_test_", "51Fict", "x".repeat(20)),
  "Stripe webhook signing secret": join("wh", "sec_", "AbCd".repeat(8)),
  "Meta access token": join("EA", "AG", "fict".repeat(12)),
  "Anthropic API key": join("sk", "-ant-", "api03-", "f".repeat(30)),
  "Google API key": join("AI", "za", "Fict".repeat(8), "a_1"),
  "Private key": join("-----BEGIN ", "RSA PRIVATE", " KEY-----"),
  "Encryption key assignment": join("SETTINGS_", "ENCRYPTION_KEY=", "A".repeat(43), "="),
};

describe("DW-16 secrets scan", () => {
  it("finds each kind of secret and shows only a prefix and the length", () => {
    expect(SECRET_PATTERNS.map((p) => p.name)).toEqual(Object.keys(SAMPLES));
    for (const [name, value] of Object.entries(SAMPLES)) {
      const findings = findSecrets(`const x = "${value}";`);
      expect(findings).toEqual([{ pattern: name, preview: preview(value) }]);
      expect(findings[0].preview).not.toContain(value.slice(-6));
    }
    expect(findSecrets(join("rk", "_live_", "Q".repeat(24)))).toHaveLength(1);
  });

  it("leaves out exact allowed values, mentions of the names and short placeholders", () => {
    const key = SAMPLES["Stripe secret or restricted key"];
    expect(findSecrets(`${key} ${key}`, new Set([key]))).toEqual([]);
    expect(findSecrets(`${key}`, new Set([`${key}0`]))).toHaveLength(1);
    expect(findSecrets("Set STRIPE_SHOP_SECRET_KEY to an sk_test_ key; whsec_… comes from stripe:setup; SETTINGS_ENCRYPTION_KEY=")).toEqual([]);
    expect(findSecrets("const k = `sk_test_${'x'.repeat(30)}`; whsec_dealwise_dw11_billing_secret")).toEqual([]);
  });

  it("previews long values by their first characters and length", () => {
    expect(preview("abcdefghijklmnopqrstuvwxyz0123")).toBe("abcdefgh… (30 characters)");
    expect(preview("abcdef")).toBe("ab… (6 characters)");
  });
});
