> **Superseded.** This is the task list for the earlier ExportQuote product.
> The current plan is [docs/TICKETS.md](docs/TICKETS.md) and
> [docs/IMPLEMENTATION-PLAN.md](docs/IMPLEMENTATION-PLAN.md). Kept for history only.

# ExportQuote task plan

## Agent prompt

Read `AGENTS.md`, `docs/PRODUCT-SPEC.md`, `docs/ARCHITECTURE.md`, `docs/PROJECT-REVIEW.md`, and this file. Do task **T__ only**. Respect its dependencies and file ownership. Check its “Done when” criteria, then run `pnpm typecheck`, `pnpm lint`, and `pnpm test`. Commit the task-scoped change if Git is available and the repo is initialized; otherwise report that blocker. List changed files and open issues, then stop. Do not start the next task.

## GitHub issue and PR execution

Use `docs/IMPLEMENTATION-PLAN.md` for the serial ticket/PR order, branch names, dependency gates, ownership boundaries, release criteria, and hackathon submission lane. The initial foundation is `EQ-000` / T01. Do not create a GitHub issue, branch, or PR for a later task until its documented dependencies are merged. Use the repository issue and PR templates.

## Chennai P0 priority

The team is registered for Chennai. Follow the P0 vertical slice in `docs/IMPLEMENTATION-PLAN.md` before the full backlog: versioned catalogue, website/email/WhatsApp mock intake, live LLM extraction and multilingual drafting, approval-controlled action, deterministic offer, mock Checkout/Payment Link, and visible payment state. This P0 path uses only synthetic data and explicit mock labels while Supabase, Meta, and the organiser Stripe sandbox are pending. AI output remains advisory and cannot bypass approval, security, pricing, or payment rules. The registered submission portal sets the deadline.

## Critical path

| Day | Tasks | Milestone |
|---|---|---|
| 1 | T01–T03 | App scaffold, deployment path, database |
| 2 | T04–T05 | Demo login and seeded fixtures |
| 3 | T06–T08 | Website/email intake and attachment handling |
| 4 | T09 | WhatsApp mock then Meta adapter |
| 5 | T10–T11 | Inbox and deterministic security checks |
| 6 | T12–T14 | Analysis, grouping, processing pipeline |
| 7 | T15–T16 | Evaluation and approved follow-ups |
| 8 | T17–T19 | Buyer replies, catalogue, pricing engine |
| 9 | T20–T21 | Approved quote, PDF, mock payments |
| 10 | T22–T24 | Approved Stripe sandbox, Checkout, exporter webhook |
| 11 | T25–T27 | Payment Link, platform billing, usage events |
| 12 | T28–T29 | Credit packs and billing page |
| 13 | T30–T31 | Reliability and test record |
| 14 | T32 | Demo ready |

Stripe timing: T22–T24 start when the organizer sandbox arrives. Keep building in mock mode before then. Run T26 at least one day before the demo and rehearse invoice timing in the approved sandbox. If behind, drop Should tasks only; do not drop definition-of-done criteria.

## Tasks

### T01 — Project setup

Set up current stable Next.js App Router, TypeScript, Tailwind, shadcn/ui, ESLint, Vitest, and pnpm. Add `dev`, `build`, `typecheck`, `lint`, and `test` scripts; MIT `LICENSE`; a project README; `.env.example`; and `GET /api/health` returning `{ "ok": true }`.

**Done when:** all five scripts run and `/api/health` returns HTTP 200 with the expected JSON.

### T02 — Deploy plan

Document how the user connects the repo to Vercel and Supabase, sets environment variables, and deploys. Do not create external accounts or publish without the user's participation.

**Done when:** deployment steps are in README and public HTTPS `/api/health` works after user-led deployment.

### T03 — Database

Create the Drizzle schema and migrations for the tables and fields in `docs/PRODUCT-SPEC.md`. Build a server-only DB client with the Supabase pooled URL and `prepare: false` in `postgres-js`.

**Done when:** migration applies to Supabase and a test can write/read an exporter. Review and lock schema/contracts before T04+.

### T04 — Demo login

Implement `/login` using `DEMO_PASSWORD`, signed HTTP-only cookie, and protection for `/dashboard/*`. Keep `/enquire`, `/pay/*`, `/api/webhooks/*`, and `/api/health` public.

**Done when:** signed-out dashboard requests redirect; wrong passwords fail; public routes and webhooks remain accessible.

### T05 — Demo data and fixtures

Seed the exporter/catalogue/settings; create `fixtures/catalogue.csv`, fictional attachment fixtures, and 20 JSON enquiries with expected results from the spec. `pnpm demo:reset` clears runtime demo records but keeps catalogue/config. Seed and reset must be repeatable.

**Done when:** running seed twice creates no duplicates; every fixture passes its Zod schema; personal-looking sample data remains fictional.

### T06 — Website form

