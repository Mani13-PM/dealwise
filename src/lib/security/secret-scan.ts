/**
 * DW-16 step 5: find secrets in text (git history, tracked files, the built
 * app). A finding says which kind of secret and where, and shows only the
 * prefix and length, so running the scan never prints a key.
 */

export interface SecretPattern {
  name: string;
  re: RegExp;
}

export const SECRET_PATTERNS: SecretPattern[] = [
  { name: "Stripe secret or restricted key", re: /\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}/g },
  { name: "Stripe webhook signing secret", re: /\bwhsec_[A-Za-z0-9+/=]{24,}/g },
  { name: "Meta access token", re: /\bEAA[A-Za-z0-9]{40,}/g },
  { name: "Anthropic API key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { name: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}/g },
  { name: "Private key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: "Encryption key assignment", re: /SETTINGS_ENCRYPTION_KEY["']?\s*[:=]\s*["']?[A-Za-z0-9+/_-]{43}=?/g },
];

export interface SecretFinding {
  pattern: string;
  /** The first characters and the length, never the whole value. */
  preview: string;
}

export const preview = (value: string) => `${value.slice(0, Math.min(8, Math.floor(value.length / 3)))}… (${value.length} characters)`;

/**
 * Every match of every pattern, except the fictional values listed in
 * `allowed` (exact matches only, each with a reason in the allowlist file).
 */
export function findSecrets(text: string, allowed: ReadonlySet<string> = new Set()): SecretFinding[] {
  const findings: SecretFinding[] = [];
  for (const { name, re } of SECRET_PATTERNS) {
    for (const match of text.matchAll(new RegExp(re.source, re.flags))) {
      if (!allowed.has(match[0])) findings.push({ pattern: name, preview: preview(match[0]) });
    }
  }
  return findings;
}
