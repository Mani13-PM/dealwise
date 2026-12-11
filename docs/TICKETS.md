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

Pseudocode for every ticket, the database design and the gaps found are in
[pseudocode/](pseudocode/README.md): one small file per ticket.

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
| 6 | DW-06 | `feat/dw-06-conversations` | Conversations, messages and leads; demo seed renamed to Saffron Thread, Jaipur (country IN; serves US, GB, CA, AU) | AGT-06, 09, CRM-06 | Done (20) | Ordered messages; duplicate skipped; lead details merge; qualified stage |
| 7 | DW-07 | `feat/dw-07-agent-core` | Assistant: prompt, tool loop, tools, guardrails, scripted mode, per-browser and per-number caps | AGT-01…05, 10 | Done (20) | Scripted conversations assert tool calls and database state; not found; injection; handoff; typed identity ignored |
| 8 | DW-08 | `feat/dw-08-storefront-chat` | Shop website (home, category, product, bag) and chat widget, from the mocks | CH-01 | Done (11 + 2 browser) | Browser: product list, product page, chat with product cards |
| 9 | DW-20 | `feat/dw-20-buyer-accounts` | Buyer sign up and sign in on the website; buyer session; signed-in buyer linked to their customer record; seeded demo buyers | CRM-03 | Done (13 + 2 browser) | Sign up, sign in, wrong password, rate limit, cookie flags; sign-up with an existing customer's email does not reveal history; chat uses session identity only |
| 10 | DW-09 | `feat/dw-09-cart-checkout` | Cart and Stripe Checkout: free delivery, address limited to countries served, `/pay/<code>` makes a fresh session; `pnpm stripe:setup` script (idempotent) | ORD-01, 03, 04, 07, STR-01 | Done (9 + scripted + browser) | Backend-priced cart; stock checked; Stripe mocked; prior session expiry mutation detected; full checks pass |
| 11 | DW-11 | `feat/dw-11-stripe-webhook` | Stripe webhook and order states; stock re-check; chat confirmation | STR-03, ORD-08 | Done; PR #3 merged to `feat/dw-20-buyer-accounts`; not deployed | Raw signature verified; duplicate and retry safe; paid/failed/expired handled; stock rechecked; full refunds recorded; presentment currency stored |
| 12 | — | — | Deploy: Vercel Production Branch `main`, renamed from `feat/dw-20-buyer-accounts` on 11 Dec 2026 (owner approval required), Neon, webhook, paid test order | — | In progress: deployed at https://dealwise-fi9j.vercel.app on 10 Dec 2026; Neon `dealwise-db` connected, migrated (0000–0015) and seeded; `check:data` passes. Stripe webhook and the paid test order still to do | Paid test order on the public URL |
| 13 | DW-12 | `feat/dw-12-usage-billing` | Seller signs up through Checkout (subscription mode, metered price); `stripe:setup` creates the product, price and meter; test clock to show a real invoice; $0.50 meter event when each buyer payment succeeds; billing webhooks (subscription and invoice events); usage view; no credit grant | STR-04…06 | Done; PR #11 merged into the integration branch (49 tests + 1 browser, migration `0012`); sandbox run (test 8) waits for the owner | One meter event per paid order (identifier = order id); refund sends -1 or cancels within 24 hours; skipped when billing is not set up |
| 14 | DW-10 | `feat/dw-10-quotes-approval` | Quotes, seller approval, one-payment Payment Links | ORD-02, 05, 06, STR-02 | Done; PR #13 merged into the integration branch (43 tests + 1 browser, migration `0013`); fills DW-14's quote hook; not deployed | Edit, approve, reject; rejected quote never sent; link only after approval; link limited to one payment |
| 15 | DW-13 | `feat/dw-13-whatsapp` | WhatsApp channel on the Meta test number | CH-02 | Done; PR #9 merged into the integration branch (29 tests + 2 browser, no migration); seller replies now send on WhatsApp; payment confirmations on WhatsApp and templates deferred | Signature checked; duplicate skipped; one run per chat; reply sent; customer matched by sender |
| 16 | DW-17 | `feat/dw-17-assistant-setup` | Assistant setup page: tone, first message, shop notes, seller instructions (length-capped, kept apart from the locked rules), test chat | — | Done; PR #15 merged into the integration branch (33 tests + 1 browser, migration `0014`); fills DW-14's test-chat filter | Seller instructions can't change locked rules or prices; length cap enforced |
| 17 | DW-14 | `feat/dw-14-dashboard` | Seller dashboard: inbox with take over and hand back, overview, orders, quote approval on a phone, English translation of buyer messages | DSH-02, 03, 06 | Done; PR #7 merged into the integration branch (35 tests + 1 browser, migration `0011`); usage, WhatsApp delivery and quote approval are filled by DW-12, DW-13 and DW-10; the test-chat filter is filled by DW-17 | Take over pauses the assistant on every channel |
| 18 | DW-15 | `feat/dw-15-onboarding-keys` | Settings: seller's Stripe and WhatsApp keys stored encrypted, shown masked | DSH-01 | Done; PR #17 merged into the integration branch (25 tests + 1 browser, migration `0015`) | Keys encrypted at rest, masked on screen, never logged |
| 19 | DW-18 | `feat/dw-18-catalogue-50` | Catalogue to about 50 fictional products (written by Claude, generated images), each with a seller-editable search description | PIM-11 | Done; PR #5 merged into the integration branch (29 tests, migration `0009`) | Seed and CSV import load them; no real brand names |
| 20 | DW-19 | `feat/dw-19-smart-search` | Search descriptions and synonyms, then Claude re-ranks the top 20; size, budget and country stay hard filters | PIM-08 | Done; PR #6 merged into the integration branch (37 tests + 1 browser, migration `0010`) | Hard filters never bypassed; re-rank can't add products |
| 21 | DW-16 | `test/dw-16-acceptance` | Acceptance run, README, write-up, deploy config | AC-01…15 | Local part done; PR #19 merged into the integration branch: journey tests (4 integration + 2 browser), criteria D-01…D-15 derived from PRODUCT-SPEC (the PRD's AC text isn't in the repository), data check, secrets scan, README. Sandbox runs on the public URL, video and submission are with the owner | AC-01…AC-15 and a browser run of the three journeys |

Orders 1 to 16 are the core journey; 17 to 20 are in scope and are built
after it, so the deployed demo keeps working at every step.
