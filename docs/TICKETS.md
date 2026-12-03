# Dealwise AI Assistant: tickets

This is the authoritative build order for the Dealwise AI Assistant pivot of
ExportQuote. It supersedes the `EQ-*` order in `docs/IMPLEMENTATION-PLAN.md` and
the tasks in `TASKS.md`, which described the earlier B2B export-quote product.
The full product requirements (PRD) live in the project's shared PRD document;
requirement IDs below (PIM-01, AC-07, …) refer to it.

## Working rules

- One ticket, one branch, one PR. Branches stack in order: each ticket starts
  from the previous ticket's branch, so PRs merge in sequence.
- Branch `feat/dw-NN-<slug>` (or `docs/`, `test/`); conventional commits scoped
  to the ticket, e.g. `feat(dw-04): add CRM-lite customers`.
- A ticket that changes the schema ships its own Drizzle migration named
  `NNNN_dwNN_<change>`; it never edits an earlier ticket's migration.
- Each ticket adds integration tests named after the ticket (`describe("DW-04 …")`),
  records them in [TEST-PLAN.md](TEST-PLAN.md)
  and leaves `pnpm typecheck`, `pnpm lint` and `pnpm test` green on its own.
- Fictional data only. No secrets, real buyer data or raw webhook bodies in code,
  tests, commits or PRs. Nothing is pushed until the owner asks.

## Tickets

| Ticket | Branch | Scope | Covers | Depends on | Integration tests |
| --- | --- | --- | --- | --- | --- |
| DW-00 | `docs/dw-00-ticket-plan` | This ticket plan | — | — | — |
| DW-01 | `feat/dw-01-merchant-catalogue` | Merchant workspace and fashion catalogue: merchant replaces exporter, old B2B pricing removed, products with variants, SKU, stock, availability, lead time, versions, CSV, editor, 15-product fictional fixture | PIM-01…06, PIM-10, PIM-11 | DW-00 | Seed creates 15 products; stock edits do not bump versions; variants add and remove; stale edit blocked; CSV round trip; bad rows reported with line numbers |
| DW-02 | `feat/dw-02-product-images` | Product images: storage, generated illustrations, upload in the editor, safe image route | PIM-07 | DW-01 | PNG, JPEG, WebP up to 2 MB accepted, others rejected by content; safe headers; 2 seeded images per product |
| DW-03 | `feat/dw-03-product-search` | Product search and detail API | PIM-08, PIM-09 | DW-02 | Keyword, category, colour, size in stock, max price, occasion filters; out of stock excluded; unknown product is not found |
| DW-04 | `feat/dw-04-crm-lite` | CRM-lite: customers, past orders, preferences, notes, verified-identity matching, customers screens, 5 fictional customers | CRM-01…08, DSH-05 | DW-03 | Match by email or phone; history and lifetime value; one customer per new WhatsApp number; notes saved |
| DW-05 | `feat/dw-05-sales-rules` | Sales rules engine and rules settings page | RUL-01…03 | DW-04 | Every rule in PRD section 6; settings validation; policy per merchant |
| DW-06 | `feat/dw-06-conversations` | Conversations, messages and leads | AGT-06, AGT-09, CRM-06 | DW-05 | Ordered messages; duplicate channel message skipped; lead details merge; qualified stage |
| DW-07 | `feat/dw-07-agent-core` | AI agent: tool loop, tools, guardrails, scripted mode | AGT-01…05, AGT-10 | DW-06 | Scripted conversations assert tool calls and database state; not-found; injection; handoff |
| DW-08 | `feat/dw-08-storefront-chat` | Storefront and chat widget | CH-01 | DW-07 | Product list, product page, chat with product cards |
| DW-09 | `feat/dw-09-cart-checkout` | Cart and Stripe Checkout | ORD-01, 03, 04, 07, STR-01 | DW-08 | Backend-priced cart; stock check; Checkout Session from saved lines only (Stripe mocked) |
| DW-10 | `feat/dw-10-quotes-approval` | Quotes, seller approval, Payment Links | ORD-02, 05, 06, STR-02 | DW-09 | Edit, approve, reject; rejected quote never sent; link only after approval |
| DW-11 | `feat/dw-11-stripe-webhook` | Stripe webhook and order states | STR-03, ORD-08 | DW-10 | Signature checked; duplicate skipped; paid, failed, expired; chat confirmation |
| DW-12 | `feat/dw-12-usage-billing` | Subscription and $0.50 meter per paid order, upcoming invoice | STR-04…06 | DW-11 | One meter event per paid order; skipped when billing is not set up |
| DW-13 | `feat/dw-13-whatsapp` | WhatsApp channel | CH-02 | DW-12 | Signature checked; duplicate skipped; reply sent; customer matched by sender |
| DW-14 | `feat/dw-14-dashboard` | Overview, inbox with take over, orders and quotes screens | DSH-02, 03, 06 | DW-13 | Take over pauses the assistant; overview counts match data |
| DW-15 | `feat/dw-15-onboarding-keys` | Onboarding and encrypted keys | DSH-01 | DW-14 | Keys encrypted and masked; profile and countries saved |
| DW-16 | `test/dw-16-acceptance` | Acceptance suite, README, deploy config | AC-01…15 | DW-15 | AC-01…AC-15 and a browser run of scenarios A, B and C |
