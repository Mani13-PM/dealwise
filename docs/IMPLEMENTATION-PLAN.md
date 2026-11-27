# ExportQuote engineering delivery plan

## Chennai P0 vertical slice

**Planning date:** 27 November 2026  
**Registered city:** Chennai  
**Submission target:** confirm the team's portal cutoff immediately. A public Chennai event listing currently names 28 November; the registered portal is authoritative. [Chennai event listing](https://palaner.com/events/luma-15472e21ba)

The immediate goal is a demonstrable exporter workflow, rather than the entire long-horizon backlog:

```mermaid
flowchart LR
  C[Versioned PIM catalogue] --> I[Website, email, WhatsApp mock intake]
  I --> T[Extract, triage, and choose an action]
  T --> A[Exporter approves reply or offer]
  A --> Q[Fixed-rule sample offer]
  Q --> P[Checkout or Payment Link]
  P --> W[Verified or simulated payment state]
```

### P0 user experience

1. **Basic PIM catalogue:** three Meera Textiles products, product attributes, MOQ, lead time, price tiers, and pricing settings are versioned in `fixtures/catalogue.csv` inside this GitHub repository. It is the demo catalogue source; no third-party repository is fetched at runtime.
2. **Three enquiry channels:** a public website form, dashboard email intake, and WhatsApp buyer simulator feed the same enquiry record and conversation timeline.
3. **Actionable triage:** the exporter sees product/buyer details, missing information, security signals, priority, and the suggested next action. The user must approve every outbound reply and offer.
4. **Offer:** a matched catalogue product produces a deterministic bulk and sample quote. The Anna path proves EUR 1,190.00 bulk FOB Chennai and EUR 45.00 samples.
5. **Cross-border payment:** the approved sample offer exposes a EUR buyer payment link. Until the organiser sandbox arrives, `/pay/{token}` runs the visible Stripe mock flow; it calls the same payment-state handler as the verified webhook path.
6. **Demo proof:** include the low-priority price-list enquiry, suspicious HTML-email stop, and usage ledger in the exporter dashboard.

### UnoPIM decision

