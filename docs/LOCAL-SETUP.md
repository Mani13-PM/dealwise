# Local setup

## Requirements

- Node.js LTS 22.12 or newer and pnpm. The installed Vitest version requires Node 22.12 or newer.
- Organizer-approved Stripe sandbox credentials before real Stripe integration tasks.
- AI provider credentials for the analysis tasks. No database account is needed locally.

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

Use only the organizer sandbox. Exporter sandbox variables handle sample payments; platform sandbox variables handle ExportQuote billing. Do not use personal Stripe credentials or live keys. Once T21–T24 exist, follow the Stripe CLI commands and webhook routes added in those tasks. Never expose server keys to browser code.

## Database

Leave `DATABASE_URL` empty to use the embedded PGlite database in `PGLITE_DATA_DIR` (default `./.data/pglite`). For a hosted deployment, set `DATABASE_URL` to any Postgres connection string (pooled strings work: `postgres-js` runs with `prepare: false`). Run `pnpm db:setup` once to migrate and seed; it is safe to rerun.

## Missing credentials

No credentials are committed. The environment file contains names and blank placeholders only. External accounts/tokens are user-owned prerequisites described in `TASKS.md`.
