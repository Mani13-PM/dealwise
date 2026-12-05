# Handoff: where the build stands

Written 5 Dec 2026 when the build moved to Claude Code on the owner's PC.
Update this file at the end of each ticket.

## State

| Ticket | Branch | Status |
| --- | --- | --- |
| DW-01 to DW-05 | `feat/dw-01…05-*` | Done |
| Docs, pseudocode, database design | `docs/plan-sync-dec5` | Done |
| DW-06 Conversations, messages, leads; Saffron Thread seed | `feat/dw-06-conversations` | Done, 20 tests |
| DW-07 Assistant core | `feat/dw-07-agent-core` | Done, 20 tests. **Current tip; all 198 tests green** |
| DW-08 Shop website and chat widget | `feat/dw-08-storefront-chat` | **Next** |

Branches stack: each one starts from the one before. Nothing is on GitHub yet.

## How to pick up the next ticket

1. Read `AGENTS.md` (rules), then **only** these two files for the ticket:
   `docs/pseudocode/<ticket>.md` and `docs/pseudocode/DB-DESIGN.md`.
   The pseudocode files are small on purpose; don't load the others.
2. `git checkout -b feat/dw-08-storefront-chat` from `feat/dw-07-agent-core`.
3. Write the ticket's tests first (listed at the end of its pseudocode file),
   then the code. Schema changes get their own migration:
   `pnpm drizzle-kit generate --name dw08_<change>`.
4. Done when `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build` are
   green, one mutation check fails a test, and the ticket's section is added
   to `docs/TEST-PLAN.md` and its status updated in `docs/TICKETS.md`.
5. Commit as `feat(dw-08): …`, update this file, stop and report.

Build order after DW-08: DW-20, DW-09, DW-11, deploy, DW-12, DW-10, DW-14,
DW-13, DW-17, DW-15, DW-18, DW-19, DW-16 (see `docs/pseudocode/README.md`).

## Decisions already made (don't re-ask)

- Indian seller (Saffron Thread, Jaipur), USD prices, free delivery to US, GB, CA, AU; buyer pays any import duty.
- Discount limits are set by the seller; demo: 5% automatic, 30% with approval, bulk from 10.
- Buyer login: email and password. Sign-up with an existing customer's email gets a fresh, empty record (G2).
- G3: the assistant offers the automatic discount only when the buyer asks, once per cart, never to repeat or wholesale buyers.
- G18: a rejected quote sends the seller's optional note, otherwise a neutral line; never the quote's terms.
- G23: product images for the 50-product catalogue are simple illustrations drawn in code.
- Dealwise charges $0.50 per paid order through a Stripe Billing meter; the seller signs up through Checkout in subscription mode.
- All other gaps have defaults in `docs/pseudocode/GAPS.md`.

## Stripe sandbox

The organisers' sandbox is acct_…hJnh (India, INR), not MEC_Test. Already
created: meter `dealwise_order_paid`, product `dealwise_usage`, price with
lookup key `dealwise_order_paid_day` ($0.50, daily). `pnpm stripe:setup`
(DW-09) must find these, not create new ones.

## How the assistant works (DW-07)

`src/lib/agent`: `runAssistant(deps, merchantId, conversationId, triggerSeq)`.
No `ANTHROPIC_API_KEY` → scripted mode. Tools are in `tools.ts`; DW-09 adds
the cart tools and DW-10 adds `request_quote` there (until then, buying and
quotes hand off to the seller). The reply guard is `guard.ts`. Tests use a
fake model client (`agent.integration.test.ts`), never the network.

## Open items for the owner

- Connect GitHub, then push the branches and open the docs PR.
- Submit two WhatsApp templates in Meta early: "quote ready" and "payment received" (G19).
- Never paste keys into chat; `.env` stays local.
