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

## Local development

Use Node.js LTS 22.12 or newer and pnpm. Copy `.env.example` to `.env`, then run:

```powershell
pnpm install
pnpm dev
```

The development server is available at <http://localhost:3000>. The health endpoint is <http://localhost:3000/api/health>.

## Foundation

Next.js App Router, TypeScript, Tailwind CSS, shadcn/ui, ESLint, Vitest, pnpm, Stripe Node SDK, and Zod are installed. The next database task uses Supabase Postgres and Drizzle; no database credentials are committed. Mock mode keeps development possible before the organizer sandbox and provider accounts arrive.

## Important payment rule

The browser's success redirect never marks a sample order paid. Only a verified, idempotently processed Stripe webhook can do that.
