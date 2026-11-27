# Plan review and GitHub scan

Reviewed 27 November 2026 against the supplied hackathon plan and current public documentation.

## Review summary

The breakdown has a strong demo spine and a useful scope boundary. The required price examples reconcile with its fixed rules: 500 × €1.95 + 500 × €0.25 + €40 setup + €50 FOB minimum = €1,190.00; 5 × €3 + €5 sample setup + €25 EU courier = €45.00.

The division between buyer payments and platform billing is necessary: buyer Checkout uses EUR on the exporter sandbox; ExportQuote's meter prices, subscription, and credit grants use INR on the platform sandbox. The plans for fake-data fixtures, approval gates, deterministic pricing, and signature/idempotency checks should remain hard acceptance criteria.

## Hackathon delivery context

ExportQuote is a Cross-Border entry for Make It Count. The published track pairs Cross-Border with Stripe Checkout and Payment Links; use those buyer-payment flows as the demo's first-class evidence. Stripe Billing meters and credits remain useful because the product's exporter-usage story demonstrates additional Stripe depth, but must not delay the buyer payment flow. The event scoring calls out originality, depth of Stripe usage, a working demo, and real-world applicability. [Make It Count overview](https://luma.com/o6pn8l13)

The final repository must be public and accompanied by a one-page write-up; the short demo video is optional in the event listing. The terms require original work during the official hackathon period, organiser-approved Stripe test environments, and synthetic/test data only. No production credentials, personal data, real payments, or confidential material may appear in the source, submission, or demo. [Make It Count terms](https://www.theproductfolks.com/make-it-count-terms-and-conditions)

Public city listings disagree on final-submission dates. Treat the registered event portal as the source of truth, record that cutoff in the release checklist, and schedule the daily Billing invoice rehearsal before it. The delivery plan therefore makes a single complete sample-payment journey, not the long feature list, the release gate.

## Risks and clarifications carried into the spec

1. **`after()` is not a durable queue.** Persist the verified webhook/message and pending work before returning 2xx. Use `after()` only to kick off work; expose retries for rows still pending or failed. This keeps the fast acknowledgement goal without making background execution the only record of work.
2. **Stripe's India export eligibility is not automatic.** Current Stripe docs say India is invite-only; an eligible registered Indian business must opt in to exports, and physical-goods exports require IEC for Visa/Mastercard. International goods payments need buyer name, billing address, item description, and shipping address. Keep this demo sandbox-only and collect required fields in Checkout. [Stripe India export requirements](https://docs.stripe.com/india-accept-international-payments)
3. **Billing credits apply at finalization, not preview time.** Grants must match the invoice currency and apply to metered subscription items. Invoice previews can change before finalization. Display local usage immediately and label Stripe aggregates/previews as delayed estimates. [Stripe Billing credits](https://docs.stripe.com/billing/subscriptions/usage-based/billing-credits)
4. **Stripe currently recommends evaluating Metronome for new usage-based integrations.** The brief explicitly requires Billing Meters and credit grants, so this hackathon should follow that requirement and record the trade-off. Meter event aggregates can take time to appear. [Stripe usage recording](https://docs.stripe.com/billing/subscriptions/usage-based/recording-usage)
5. **Daily cycle timing needs rehearsal.** Stripe supports `day` recurring intervals, but an invoice exists only after a billing cycle runs. Create the demo subscription early, send meter events before its cutoff, and verify finalized invoice timing in the approved sandbox. Do not promise the final invoice based only on an upcoming invoice preview. [Stripe subscription API](https://docs.stripe.com/api/subscriptions/update)
6. **Logo retention is unresolved.** The plan says delete temporary attachments after extraction, but a buyer's artwork may be needed to produce samples. Keep the MVP temporary; decide retention, access, and deletion policy before real fulfillment.
7. **Current-day reference:** the brief's July 2026 India–UK trade-agreement statement is not needed for the app's core workflow. Keep it in the pitch narrative only after checking an authoritative source and current effective status. The demo should not imply customs/tax advice.

## GitHub projects checked

No repository found in this scan that is a complete match for ExportQuote's export-enquiry, fixed pricing, buyer Checkout, and exporter usage-credit flow.

| Repository | Reusable value | Why not adopt wholesale |
|---|---|---|
| [Imesh-Madushan-Dev/deskops-ai](https://github.com/Imesh-Madushan-Dev/deskops-ai) | Closest product analogy: Next.js, Supabase, Vercel AI SDK, WhatsApp inbox, catalogue, quotes, human approval. Useful for decomposition and owner-approval UX. | Its own README says payment reconciliation is still a next-phase item and calls out automated tests/agent evaluation as hardening work; not a finished Stripe flow. Avoid copying without checking license and code quality. |
| [stripe-samples/accept-a-payment](https://github.com/stripe-samples/accept-a-payment) | Official Stripe Checkout baseline: session creation, return flow, server variants, and local webhook forwarding. Use as an API/flow reference. | Generic payment sample; does not implement ExportQuote's approval, order model, or India exporter data requirements. |
| [stripe-samples/subscription-use-cases](https://github.com/stripe-samples/subscription-use-cases) | Official subscription/usage-based examples and Stripe CLI setup patterns. | Does not cover this product's credit-pack grant lifecycle end to end; verify current Billing Meters/credit-grant docs before implementation. |
| [fbsamples/whatsapp-api-examples](https://github.com/fbsamples/whatsapp-api-examples) | Meta-owned basic webhook, media-message, and signature-validation examples. Good reference for payload shape and raw-body verification. | Examples are prototypes and repository license is Meta Platform Policy, so do not copy code into the MIT project without license review. Implement the documented behavior locally. |
| [henlenw/quotation-management-system](https://github.com/henlenw/quotation-management-system) | Small-business quote UX ideas and money rounding/document concepts. | It is a localStorage-only browser quote tool with no server, integrations, or approval workflow; not a foundation for this app. |
| [unopim/unopim](https://github.com/unopim/unopim) | MIT-licensed open-source PIM/DAM reference with catalogue attributes, import/export, APIs, localisation, and asset management. Its product model informs ExportQuote's basic PIM fields and a future `CatalogueProvider` adapter. | It is a Laravel/PHP application with its own deployment, database, queues, and broader PIM scope. Do not embed it in the Next.js hackathon app or add a second backend. Keep the P0 catalogue native and use an approved API/CSV adapter only later. |

## Development-only code review: PhonePe Arnold

[PhonePe Arnold](https://phonepe.github.io/arnold/) is development-only tooling for reviewing ExportQuote pull requests. It is not part of the ExportQuote application, its deployment, its demo, or its runtime. Arnold is a self-hosted review workspace, not an npm dependency or a local static scanner: its Docker Compose quick start starts a UI, backend, runner, and Aerospike; the review runner checks out a pull request and asks an agent harness to post findings. It supports an OpenAI-compatible model endpoint and GitHub App based review comments. [Arnold quick start](https://phonepe.github.io/arnold/getting-started/quick-start/) [Arnold architecture](https://phonepe.github.io/arnold/getting-started/architecture/)

It should stay outside the T01–T32 critical path. The current workspace has no Git remote or pull request for Arnold to inspect, and a usable setup needs Docker or Podman, a GitHub App installed on the target repository, an LLM endpoint, and runner credentials. GitHub access needs pull-request read/write and contents read permissions; runners then clone the pull request and post comments with short-lived installation tokens. [Arnold GitHub App setup](https://phonepe.github.io/arnold/setup/github-app/) [Arnold runner setup](https://phonepe.github.io/arnold/setup/runners/)

Use its first run as a controlled pilot:

1. Create a throwaway test pull request with known defects, install the GitHub App only on the ExportQuote repository, and run Arnold in dry-run or sandbox mode first.
2. Configure three narrow review personas: approval/state-transition integrity; Checkout, webhook, and idempotency integrity; and untrusted-input, attachments, integer money, and deterministic pricing boundaries.
3. Compare findings with the task contract and local tests. Record whether each finding was accepted or rejected and why. Human review decides changes and merge readiness.

Arnold's own testing guide recommends a throwaway repository with known issues before an end-to-end review, followed by a fixed golden set for comparing models and personas. That fits the task plan's fixture-based approach. [Arnold testing reviews](https://phonepe.github.io/arnold/operations/testing-reviews/)

## Implementation plan

One shared repo, one owner per domain, and serial gates for shared contracts. Parallel work begins only after T01/T03 contracts are stable.

### Wave 0 — foundation and contract lock

- **Lead agent:** T01 project setup and T02 deployment checklist; own package/config/README/health endpoint.
- **Data agent:** T03 Drizzle schema, migrations, pooled DB client; own `src/lib/db/**` and `drizzle/**`. Get schema/API review before downstream work starts.
- **Gate:** lock the schema, enum/status strings, money representation, route names, and `lib` interfaces. No other agent edits them.

### Wave 1 — independent groundwork after T03

- **Platform agent:** T04 login/session boundary and T05 fictional fixtures/seed/reset. Own `src/lib/auth/**`, `src/app/login/**`, `scripts/seed/**`, and `fixtures/**`.
- **Intake agent:** T06–T09 website/email/attachment/WhatsApp intake using only the locked schema. Own `src/app/api/webhooks/whatsapp/**`, `src/lib/channels/**`, and `src/lib/intake/**`.
- **Quote agent:** build pure pricing/catalogue module tests from the signed-off rules, without changing schema. Own `src/lib/pricing/**` and `src/lib/catalogue/**`.

### Wave 2 — workflow integration

- **Inbox/AI agent:** T10–T17 inbox, security checks, structured analysis, matching/grouping, processing pipeline, and follow-up approval. Own `src/lib/ai/**`, `src/lib/triage/**`, and `src/app/dashboard/inbox/**`; call the DB interfaces instead of changing schema.
- **Quote agent:** T18–T20 catalogue UI, quote workflow, PDF, and send approval. Own `src/app/dashboard/catalogue/**`, `src/app/dashboard/enquiries/**`, `src/lib/quotes/**`, and `src/lib/pdf/**`.
- **Gate:** review workflow status transitions and approval records before payments start.

### Wave 3 — payments and billing

- **Stripe agent:** T21–T24 mock/live Checkout, `/pay/{token}`, exporter webhook, replay safety. Own `src/lib/stripe/**`, `src/app/pay/**`, and `src/app/api/webhooks/stripe/exporter/**`.
- **Billing agent:** T26–T29 setup scripts, usage retry path, platform webhook, credit packs, billing UI. Own `src/app/api/webhooks/stripe/platform/**`, `src/lib/billing/**`, `src/app/dashboard/billing/**`, and billing scripts.
- **Dependency:** T25 Payment Link reply uses quote/inbox approval interfaces and checkout association. Integrate only after both workflows expose stable interfaces.
- **Gate:** buyer exporter sandbox and platform sandbox are configured; test webhook secrets are distinct or explicitly shared; all paths have mock mode.

### Wave 4 — evaluation, reliability, demo

- **QA/evaluation agent:** T15, T30–T31 fixture eval, security/replay tests, technical test record. Own `eval/**`, test fixtures, and `docs/test-results.md`; do not edit feature logic without a failing test and owner handoff.
- **Demo lead:** T32 rehearsal, README, one-page write-up, screenshots/video, verifies reset and full journey twice.

### Coordination rules for sub-agents

- Assign one task ID at a time. Every task has one owner and an explicit file list.
- Do not have agents concurrently edit `package.json`, lockfiles, `AGENTS.md`, `TASKS.md`, DB schema/migrations, shared route contracts, or the same page.
- The lead integrates each wave, runs `pnpm typecheck`, `pnpm lint`, and `pnpm test`, then assigns the next task.
- Agents must not independently start later tasks, edit outside their task, or use live/personal Stripe credentials.
- If shared contracts need to change, stop and return the proposed change for approval before implementation.

## Source notes

Public repo checks and Stripe docs are point-in-time snapshots; recheck API docs before integration code. See each linked source above and the official references in `docs/ARCHITECTURE.md`.
