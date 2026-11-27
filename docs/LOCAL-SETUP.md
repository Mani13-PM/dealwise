# Local setup

## Requirements

- Node.js LTS 22.12 or newer and pnpm. The installed Vitest version requires Node 22.12 or newer.
- Organizer-approved Stripe sandbox credentials before real Stripe integration tasks.
- Supabase and AI provider credentials for their corresponding later tasks.

## Install and run the foundation

```powershell
pnpm install
Copy-Item .env.example .env
pnpm dev
```

The T01 health endpoint runs without external credentials: <http://localhost:3000/api/health>. The Supabase database schema/client are added in T03. Keep `.env` local and never commit it.

## Mock defaults

`STRIPE_MODE=mock` and `WHATSAPP_MODE=mock` keep the demo buildable before credentials arrive. Implementations must show a visible mock banner and call the same domain handlers used by the real adapters. A failing test-mode request must not silently report mock success.

## Stripe

Use only the organizer sandbox. Exporter sandbox variables handle sample payments; platform sandbox variables handle ExportQuote billing. Do not use personal Stripe credentials or live keys. Once T21–T24 exist, follow the Stripe CLI commands and webhook routes added in those tasks. Never expose server keys to browser code.

## Supabase

T03 adds Drizzle migrations and the pooled connection. Configure `DATABASE_URL` from Supabase's pooled connection string. `postgres-js` must use `prepare: false`.

## Missing credentials

No credentials are committed. The environment file contains names and blank placeholders only. External accounts/tokens are user-owned prerequisites described in `TASKS.md`.
