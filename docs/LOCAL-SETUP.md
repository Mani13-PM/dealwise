# Local setup

## Requirements

- Node.js LTS 22.12 or newer and pnpm. The installed Vitest version requires Node 22.12 or newer.
- The organisers' Stripe sandbox keys, from DW-09 on. Mock mode works without them.
- An Anthropic API key for the assistant, from DW-07 on. Without it the assistant runs in a labelled scripted mode.
- No database account is needed locally.

## Install and run the foundation

```powershell
pnpm install
Copy-Item .env.example .env   # set DEMO_PASSWORD and SESSION_SECRET (32+ characters)
pnpm db:setup
pnpm dev
```

Run `pnpm db:setup` before `pnpm dev`, then sign in at <http://localhost:3000/dashboard> with `DEMO_PASSWORD`. Keep `.env` local and never commit it.

## Mock defaults

`STRIPE_MODE=mock` and `WHATSAPP_MODE=mock` keep the demo buildable before credentials arrive. Implementations must show a visible mock banner and call the same domain handlers used by the real adapters. A failing test-mode request must not silently report mock success.

## Stripe

Use only the organisers' sandbox. `STRIPE_SHOP_*` is the seller's account (buyer Checkout and Payment Links); `STRIPE_BILLING_*` is Dealwise's account (the $0.50 meter). With one sandbox, both can hold the same key. Never use personal or live keys, and never expose server keys to browser code. To receive webhooks locally, forward them with the Stripe CLI to `/api/webhooks/stripe` (added in DW-11).

## Database

Leave `DATABASE_URL` empty to use the embedded PGlite database in `PGLITE_DATA_DIR` (default `./.data/pglite`). For a hosted deployment, set `DATABASE_URL` to any Postgres connection string (pooled strings work: `postgres-js` runs with `prepare: false`). Run `pnpm db:setup` once to migrate and seed; it is safe to rerun.

## Missing credentials

No credentials are committed. `.env.example` holds names and blank placeholders only. Hosted keys go in Vercel's project settings. The WhatsApp and Vercel setup steps are in the README.