Add `/enquire` for Meera Textiles with name, company, country, email, product, quantity, details, optional PDF ≤10 MB, hidden honeypot, and Zod validation. Save enquiry/message/attachment metadata and show confirmation. Start processing through `after()` only after persistence.

**Done when:** valid forms persist; invalid forms show errors; non-PDF rejected; honeypot dropped; processing can be retried.

### T07 — Email intake

Add dashboard paste/upload intake for From, Reply-To, subject, body, or `.eml` parsed with `mailparser`. Save headers and attachment metadata. Never parse HTML attachments.

**Done when:** suspicious purchase-order email is saved with sender mismatch and HTML metadata only.

### T08 — Attachment processing

Detect extension/content mismatch; enforce 10 MB and 20-page limits; extract PDF text with `unpdf` up to 20,000 characters; treat HTML/script/archive as name/type metadata only; delete temporary files.

**Done when:** tests cover real PDF text, fake PDF detection, HTML never read, and temporary files removed.

### T09 — WhatsApp inbound/outbound

Create one mock/Meta adapter in `lib/channels/whatsapp.ts`. Implement GET verification; POST raw-body HMAC-SHA256 validation; unique message IDs; quick acknowledgement and persisted work; ignore status updates; media download; 14-day thread joining; 24-hour send window; text/PDF sends. Add `/dashboard/dev/whatsapp` buyer simulator.

**Done when:** signature and duplicate tests pass; mock simulator creates enquiries and replies. With Meta credentials, a real test message arrives and a reply reaches the test phone.

### T10 — Inbox and enquiry detail

Build `/dashboard/inbox` filters/counters and `/dashboard/enquiries/[id]` conversation, attachments, extracted evidence, missing fields, reasons, security signals, drafts, product match, group override, and rerun. Mask phones except last four digits. Refresh while processing.

**Done when:** all fixtures render; filters work; no full phone number appears.

### T11 — Security checks

Implement pure `checkSecurity(input)` exactly as the spec. Return structured, reviewable signals.

**Done when:** S1–S4 produce expected signals; R/N fixtures do not; malicious messages/URLs are never executed or fetched.

### T12 — AI analysis

Build configurable Vercel AI SDK client with provider/model from env; implement structured Analyze call, schema/evidence checks, 30-second timeout and one validation retry.

**Done when:** recorded outputs cover parsing/evidence; Anna's first message returns quantity 500 as evidenced and logo as missing.

### T13 — Matching, rules, and groups

Implement structured catalogue match, required details, MOQ, deterministic group decision, reasons, next steps.

**Done when:** unit tests cover rules; recorded N1/L1/S1 outputs become Needs details/Low priority/Potentially suspicious.

### T14 — Processing pipeline

Implement `processEnquiry(id)` through security, analysis, match, rule decisions, persistence, and audit log. Track status/error and retry. Call from all intake routes only after persistence.

**Done when:** demo enquiries reach a group within 20 seconds; forced AI failure is visible and retryable.

### T15 — Evaluation

Implement `pnpm eval` over all 20 fixtures without changing demo data. Compare group, missing details, SKU, and evidence checks; write `eval/results.md`.

**Done when:** report lists every failure; target ≥17/20 correct groups and no invented values. Report actual results.

### T16 — Follow-ups and approval

Draft localized missing-field questions with English translation. Support exporter edit, approve/send on WhatsApp, or copy/mark-sent on website/email. Send service enforces approved state.

**Done when:** Anna's German draft asks only for the logo file and print colour; test proves unapproved text cannot send; stage becomes `followup_sent`.

### T17 — Buyer replies

New messages on open enquiries append to conversation and trigger analysis over the complete thread.

**Done when:** Anna's reply moves her to Ready to quote with logo and “Schwarz” evidenced.

### T18 — Catalogue and pricing settings

Build catalogue page, CSV import with minor-unit parsing (no floats), product/tier listing, and pricing form.

**Done when:** fixture CSV imports; bad rows explain why; reimport updates by SKU.

### T19 — Pricing engine

Create pure integer minor-unit pricing functions matching the rules and reference values in `docs/PRODUCT-SPEC.md`.

**Done when:** every reference case passes; same input always yields same output; below-MOQ errors explicitly.

### T20 — Quote, PDF, approval, send

On Ready to quote, confirm SKU/inputs, show a complete breakdown, generate quote PDF (bulk and sample sections), create custom sample order/pay token, and draft a no-price/no-URL cover. One approval action covers quote and exact message. Revisions create a new version.

**Done when:** Anna's PDF shows €1,190 bulk FOB Chennai and €45 samples; download works; revision does not double-count; nothing sends unapproved.

### T21 — Stripe clients and mock payments

Create exporter/platform Stripe clients behind interfaces and explicit `STRIPE_MODE`. Mock `/pay/{token}` includes simulate success/failure and a visible banner. Mock and real flows use the same domain handler.

**Done when:** mock pay marks order Sample Paid and records one mock usage event; no fallback from failed test Stripe calls.

