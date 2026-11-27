# ExportQuote

**From overseas enquiry to paid sample order.**

ExportQuote helps small Indian manufacturers sort overseas enquiries, ask for missing details in the buyer's language, match catalogue products, approve deterministic quotations, and collect sample payments.

## Project files

- [Project instructions](AGENTS.md): product guardrails and coding rules.
- [Task plan](TASKS.md): sequenced work and acceptance criteria.
- [Product specification](docs/PRODUCT-SPEC.md): full demo, pricing, AI, security, and integration requirements.
- [Architecture](docs/ARCHITECTURE.md): trust boundaries and technical decisions.
- [Plan review and GitHub scan](docs/PROJECT-REVIEW.md): findings, risks, and agent work plan.
- [Local setup](docs/LOCAL-SETUP.md): setup steps and mock-mode defaults.
- [Mini-PIM](docs/PIM.md): catalogue model, versioning, CSV format and discount rules.

## Local development

Use Node.js LTS 22.12 or newer and pnpm.

```powershell
pnpm install
Copy-Item .env.example .env   # then set DEMO_PASSWORD and a 32+ character SESSION_SECRET
pnpm db:setup                 # migrate and seed Meera Textiles, pricing rules and the catalogue
pnpm dev
```

Open <http://localhost:3000/dashboard> and sign in with `DEMO_PASSWORD`. The health endpoint is <http://localhost:3000/api/health>.

With `DATABASE_URL` empty, the app uses an embedded Postgres (PGlite) stored in `./.data/pglite`, so no database account is needed. Set `DATABASE_URL` to a `postgres://` URL to use a real Postgres server; run `pnpm db:setup` against it once.

| Command | What it does |
| --- | --- |
| `pnpm db:setup` | Apply migrations and seed the demo data (safe to rerun) |
| `pnpm db:generate` | Create a new migration after changing `src/lib/db/schema.ts` |
| `pnpm typecheck` / `pnpm lint` / `pnpm test` | Checks; tests use an in-memory PGlite |

## What works today

- **Mini-PIM catalogue** at `/dashboard/catalogue`: products with attribute families, typed and translatable attributes, price tiers, floor prices, completeness, full version history and stale-edit protection. See [docs/PIM.md](docs/PIM.md).
- **CSV import and export** with per-row errors, a preview that rolls back, and update-by-SKU.
- **Pricing rules** at `/dashboard/settings/pricing`, including the discount policy (automatic limit, approval limit, auto-send).
- **Pricing engine** (`src/lib/pricing`): integer-only bulk and sample pricing that passes every reference case in the spec, plus discount bands.
- **Demo login** protecting `/dashboard/*`.

## Stack

Next.js App Router, TypeScript, Tailwind CSS, shadcn/ui, ESLint, Vitest, pnpm, Drizzle ORM (Postgres or embedded PGlite), Stripe Node SDK, and Zod. No credentials are committed. Mock modes keep development possible before the organizer sandbox and provider accounts arrive.

## Important payment rule

The browser's success redirect never marks a sample order paid. Only a verified, idempotently processed Stripe webhook can do that.
