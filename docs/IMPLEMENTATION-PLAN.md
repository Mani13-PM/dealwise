# Dealwise AI Assistant: implementation plan

Updated 5 Dec 2026. This replaces the earlier ExportQuote `EQ-*` delivery
plan. Ticket detail is in [TICKETS.md](TICKETS.md); test detail in
[TEST-PLAN.md](TEST-PLAN.md).

## The rule

Get one paid journey onto a public URL first: chat, cart, Stripe payment,
order marked paid. After that, every step must leave the deployed demo
working, so stopping at any point still leaves something to submit.

## Build order

| Step | Ticket | What | Done when |
| --- | --- | --- | --- |
| 0 | — | Anthropic key and the organisers' (Indian) sandbox keys in the local `.env`; owner says go | — |
| 1 | DW-06 | Finish conversations, messages and leads; rename the seeded shop to Saffron Thread, Jaipur (country IN; serves US, GB, CA, AU) | Tests green, committed |
| 2 | DW-07 | Assistant: prompt, tools, guardrails, scripted mode | Scripted conversations pass; injection tests pass |
| 3 | DW-08 | Shop website and chat widget, from the mocks | Browser: ask, see product cards, add to bag |
| 4 | DW-20 | Buyer sign up and sign in; signed-in buyer recognised in chat | Typed identity shows nothing; signed-in buyer sees own history |
| 5 | DW-09 | Cart and Stripe Checkout: free delivery, address limited to countries served, `/pay/<code>` link | Session built from saved lines only (Stripe mocked) |
| 6 | DW-11 | Stripe webhook: paid, failed, expired, duplicates skipped, stock re-check | Replayed event changes nothing |
| 7 | — | After owner approval, deploy the `main` integration branch (named `feat/dw-20-buyer-accounts` until 11 Dec 2026) on Vercel with Neon, set webhook URL, pay once with a test card | **First submittable point** |
| 8 | DW-12 | Seller signs up via Checkout (subscription mode); $0.50 meter event when each buyer payment succeeds; billing webhooks; usage view | One meter event per paid order |
| 9 | DW-10 | Quotes, seller approval, one-payment Payment Links | Rejected quote never sent |
| 10 | DW-13 | WhatsApp on the Meta test number; repeat-buyer scenario | Real message gets a reply; recorded for the video |
| 11 | DW-17 | Assistant setup page: tone, first message, shop notes, seller instructions (capped, separate from locked rules), test chat | Seller text can't override the locked rules |
| 12 | DW-14 | Seller dashboard: inbox with take over and hand back, overview, orders, approve from a phone, English translation of buyer messages | Take over pauses the assistant on every channel |
| 13 | DW-15 | Settings: seller's Stripe and WhatsApp keys stored encrypted and shown masked | Keys never shown in full or logged |
| 14 | DW-18 | Catalogue to about 50 fictional products, each with a search description | Seed and CSV import load them; descriptions editable |
| 15 | DW-19 | Smarter search: descriptions and synonyms, then Claude re-ranks the top 20; size, budget and country stay hard filters | Hard filters never bypassed |
| 16 | DW-16 | Acceptance run, README, write-up, secrets scan, video, submit | Submitted |

Steps 1 to 11 are the core; 12 to 15 are in scope and come after it, so the
deployed demo always works.

## Working rules

- One ticket at a time, one branch each, stacked in order; nothing is pushed
  until the owner asks.
- Tests first where money or identity is involved: rules, pricing, carts,
  quotes, webhooks, the meter and buyer sign-in.
- Each ticket leaves `pnpm typecheck`, `pnpm lint`, `pnpm test` and
  `pnpm build` green and records its tests in TEST-PLAN.md.
- Fictional data only. No secrets, real buyer data or raw webhook bodies in
  code, tests, commits or PRs.