[UnoPIM](https://github.com/unopim/unopim) is the reference PIM for the catalogue model. It is an MIT-licensed Laravel PIM/DAM with product attributes, catalogue import/export, APIs, localisation, assets, and product-data enrichment. It is a separate PHP application with its own deployment and datastore, so it is not embedded or deployed for the Chennai P0 slice.

ExportQuote implements the small sales-facing subset locally: products, specifications, price tiers, sample prices, lead times, and pricing settings. The eventual integration seam is a `CatalogueProvider` interface: the native repository/Drizzle implementation serves P0, while a later UnoPIM adapter may pull a reviewed product snapshot through its API or a manually approved CSV export. ExportQuote never fetches arbitrary catalogue URLs during enquiry processing, and UnoPIM credentials remain server-only.

### LLM role in P0

P0 uses a real LLM through the Vercel AI SDK for the work that needs language understanding and generation:

- Extract buyer, product, quantity, material, dimensions, printing request, country, and missing information from the complete conversation.
- Identify the buyer's language and draft a follow-up or low-priority reply in that language, with an English copy for Meera.
- Work from the approved product catalogue and structured facts supplied by code.

The LLM never sets enquiry groups, prices, payment links, order status, or whether a message sends. Code validates its Zod-structured output, checks evidence against the enquiry, applies security and required-detail rules, calculates the offer in integer minor units, inserts links, and requires exporter approval before send. Recorded LLM outputs remain test fixtures for parser and failure-path coverage; they are not the P0 demo path.

### External-service posture

| Service | Current status | P0 behavior | Upgrade ticket |
| --- | --- | --- | --- |
| Supabase | Not provisioned | Use a clearly labeled fixture/demo repository adapter only for local mock demonstration. Keep application code behind a repository interface so T03 can replace it with Drizzle/Postgres. | EQ-002 |
| Stripe organiser sandbox | Pending | Use explicit `STRIPE_MODE=mock`; never claim a real payment or credit grant. | EQ-021 through EQ-028 |
| Meta WhatsApp | Not provisioned | Use `WHATSAPP_MODE=mock` buyer simulator and approval-controlled replies. | EQ-008 |
| AI provider | Not selected | P0 needs a provider/model and key configured locally. Use real structured analysis and drafting; retain recorded outputs only for tests and failure fallback. | EQ-011, EQ-015 |

### P0 release rule

P0 is complete when the app can run the six-step experience above with fictional data, a real LLM draft/extraction step, and clear mock labels for unavailable external services. Later tickets replace the adapters with the approved live services; they do not change the approval, quote, or payment domain contracts.

This is the execution plan for the public ExportQuote repository. It converts the product tasks in `TASKS.md` into a small, reviewable GitHub backlog. It is designed for a single codebase and serial pull requests so every merge has a known, testable effect.

`TASKS.md` remains the source of truth for detailed requirements and each task's exact **Done when** criteria. This document supplies the engineering sequence, ownership boundary, GitHub workflow, and release gates.

## Hackathon frame and submission lane

ExportQuote is being built for the **Make It Count - Stripe x The Product Folks** hackathon. It enters the **Cross-Border** track, whose stated Stripe products are Checkout and Payment Links. The product also uses Stripe Billing meters and credits for ExportQuote's own usage billing. That gives the demo stronger Stripe depth, but buyer Checkout and Payment Links remain the non-negotiable customer journey.

The event material says judges assess originality, depth of Stripe usage, a working demo, and real-world applicability. The submission requires a working prototype, public repository, and one-page write-up; a two-to-three minute demo video is optional. The hackathon terms require original work during the official period, an organiser-approved Stripe test environment, and synthetic/test data only. [Event overview](https://luma.com/o6pn8l13) [Hackathon terms](https://www.theproductfolks.com/make-it-count-terms-and-conditions)

### Submission-critical outcome

The demo must reliably prove one complete story, without slides:

1. Anna's German WhatsApp enquiry is classified as Needs details because the logo artwork and print colour are missing.
2. Meera approves the German follow-up; Anna's PDF logo and `Schwarz` reply move the enquiry to Ready to quote.
3. The fixed-rule CT-001 quote shows EUR 1,190.00 bulk FOB Chennai and EUR 45.00 samples. The approved quote PDF and buyer payment link are sent.
4. A verified Stripe Checkout webhook marks the sample order paid. The low-priority enquiry also shows an approved sample-pack Payment Link.
5. The exporter billing view proves the local quote-sent and sample-paid usage ledger, the credit balance, and any available Stripe invoice state.
6. The suspicious HTML purchase-order email is visibly stopped before any attachment/link is opened.

### Timebox and fallback rules

- Confirm the city-specific submission deadline before starting implementation. Public event listings currently show different dates for Chennai, Delhi NCR, and Bengaluru; the plan must follow the team's registered location and portal deadline, not an assumed 14-day schedule.
- If an organiser sandbox is pending, develop and record the mock path through EQ-020, but reserve a dedicated integration window for EQ-021 through EQ-028 as soon as access arrives.
- Do not invent a live result for the demo. If a daily invoice has not finalized, show the local usage ledger and clearly label the Stripe invoice preview as an estimate.
- Meta WhatsApp remains mock-first. The simulator is a valid rehearsal fallback; the production-style Meta check is additive once the test number is configured.
- The final PR must package the public README, one-page write-up, test results, and demo video or screenshots. The public repository must contain no secrets, personal data, or real payment data.

## Delivery principles

1. **One ticket, one branch, one PR.** A PR implements one task only. Split a task only when its acceptance criteria can be divided without creating an undocumented partial contract.
2. **Small contracts before dependent UI.** Lock database enums, domain interfaces, status transitions, and route contracts in the earliest relevant PR. Later work consumes those contracts rather than redefining them.
3. **Safe paths first.** Human approval, idempotency, signature verification, and integer-money calculations are merge blockers. A polished screen cannot bypass them.
4. **Mock parity.** Mock WhatsApp and Stripe enter the same domain services as their real counterparts. Mock success cannot cover a missing production handler.
5. **Evidence in the PR.** Every PR records scope, test output, security impact, data/API change, rollback notes, and deferred items. The linked issue holds the user-facing intent and acceptance criteria.
6. **No secret or buyer-data leakage.** Use fictional fixtures only. Do not commit `.env`, raw webhook payloads, access tokens, personal data, or screenshots containing them.

## Technical breakdown and module seams

| Layer | Responsibility | Planned seams | Main tasks |
| --- | --- | --- | --- |
| Foundation | App toolchain, health check, deployment instructions | `src/app`, root config, docs | T01-T02 |
| Persistence | Drizzle schema, migrations, transactional repositories | `src/lib/db/**`, `drizzle/**` | T03, T05 |
| Identity and fixtures | Demo session boundary, seeded fictional data, repeatable reset | `src/lib/auth/**`, `scripts/**`, `fixtures/**` | T04-T05 |
| Intake | Website, email, attachments, WhatsApp adapters | `src/lib/intake/**`, `src/lib/channels/**`, intake routes | T06-T09 |
| Triage domain | Security checks, AI extraction, matching, groups, pipeline | `src/lib/triage/**`, `src/lib/ai/**` | T11-T17 |
| Exporter workspace | Inbox, enquiry detail, catalogue, quote approval | `src/app/dashboard/**`, `src/lib/quotes/**`, `src/lib/pricing/**` | T10, T16, T18-T20 |
| Buyer payments | Mock/Stripe Checkout, `/pay`, exporter webhook, Payment Link association | `src/lib/stripe/**`, `src/app/pay/**`, exporter webhook | T21-T25 |
| ExportQuote billing | Meter events, grants, retry, platform webhook, billing UI | `src/lib/billing/**`, platform webhook, billing page | T26-T29 |
| Quality and release | Resilience, evaluation, records, demo assets | `eval/**`, `docs/**`, test suites | T15, T30-T32 |

### Contract gates

```mermaid
flowchart LR
  P0[EQ-000: foundation] --> G1[Gate 1: schema and route contracts]
  G1 --> I[Intake: T04-T09]
  G1 --> W[Workspace: T10-T20]
  I --> G2[Gate 2: persisted triage pipeline]
  W --> G2
  G2 --> G3[Gate 3: approved quote and order snapshot]
  G3 --> S[Buyer payments: T21-T25]
  G3 --> B[Billing: T26-T29]
  S --> G4[Gate 4: verified payment and usage ledgers]
  B --> G4
  G4 --> R[Quality and demo: T30-T32]
```

- **Gate 1 - after T03:** schema, enum strings, money representation, and repository interfaces reviewed. Schema changes after this require explicit approval.
- **Gate 2 - after T14:** every intake persists before work runs; the triage result, errors, retries, and audit record are queryable.
- **Gate 3 - after T20:** only approved messages/quotes can send; quote/order snapshots make pricing immutable after approval.
- **Gate 4 - after T29:** webhook event ledgers prevent replay, mock and real paths share handlers, and usage/credit state is visible.

## Ticket and PR backlog

GitHub issue numbers are intentionally blank until the repository bootstrap is merged. Use the stable `EQ-*` ID in titles, branches, commits, and PRs; add the GitHub issue number after creation.

| Order | Ticket / task | Branch and PR title | Depends on | Deliverable and merge evidence |
| ---: | --- | --- | --- | --- |
| 0 | `EQ-000` / T01 **Bootstrap foundation** | `chore/eq-000-bootstrap` - `chore(eq-000): bootstrap ExportQuote` | None | Commit the current Next.js foundation, core steering docs, health route, environment example, MIT license, and CI-ready scripts. `typecheck`, lint, test, and build pass. |
| 1 | `EQ-001` / T02 **Deployment runbook** | `docs/eq-001-deployment-runbook` - `docs(eq-001): add deployment runbook` | EQ-000; user Vercel/Supabase access | Complete deployment variables and verification steps. User deploys `/api/health`; PR records URL only if the user elects to publish it. |
| 2 | `EQ-002` / T03 **Persistence contract** | `feat/eq-002-drizzle-schema` - `feat(eq-002): add Drizzle persistence` | EQ-000; `DATABASE_URL` | Drizzle schema, migrations, server-only pooled client with `prepare: false`, exporter round-trip test, and a contract note. **Gate 1.** |
| 3 | `EQ-003` / T04 **Demo login** | `feat/eq-003-demo-login` - `feat(eq-003): add demo session login` | EQ-002; `DEMO_PASSWORD`, `SESSION_SECRET` | Signed HTTP-only session and public-route allowlist. Tests prove dashboard protection and webhook/public access. |
| 4 | `EQ-004` / T05 **Seed data and fixtures** | `feat/eq-004-demo-fixtures` - `feat(eq-004): add repeatable demo fixtures` | EQ-002 | Idempotent seed/reset scripts, catalogue CSV, safe attachments, and 20 Zod-validated enquiry fixtures. |
| 5 | `EQ-005` / T06 **Website intake** | `feat/eq-005-website-intake` - `feat(eq-005): add website enquiry intake` | EQ-002, EQ-004 | Validated public form, PDF-only intake, honeypot, durable write, confirmation, and retryable processing stub. |
| 6 | `EQ-006` / T07 **Email intake** | `feat/eq-006-email-intake` - `feat(eq-006): add email enquiry intake` | EQ-002, EQ-004 | Dashboard paste and `.eml` intake with headers retained as untrusted data; HTML attachments remain metadata-only. |
| 7 | `EQ-007` / T08 **Attachment boundary** | `feat/eq-007-attachment-processing` - `feat(eq-007): process safe attachments` | EQ-005, EQ-006 | File/type limits, PDF text extraction, fake-PDF signals, temporary-file deletion, and tests that HTML/archive content is never parsed. |
| 8 | `EQ-008` / T09 **WhatsApp adapters** | `feat/eq-008-whatsapp-adapter` - `feat(eq-008): add WhatsApp mock and Meta adapters` | EQ-002, EQ-004; Meta credentials for live check | Unified mock/Meta interface, raw-body verification, 14-day thread join, duplicate suppression, simulator, 24-hour send guard. |
| 9 | `EQ-009` / T10 **Exporter inbox** | `feat/eq-009-inbox-detail` - `feat(eq-009): add enquiry inbox and detail view` | EQ-003-EQ-008 | Filterable masked-phone inbox and enquiry screen driven by persisted state; no pricing/AI implementation implied. |
| 10 | `EQ-010` / T11 **Deterministic security checks** | `feat/eq-010-security-checks` - `feat(eq-010): classify deterministic security signals` | EQ-004, EQ-007 | Pure `checkSecurity` function and fixture coverage for S1-S4. No AI result can override a detected signal. |
| 11 | `EQ-011` / T12 **Structured AI analysis** | `feat/eq-011-ai-analysis` - `feat(eq-011): add validated enquiry analysis` | EQ-007, EQ-010; AI credentials for live check | Provider abstraction, Zod output, evidence normalization/check, logo-file rule, recorded-output tests, retry/timeout boundary. |
| 12 | `EQ-012` / T13 **Matching and group rules** | `feat/eq-012-triage-rules` - `feat(eq-012): add matching and triage rules` | EQ-004, EQ-011 | Catalogue match validation, MOQ/details rules, deterministic group/reason/next-step functions, recorded result tests. |
| 13 | `EQ-013` / T14 **Processing pipeline** | `feat/eq-013-processing-pipeline` - `feat(eq-013): add durable enquiry processing` | EQ-005-EQ-012 | `processEnquiry`, persisted state/audit/errors, intake hooks, re-run/retry, and 20-second demo-path evidence. **Gate 2.** |
| 14 | `EQ-014` / T15 **Fixture evaluation** | `test/eq-014-fixture-evaluation` - `test(eq-014): add fixture evaluation report` | EQ-004, EQ-013 | `pnpm eval`, real `eval/results.md`, per-fixture group/missing/SKU comparison, no invented-value metric. |
| 15 | `EQ-015` / T16 **Approved follow-ups** | `feat/eq-015-approved-followups` - `feat(eq-015): add approved buyer follow-ups` | EQ-009, EQ-013 | Language draft and English copy; only missing fields requested; edit/approve/send or copy/mark-sent; unapproved-send test. |
| 16 | `EQ-016` / T17 **Buyer reply reprocessing** | `feat/eq-016-buyer-replies` - `feat(eq-016): reprocess buyer replies` | EQ-008, EQ-013, EQ-015 | Full-conversation reprocessing and Anna transition to Ready to quote. |
| 17 | `EQ-017` / T18 **Catalogue management** | `feat/eq-017-catalogue-settings` - `feat(eq-017): add catalogue and pricing settings` | EQ-002, EQ-004 | Validated CSV upsert, integer-minor-unit parsing, product/tiers view, pricing-settings form, bad-row reasons. |
| 18 | `EQ-018` / T19 **Pricing engine** | `feat/eq-018-pricing-engine` - `feat(eq-018): add deterministic pricing engine` | EQ-017 | Pure integer-minor-unit pricing functions and every reference calculation from the spec. |
| 19 | `EQ-019` / T20 **Quote and approved send** | `feat/eq-019-quote-workflow` - `feat(eq-019): add approved quote workflow` | EQ-015-EQ-018 | Quote snapshots/versioning, PDF on request, custom sample order/pay token, one approval-controlled send, one quote usage stub. **Gate 3.** |
| 20 | `EQ-020` / T21 **Mock payments** | `feat/eq-020-stripe-mock` - `feat(eq-020): add Stripe clients and mock payment flow` | EQ-019 | Exporter/platform clients behind explicit mode, local `/pay/{token}` success/failure, shared payment handler, mock usage event. |
| 21 | `EQ-021` / T22 **Stripe sandbox smoke test** | `test/eq-021-stripe-smoke` - `test(eq-021): verify approved Stripe sandbox` | EQ-020; organizer sandbox | Idempotent smoke script validates 3DS Checkout, signed webhook, meter event, and grant. Record any India-specific error. |
| 22 | `EQ-022` / T23 **Real Checkout and sample Payment Link** | `feat/eq-022-exporter-checkout` - `feat(eq-022): add exporter Checkout and sample link` | EQ-021 | Rerunnable exporter setup, address/description/metadata requirements, Payment Link, and `/pay` session reuse/expiry handling. |
| 23 | `EQ-023` / T24 **Exporter payment webhook** | `feat/eq-023-exporter-webhook` - `feat(eq-023): verify exporter payment webhooks` | EQ-022 | Raw-signature event ledger, paid/failed/expired handlers, Payment Link association, replay safety, no success-page authority. |
| 24 | `EQ-024` / T25 **Low-priority Payment Link reply** | `feat/eq-024-sample-pack-reply` - `feat(eq-024): add approved sample-pack reply` | EQ-015, EQ-022, EQ-023 | Localized approved reply with a code-appended `client_reference_id`; test payment maps once to L1. |
| 25 | `EQ-025` / T26 **Billing foundation** | `feat/eq-025-platform-billing-setup` - `feat(eq-025): configure platform billing` | EQ-021; platform sandbox | Rerunnable INR meters/prices/subscription/credit-pack setup. Start at least a day before demo. |
| 26 | `EQ-026` / T27 **Usage ledger** | `feat/eq-026-usage-events` - `feat(eq-026): add idempotent usage ledger` | EQ-019, EQ-023, EQ-025 | Persist-before-send ledger, stable meter identifiers, retry, one quote and one paid sample counted once. |
| 27 | `EQ-027` / T28 **Credit packs** | `feat/eq-027-credit-packs` - `feat(eq-027): add credit-pack purchase flow` | EQ-025, EQ-023 | Platform Checkout and verified, idempotent credit grant on webhook. |
| 28 | `EQ-028` / T29 **Billing workspace** | `feat/eq-028-billing-workspace` - `feat(eq-028): add billing workspace` | EQ-025-EQ-027 | Local usage, Stripe balances, clearly labeled estimate/preview, finalized invoice link, retry, mock banner. **Gate 4.** |
| 29 | `EQ-029` / T30 **Reliability pass** | `fix/eq-029-reliability` - `fix(eq-029): harden user-facing failures` | EQ-008, EQ-013, EQ-023, EQ-028 | Safe integration errors, retry views, no PII/stack traces in UI/logs, technical regression matrix green. |
| 30 | `EQ-030` / T31 **Test record** | `test/eq-030-test-record` - `test(eq-030): publish technical test record` | EQ-014, EQ-029 | Run full technical matrix and fixture evaluation; publish actual outcomes in `docs/test-results.md`. |
| 31 | `EQ-031` / T32 **Demo release** | `docs/eq-031-demo-release` - `docs(eq-031): prepare demo release` | EQ-030; user accounts and demo rehearsal | Verify reset, final README, write-up, screenshots/video, and two consecutive rehearsals from reset. |

## GitHub workflow

### Issue lifecycle

1. Create a GitHub issue from `.github/ISSUE_TEMPLATE/engineering-task.md` using the corresponding `EQ-*` ticket row.
2. Copy the task acceptance criteria from `TASKS.md` into the issue. Add the ticket's dependencies, owner, risk, and external-account blocker.
3. Apply labels: `type:feature`, `area:<domain>`, `status:ready`, plus `blocked:external` if a user-owned account or sandbox is missing.
4. Move it to `in-progress` only after all dependencies are merged and the definition of ready is satisfied.
5. Link the PR with `Closes #<issue-number>`. Close the ticket only after merge and post-merge verification.

### Branch and commit lifecycle

```text
issue ready
  -> branch from latest main
  -> focused implementation and tests
  -> local typecheck, lint, test
  -> pull request with evidence
  -> Arnold development review + human review
  -> merge after acceptance criteria pass
  -> next documented ticket
```

- Rebase or merge `main` immediately before opening a PR; do not carry unrelated work into the branch.
- Make conventional commits: `feat(eq-012): add group rules`, `test(eq-018): cover FOB pricing`, `docs(eq-001): document Vercel deploy`.
- A schema migration, external webhook contract, or status-transition change requires a dedicated PR section describing compatibility, data impact, and rollback.
- Do not use a success redirect as payment authority. Only a verified webhook changes a paid state.

## Definition of ready

A ticket may move to `in-progress` only when all of these are true:

- Its prerequisite PRs are merged and its contract gate is satisfied.
- The linked issue contains the T-task acceptance criteria, file ownership, and known out-of-scope work.
- Required user-owned credentials/accounts are available, or the ticket is explicitly mock-only.
- The local environment is reproducible from `README.md`, `.env.example`, and the prior migration/seed state.
- The developer can name the exact domain state transition, external side effect, and idempotency key involved, if any.

## Definition of done for every PR

- Every corresponding T-task **Done when** item passes.
- `pnpm typecheck`, `pnpm lint`, and `pnpm test` pass; include command output or CI links in the PR.
- New behavior has focused tests. Security-sensitive changes cover both the accepted path and a rejection/replay/approval failure path.
- Documentation, environment example, migrations, fixtures, and architecture notes are updated when the change requires them.
- The PR template explicitly says whether schemas, routes, webhook payloads, money calculation, or Stripe configuration changed.
- No secrets, real buyer data, raw webhooks, hidden prompt content, or full phone numbers appear in the diff or review evidence.
- Arnold findings, if run, are triaged by a human. They are advisory; acceptance criteria and human review decide merge readiness.

## External dependencies and release risks

| Dependency | Tickets affected | Owner | Plan |
| --- | --- | --- | --- |
| Vercel and Supabase accounts | EQ-001, EQ-002 | User | Create accounts and provide only environment values, never secrets in chat or commits. |
| Meta test number, app, token, webhook subscription | EQ-008 | User | Build mock adapter first; execute live smoke test when credentials are set. |
| Organizer-approved Stripe sandbox | EQ-021-EQ-028 | User/organizer | Keep mock mode functional; run EQ-021 immediately when credentials arrive. |
| Daily billing invoice | EQ-025, EQ-028, EQ-031 | Team | Provision and rehearse at least one day before the demo. |
| Arnold review environment | Optional after EQ-000 | User/team | Use only for development PR reviews; never make it an app or demo dependency. |

## First execution sequence

1. Review this plan locally.
2. Initialize Git in the local `exportquote` folder, set the GitHub remote, and push `EQ-000` as the repository bootstrap PR.
3. Create the GitHub labels and the `EQ-001` and `EQ-002` issues only after `EQ-000` is merged.
4. Confirm the registered city, submission cutoff, and Stripe-sandbox availability. Turn the submission-critical outcome above into a dated release checklist.
5. Work strictly in the table order, opening the next issue/branch only when its predecessor is merged or is documented as independently ready.

The next implementation action after plan approval is **EQ-000**, which pushes the existing reviewed foundation and the delivery documentation only. It does not begin database, authentication, or intake work.
