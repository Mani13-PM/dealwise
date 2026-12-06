# Step 7: first deploy

No ticket number. This is the first point where there's something to submit.
It needs your OK to push, which you gave ("11. Sure").

## Steps

```
1. Merge the ticket branches in order into `feat/dw-20-buyer-accounts` (06, 07, 08, 20, 09, 11). All checks green. This is the code integration/release branch; `master` is an older `mini-pim` baseline. It is the repository's default branch (since 6 Dec 2026).
2. Neon: create a project in a US region close to Vercel's.
   Copy two URLs: the pooled one (for the app) and the direct one (for migrations).
3. Migrations, from your PC, never at runtime:                                   // G16
     DATABASE_URL=<direct URL> pnpm db:migrate
     DATABASE_URL=<direct URL> pnpm db:seed          // fictional data only
4. Vercel: import the repo. Environment variables (Production and Preview):
     DATABASE_URL (pooled), SESSION_SECRET, DEMO_PASSWORD, DEMO_BUYER_PASSWORD,
     ANTHROPIC_API_KEY, ANTHROPIC_MODEL, STRIPE_MODE=test,
     STRIPE_SHOP_SECRET_KEY, STRIPE_BILLING_SECRET_KEY (same sandbox key),
     APP_BASE_URL=https://<app>.vercel.app, WHATSAPP_MODE=mock
5. Configure Vercel's Production Branch as `feat/dw-20-buyer-accounts`. After the owner's deployment approval, push that branch; Vercel builds and deploys. Do not use the old planning branch `docs/dw-00-ticket-plan` or the stale `master` baseline.
6. Webhook: APP_BASE_URL=<public url> pnpm stripe:setup
     → creates one endpoint at /api/webhooks/stripe with the DW-11 + DW-12 events
     → put its whsec_ in Vercel as STRIPE_SHOP_WEBHOOK_SECRET and STRIPE_BILLING_WEBHOOK_SECRET
     → redeploy so the new variables load
7. Stripe dashboard by hand: business name "Saffron Thread (demo)", branding,
   Adaptive Pricing on, international payments on.
8. Smoke test on the public URL:
     chat → add to bag → /pay → test card 4242 4242 4242 4242 → order paid in the dashboard
     and in the chat; the stripe_events row is processed; replay the event from Stripe → no change.
```

## Checks before calling it done

- `pnpm build` passes locally against PGlite and on Vercel against Neon.
- The Neon driver uses `prepare: false` with the pooled URL.
- No key appears in the build log or the client bundle (search `.next/static` for `sk_`).
- `/dashboard` asks for the password; `/api/webhooks/*` refuses unsigned requests.
- A failed deploy can be rolled back to the previous Vercel deployment.

Gap: G16.
