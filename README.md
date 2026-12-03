# Dealwise AI Assistant

**From a vague international enquiry to a paid order, within the seller's rules.**

Dealwise AI Assistant is an AI sales assistant for small fashion sellers who sell abroad. It qualifies buyers on the website chat and WhatsApp, recommends real products from the seller's catalogue, builds carts and quotes priced by code, asks the seller to approve anything outside the rules, and takes payment through Stripe. The repository is still named ExportQuote.

The demo merchant, products and customers are fictional.

## Project files

- [Tickets](docs/TICKETS.md): the current build plan, one branch per ticket, with acceptance tests.
- [PIM-lite](docs/PIM.md): catalogue model, variants, versioning and CSV format.
- [Local setup](docs/LOCAL-SETUP.md): setup steps and mock-mode defaults.
- [Project instructions](AGENTS.md): guardrails and coding rules.
- Earlier ExportQuote B2B planning docs (`TASKS.md`, `docs/PRODUCT-SPEC.md`, `docs/IMPLEMENTATION-PLAN.md`, `docs/ARCHITECTURE.md`, `docs/PROJECT-REVIEW.md`) are kept for reference; `docs/TICKETS.md` supersedes them.

## Local development

Use Node.js LTS 22.12 or newer and pnpm.

```powershell
pnpm install
Copy-Item .env.example .env   # then set DEMO_PASSWORD and a 32+ character SESSION_SECRET
pnpm db:setup                 # migrate and seed the fictional demo store and its catalogue
pnpm dev
```

Open <http://localhost:3000/dashboard> and sign in with `DEMO_PASSWORD`. The health endpoint is <http://localhost:3000/api/health>.

With `DATABASE_URL` empty, the app uses an embedded Postgres (PGlite) stored in `./.data/pglite`, so no database account is needed. Set `DATABASE_URL` to a `postgres://` URL to use a real Postgres server; run `pnpm db:setup` against it once.

| Command | What it does |
| --- | --- |
| `pnpm db:setup` | Apply migrations and seed the demo data (safe to rerun) |
| `pnpm db:generate --name <ticket>_<change>` | Create a new migration after changing `src/lib/db/schema/*` |
| `pnpm typecheck` / `pnpm lint` / `pnpm test` | Checks; tests use an in-memory PGlite |

## What works today

- **PIM-lite catalogue** at `/dashboard/catalogue`: fashion products with variants (size, colour, SKU, stock), availability, lead time, retail and minimum price, attribute families, completeness, full version history and stale-edit protection. See [docs/PIM.md](docs/PIM.md).
- **CSV import and export** with per-row errors, a preview that rolls back, and update-by-SKU.
- **Demo login** protecting `/dashboard/*`.

See [docs/TICKETS.md](docs/TICKETS.md) for what comes next.

## Stack

Next.js App Router, TypeScript, Tailwind CSS, shadcn/ui, ESLint, Vitest, pnpm, Drizzle ORM (Postgres or embedded PGlite), Stripe Node SDK, and Zod. No credentials are committed. Mock modes keep development possible before the organizer sandbox and provider accounts arrive.

## Important payment rule

The browser's success redirect never marks an order paid. Only a verified, idempotently processed Stripe webhook can do that.
