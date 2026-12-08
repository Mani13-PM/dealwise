# DW-15: seller's keys stored encrypted

Step 13 · branch `feat/dw-15-onboarding-keys` · migration
`0015_dw15_merchant_secrets` (built; 0013 was taken by DW-10) · module
`src/lib/settings/secrets` · page
`/dashboard/settings`.

**Goal.** A seller can paste their own Stripe and WhatsApp keys. They are
encrypted at rest, shown masked, and never logged. This stands in for Stripe
Connect, which is out of scope.

## Pseudocode

```
CONSTANTS: ALGO AES-256-GCM; KEY ← base64 decode SETTINGS_ENCRYPTION_KEY (must be 32 bytes, else refuse to start)

ALGORITHM: saveSecret(merchant, kind, value)
  value ← trim; validate by kind:
     stripe_secret_key       ^sk_test_[A-Za-z0-9]{20,}$   (sk_live_ refused in this build)
     stripe_webhook_secret   ^whsec_[A-Za-z0-9]{20,}$
     whatsapp_access_token   20..1024 printable
     whatsapp_app_secret     ^[a-f0-9]{32}$
     whatsapp_phone_number_id ^\d{5,20}$
     whatsapp_verify_token   16..128 printable
  iv ← 12 random bytes
  {ciphertext, tag} ← encrypt(KEY, iv, value, additionalData = merchant.id + ":" + kind)
  UPSERT merchant_secrets(merchant, kind, ciphertext, iv, tag, last4 ← last 4 characters)

ALGORITHM: getSecret(merchant, kind)                    // server only
  row ← merchant_secrets; IF row THEN RETURN decrypt(...)  // a wrong tag throws → treat as missing, log kind only
  RETURN env fallback for that kind, or NONE             // G22: saved key wins, env is the default

ALGORITHM: settingsView(merchant)
  FOR EACH kind: {set: bool, source: saved | environment | missing, masked: "••••" + last4}
  // The full value is never sent to the browser, even right after saving.

ALGORITHM: testConnection(kind)                         // "Test" button
  stripe → stripe.accounts.retrieve() with the key; show country and "sandbox" or an error code
  whatsapp → GET /<phone_number_id>?fields=display_phone_number; show the masked number
```

All Stripe and WhatsApp clients get their keys through `getSecret`, not by
reading `process.env` directly. A lint rule or a test enforces this.

## Edge cases

- `SETTINGS_ENCRYPTION_KEY` changes → stored secrets can't be decrypted; the
  page shows "re-enter keys". Key rotation is out of scope.
- A live key is pasted → refused with "This demo accepts test keys only".

## Tests

1. A round trip encrypts and decrypts; the database row contains no plain text.
2. Changing the additional data (another merchant or kind) fails to decrypt.
3. The settings view returns only masked values.
4. Saved beats environment; deleting the saved one falls back to environment.
5. Logs from save and test contain no key (capture the logger in the test).
6. `sk_live_` is refused.

Complexity: O(1). Gap: G22.