### T22 — Stripe smoke test (when sandbox arrives)

Create `scripts/stripe-smoke.ts`: €1 Checkout, webhook endpoint setup, one meter event, and one credit grant. Never use a personal Stripe account.

**Done when:** 3DS sandbox payment webhook verifies and meter/grant succeed. Record India-specific errors.

### T23 — Exporter setup and real Checkout

Create rerunnable sample-pack Product/Price/Payment Link script. Switch `/pay/{token}` to one-time EUR Checkout, address collection, export description, metadata, and Session reuse rules from the spec.

**Done when:** Anna completes 3DS; Checkout collects required addresses and Stripe records description/metadata.

### T24 — Exporter webhook

Build `/api/webhooks/stripe/exporter` for completed/expired sessions and payment failures. Associate sample-pack payment via `client_reference_id`. Persist event before fast 2xx; retry work safely.

**Done when:** paid session updates order; replay is no-op; declined card records error; expired Session leaves stable pay link working; success-page visit changes nothing.

### T25 — Low-priority Payment Link reply

Draft localized product/quantity question; append Payment Link plus enquiry `client_reference_id`; require approval then copy/send.

**Done when:** L1 link has reference ID and sample-pack test payment maps to that enquiry exactly once.

### T26 — Platform Billing setup

Create idempotent Stripe platform setup script for INR quote/sample meters and prices, daily demo or monthly production subscription, sample credit pack, optional promotional grant.

**Done when:** running twice creates no duplicates and demo subscription is active with both meter prices.

### T27 — Usage events

Create usage ledger, send meter events with stable unique identifiers, update statuses, and retry. Hook to approved quote send and paid sample event.

**Done when:** each quote/enquiry and paid order counts once; revised/resend/replayed events do not double count; Stripe eventually shows them.

### T28 — Credit packs

Add ₹1,500 pack checkout and platform webhook credit grant with idempotency key `credit_grant:{session_id}`.

**Done when:** webhook replay creates exactly one paid grant.

### T29 — Billing page

Show local usage, Stripe balance/ledger, estimated balance, invoice preview, latest finalized invoice, retry action, and mock banner.

**Done when:** rehearsed daily cycle shows finalized invoice with credits applied; previews are labeled estimates.

### T30 — Reliability

Improve user-facing integration errors, retryable event visibility, and safe logs. Do not expose personal data or stack traces.

**Done when:** technical scenarios in T31 pass.

### T31 — Test and evaluation record

Run the technical matrix in `docs/PRODUCT-SPEC.md` plus all fixture evaluation. Save real results to `docs/test-results.md`.

**Done when:** duplicate messages/events are idempotent; bad signatures reject; triage and MOQ cases are correct; no unapproved sends; Checkout redirect alone does not pay; credit grant is unique; reports record actual outcomes.

### T32 — Demo and submission

Verify reset, write final README (purpose, architecture, setup/env, Stripe scripts, demo, real evaluation/results, limits), one-page `docs/write-up.md`, and backup video/screenshots. Rehearse twice.

**Done when:** full demo works twice from reset without fixes. State limits: test-only, one exporter, India Stripe eligibility, no Connect.

## User-owned prerequisites

- Before T02: create Vercel, Supabase, and AI-provider accounts; set environment variables.
- Before T09: create Meta developer app and WhatsApp test number, test recipient, System User token, webhook URL/verify token, and `messages` subscription.
- At the 30 Nov webinar ask: one or two Stripe sandboxes? Metronome included? How can an Indian startup go live with Stripe?
- When organizer sandbox arrives: add keys locally and run T22 that day.
- Before demo: full rehearsal the day before; confirm WhatsApp token/test recipient, rehearse twice, record backup, pack hotspot.

## Should tasks (only after T32 or when ahead)

S1 Excel catalogue/attachments; S2 image analysis; S3 USD/GBP quotes and Payment Links; S4 Radar risk signal; S5 refunds; S6 buyer payment-received WhatsApp message; S7 private logo storage; S8 email replies; S9 GitHub Actions; S10 Playwright full mock-flow test.

### S11 — Development-only PhonePe Arnold code-review pilot

After the project is committed to a GitHub repository and a pull request exists, evaluate [PhonePe Arnold](https://phonepe.github.io/arnold/) as development-only review tooling. Do not add it to the app, deployment, demo, or production architecture. Run it with a GitHub App installed only on the project repository, a self-hosted Docker/Podman deployment, and a tool-calling OpenAI-compatible model. Start with a throwaway PR or Arnold dry run before posting findings to project pull requests.

Configure three ExportQuote personas: approval/state-transition integrity; Stripe/webhook idempotency and payment authority; and untrusted-input, attachments, integer-money, and pricing-rule boundaries. Arnold findings are triaged by a human and never replace task checks or acceptance tests.

**Done when:** the three personas review a test pull request, their findings are recorded with accepted/rejected rationale, and the setup does not expose secrets or real buyer data.
