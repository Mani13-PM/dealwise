# Dealwise AI Assistant: tickets

This is the authoritative build order for the Dealwise AI Assistant pivot of
ExportQuote. It supersedes the earlier ExportQuote `EQ-*` plan and the tasks in `TASKS.md`,
which described the earlier B2B export-quote product.
The full product requirements (PRD) live in the project's shared PRD document;
requirement IDs below (PIM-01, AC-07, …) refer to it. The short spec is
[PRODUCT-SPEC.md](PRODUCT-SPEC.md); the day plan is
[IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md).

Updated 5 Dec 2026: Indian seller (Saffron Thread, Jaipur), free delivery,
buyer sign-in on the website (new DW-20), seller-configurable discounts,
and a new build order. Ticket numbers are kept; the order column decides
what is built next.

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

Order is the build order. Branches still stack: each ticket starts from the
previous ticket in this order.

| Order | Ticket | Branch | Scope | Covers | Status | Integration tests |
| --- | --- | --- | --- | --- | --- | --- |
| — | DW-00 | `docs/dw-00-ticket-plan` | Ticket plan | — | Done | — |
| 1 | DW-01 | `feat/dw-01-merchant-catalogue` | Merchant workspace and fashion catalogue: variants, SKU, stock, availability, lead time, versions, CSV, editor, 15-product fixture | PIM-01…06, 10, 11 | Done (23 tests) | Seed creates 15 products; stock edits do not bump versions; stale edit blocked; CSV round trip |
| 2 | DW-02 | `feat/dw-02-product-images` | Product images stored in Postgres, upload, safe image route | PIM-07 | Done (7) | PNG, JPEG, WebP up to 2 MB accepted, others rejected by content; safe headers |
| 3 | DW-03 | `feat/dw-03-product-search` | Product search and detail API | PIM-08, 09 | Done (23) | Filters; out of stock excluded; unknown product not found |
| 4 | DW-04 | `feat/dw-04-crm-lite` | CRM-lite: customers, past orders, preferences, notes, verified-identity matching | CRM-01…08, DSH-05 | Done (26) | Match by verified email or phone; one customer per new WhatsApp number |
| 5 | DW-05 | `feat/dw-05-sales-rules` | Sales rules engine and settings page; limits set by the seller | RUL-01…03 | Done (47) | Every rule in RULES.md; settings validation |
| 6 | DW-06 | `feat/dw-06-conversations` | Conversations, messages and leads; demo seed renamed to Saffron Thread, Jaipur (country IN; serves US, GB, CA, AU) | AGT-06, 09, CRM-06 | In progress | Ordered messages; duplicate skipped; lead details merge; qualified stage |
| 7 | DW-07 | `feat/dw-07-agent-core` | Assistant: prompt, tool loop, tools, guardrails, scripted mode, per-browser and per-number caps | AGT-01…05, 10 | Not started | Scripted conversations assert tool calls and database state; not found; injection; handoff; typed identity ignored |
| 8 | DW-08 | `feat/dw-08-storefront-chat` | Shop website (home, category, product, bag) and chat widget, from the mocks | CH-01 | Not started | Browser: product list, product page, chat with product cards |
| 9 | DW-20 | `feat/dw-20-buyer-accounts` | Buyer sign up and sign in on the website; buyer session; signed-in buyer linked to their customer record; seeded demo buyers | CRM-03 | Not started | Sign up, sign in, wrong password, rate limit, cookie flags; sign-up with an existing customer's email does not reveal history; chat uses session identity only |
| 10 | DW-09 | `feat/dw-09-cart-checkout` | Cart and Stripe Checkout: free delivery, address limited to countries served, `/pay/<code>` makes a fresh session | ORD-01, 03, 04, 07, STR-01 | Not started | Backend-priced cart; stock checked; session from saved lines only (Stripe mocked); expired session replaced |
| 11 | DW-11 | `feat/dw-11-stripe-webhook` | Stripe webhook and order states; stock re-check; chat confirmation | STR-03, ORD-08 | Not started | Signature checked; duplicate skipped; paid, failed, expired; oversold order flagged |
| 12 | — | — | Deploy: merge to master, push (owner's OK), Vercel with Neon | — | Not started | Paid test order on the public URL |
| 13 | DW-12 | `feat/dw-12-usage-billing` | Dealwise subscription, $0.50 meter per paid order, starter credit grant, usage view | STR-04…06 | Not started | One meter event per paid order; skipped when billing is not set up |
| 14 | DW-10 | `feat/dw-10-quotes-approval` | Quotes, seller approval, one-payment Payment Links | ORD-02, 05, 06, STR-02 | Not started | Edit, approve, reject; rejected quote never sent; link only after approval; link limited to one payment |
| 15 | DW-14 | `feat/dw-14-dashboard` | Thin inbox (list, take over, hand back), quote approval on a phone; overview later | DSH-02, 03, 06 | Not started | Take over pauses the assistant on every channel |
| 16 | DW-13 | `feat/dw-13-whatsapp` | WhatsApp channel on the Meta test number | CH-02 | Not started | Signature checked; duplicate skipped; one run per chat; reply sent; customer matched by sender |
| 17 | DW-16 | `test/dw-16-acceptance` | Acceptance run, README, write-up, deploy config | AC-01…15 | README drafted | AC-01…AC-15 and a browser run of the three journeys |

## Deferred

| Ticket | Scope | Why deferred |
| --- | --- | --- |
| DW-15 | Onboarding and encrypted keys | Keys live in Vercel's settings; Stripe Connect is the production path |
| DW-17 | Assistant setup page (tone, instructions, test chat) | Designed in the mocks; next after the hackathon |
| DW-18 | Catalogue to about 50 products with search descriptions | 15 products are enough for the demo |
| DW-19 | Smart search with descriptions and Claude re-rank | Not needed at this catalogue size |
