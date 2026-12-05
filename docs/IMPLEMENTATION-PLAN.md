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
| 0 | — | Confirm the portal cutoff; Anthropic key and sandbox keys in the local `.env`; owner says go | — |
| 1 | DW-06 | Finish conversations, messages and leads; rename the seeded shop to Saffron Thread, Jaipur (country IN; serves US, GB, CA, AU) | Tests green, committed |
| 2 | DW-07 | Assistant: prompt, tools, guardrails, scripted mode | Scripted conversations pass; injection tests pass |
| 3 | DW-08 | Shop website and chat widget, from the mocks | Browser: ask, see product cards, add to bag |
| 4 | DW-20 | Buyer sign up and sign in; signed-in buyer recognised in chat | Typed identity shows nothing; signed-in buyer sees own history |
| 5 | DW-09 | Cart and Stripe Checkout: free delivery, address limited to countries served, `/pay/<code>` link | Session built from saved lines only (Stripe mocked) |
| 6 | DW-11 | Stripe webhook: paid, failed, expired, duplicates skipped, stock re-check | Replayed event changes nothing |
| 7 | — | Merge to master, push (owner's OK), deploy on Vercel with Neon, set webhook URL, pay once with a test card | **First submittable point** |
| 8 | DW-12 | Dealwise subscription, $0.50 meter, starter credit grant, usage view | One meter event per paid order |
| 9 | DW-10 | Quotes, seller approval, one-payment Payment Links | Rejected quote never sent |
| 10 | DW-14 | Thin inbox: list, take over, hand back, approve from a phone | Take over pauses the assistant on every channel |
| 11 | DW-13 | WhatsApp on the Meta test number; repeat-buyer scenario | Real message gets a reply; recorded for the video |
| 12 | DW-16 | Acceptance run, README, write-up, secrets scan, video, submit | Submitted |

If the cutoff is close, jump from wherever we are to step 12.

## Deferred

| Ticket | Why |
| --- | --- |
| DW-15 Keys in settings | Keys live in Vercel's settings; Stripe Connect is the production path |
| DW-17 Assistant setup page | Designed in the mocks; shown in the write-up as next |
| DW-18 50-product catalogue | 15 seeded products are enough for the demo |
| DW-19 Smart search | The existing filters plus the assistant choosing from results are enough at this size |
| Inbox translation | Not needed for the demo |

## Working rules

- One ticket at a time, one branch each, stacked in order; nothing is pushed
  until the owner asks.
- Tests first where money or identity is involved: rules, pricing, carts,
  quotes, webhooks, the meter and buyer sign-in.
- Each ticket leaves `pnpm typecheck`, `pnpm lint`, `pnpm test` and
  `pnpm build` green and records its tests in TEST-PLAN.md.
- Fictional data only. No secrets, real buyer data or raw webhook bodies in
  code, tests, commits or PRs.
