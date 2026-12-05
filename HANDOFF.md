# Handoff: where the build stands

Written 5 Dec 2026 when the build moved to Claude Code on the owner's PC.
Update this file at the end of each ticket. Last updated 5 Dec 2026, DW-09 complete; owner authorized PR and merge, not production deployment.

## State

| Ticket | Branch | Status |
| --- | --- | --- |
| DW-01 to DW-05 | `feat/dw-01…05-*` | Done |
| Docs, pseudocode, database design | `docs/plan-sync-dec5` | Done |
| DW-06 Conversations, messages, leads; Saffron Thread seed | `feat/dw-06-conversations` | Done, 20 tests |
| DW-07 Assistant core | `feat/dw-07-agent-core` | Done, 20 tests |
| DW-08 Shop website and chat widget | `feat/dw-08-storefront-chat` | Done, 11 tests + 2 browser tests |
| DW-20 Buyer sign up and sign in | `feat/dw-20-buyer-accounts` | Done, 13 tests + 2 browser tests. Commit `1fff11f`, pushed. 222/222 tests, build and 4/4 browser tests green |
| DW-09 Cart and Stripe Checkout | `feat/dw-09-cart-checkout` | **Done; PR #2 is open and mergeable** into `feat/dw-20-buyer-accounts`; production deployment is not authorized |
| DW-18, DW-14 | worktree `.worktrees/dw-18` and another | In progress in a parallel session; their migrations are a last "temp migration" commit, regenerated after rebasing onto DW-11 |
| DW-13 WhatsApp | `feat/dw-13-whatsapp` (worktree `.worktrees/dw-13`) | Started separately, branched from DW-07 |

Branches stack: each one starts from the one before. All branches are on GitHub
(private repo `Mani13-PM/dealwise`); the docs PR is #1.

## How to pick up the next ticket

1. Read `AGENTS.md` (rules), then **only** these two files for the ticket:
   `docs/pseudocode/<ticket>.md` and `docs/pseudocode/DB-DESIGN.md`.
   The pseudocode files are small on purpose; don't load the others.
2. DW-09 is complete on `feat/dw-09-cart-checkout`. PR #2 merges it into
   `feat/dw-20-buyer-accounts`; after that, continue to DW-11, not deployment.
3. Write the ticket's tests first (listed at the end of its pseudocode file),
   then the code. Schema changes get their own migration:
   `pnpm drizzle-kit generate --name dw09_<change>`.
4. Done when `pnpm typecheck`, `pnpm lint`, `pnpm test` and `pnpm build` are
   green (and `pnpm test:e2e` for screen changes), one mutation check fails a test, and the ticket's section is added
   to `docs/TEST-PLAN.md` and its status updated in `docs/TICKETS.md`.
5. DW-09 is validated and the owner authorized the PR/merge. Merge the PR into
   its stacked parent, then stop; deployment still waits for DW-11 and owner OK.

Build order after DW-20: DW-09, DW-11, deploy (stop and ask the owner before deploying), DW-12, DW-10, DW-14,
DW-13, DW-17, DW-15, DW-18, DW-19, DW-16 (see `docs/pseudocode/README.md`).

## DW-09: where it stands

Done, uncommitted on `feat/dw-09-cart-checkout`:

- `src/lib/db/schema/commerce.ts` and migration `drizzle/0007_dw09_checkout.sql`
  (clean, generated): `orders.number` nullable; new `conversation_id`,
  `buyer_account_id`, `pay_code`, `pay_expires_at`,
  `stripe_checkout_session_id`, `checkout_attempts` (added beyond DB-DESIGN:
  the counter for Checkout idempotency keys), `stripe_payment_intent_id`,
  `presentment_currency`, `presentment_total`, `ship_country`, `flags text[]`.
  Indexes: unique `pay_code`; partial unique `(conversation_id) WHERE status =
  'cart'`; `(merchant_id, number) WHERE number IS NOT NULL` replaces the old one.
- `src/lib/stripe/gateway.ts`: `CheckoutGateway` (create session, expire
  session, free shipping rate id), `StripeCheckoutGateway` (real, pinned
  `2026-11-18.endive`; on a failed expire it retrieves the session to tell
  `complete` from `already_expired`), `FakeStripe` (records calls, honours
  idempotency keys, mock "pay" URL = the success URL), `assertTestKey` (refuses
  `sk_live_`/`rk_live_`).
- `src/lib/stripe/setup.ts`: `runStripeSetup(gateway, {appBaseUrl, interval})`
  finds or creates meter, product, price, free shipping rate (metadata
  `dealwise=free_delivery`, 7–21 business days) and, only for a public https
  `APP_BASE_URL`, the webhook endpoint with the DW-11/DW-12 events.
  `stripeSetupGateway(billing, shop)` is the real one; `FakeSetupGateway` is for test 8.
- `src/lib/stripe/index.ts`: `stripeMode()` and `shopCheckoutGateway()`.
Implemented the cart pricing and checkout flow, assistant tools and scripted
journey, storefront bag and payment pages, Stripe gateway/setup command, and
the DW-09 migration. Detailed coverage and validation are recorded in
`docs/TEST-PLAN.md`.

Validation: `pnpm typecheck`, `pnpm lint`, `pnpm test` (232 passed),
`pnpm build`, and `E2E_PORT=3110 pnpm test:e2e` (5 passed). Mutation check:
temporarily removing the prior-session expiry call made commerce test 6 fail;
the call was restored and the full suite passed. `pnpm stripe:setup` was not
run against Stripe.

GitHub review before this work: PR #1 (docs sync) was the only existing PR
and remains open; there were no merged PRs. PR #2 is the DW-09 PR. It is
mergeable into the pushed parent `feat/dw-20-buyer-accounts`; no CI checks or
branch protection are configured for this private repository.

Next: DW-11 (Stripe webhook), then stop and ask the owner before
deploying. Deploy needs `STRIPE_SHOP_WEBHOOK_SECRET`,
`STRIPE_BILLING_WEBHOOK_SECRET` and `APP_BASE_URL` in the host's settings.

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
(DW-09) must find these, not create new ones. The keys in `.env` were checked
(prefixes only): both are test keys for this sandbox and `STRIPE_MODE=test`.

## How the assistant works (DW-07)

`src/lib/agent`: `runAssistant(deps, merchantId, conversationId, triggerSeq)`.
No `ANTHROPIC_API_KEY` → scripted mode (the key is empty in `.env` today).
Tools are in `tools.ts`; DW-09 adds the cart tools and DW-10 adds
`request_quote` there (until then, buying and quotes hand off to the seller). The reply guard is `guard.ts`. Tests use a
fake model client (`agent.integration.test.ts`), never the network.

## How the shop and chat work (DW-08)

`src/lib/storefront`: `handleChatPost` and `handleChatMessages` take a
`Request` and a `ChatContext`; the routes in `src/app/api/chat` only build
the context (`src/server/chat.ts`). The visitor id is a signed `dw_visitor`
cookie (`visitor.ts`). DW-20 links a signed-in buyer at the marked line in
`handleChatPost`; G1 (new visitor id on sign-out) belongs there too. The
shop pages are in `src/app/(shop)`; the widget is `chat-widget.tsx`.
DW-09 enables **Add to bag** and provides the functional `/bag` flow.

## How buyer accounts work (DW-20)

`src/lib/buyers`: `signUp`, `signIn` (rate limited per IP and email),
`readBuyerSession` and `attachBuyerToVisitor`. The session is a signed
`dw_buyer` cookie holding the account id and `session_version`; raising the
version signs the buyer out everywhere. Passwords are scrypt. The pages and
server actions are in `src/app/(shop)/account`. A chat linked to a customer
is shown only to that customer's signed-in session; anyone else gets a new
visitor id and an empty chat. Sign-out sets a new visitor id (G1), and the
widget is keyed on the buyer so it remounts on sign in and sign out.

Demo buyers (the fictional customers with an email, e.g.
priya.shah@mail.example) can sign in only when `DEMO_BUYER_PASSWORD`
(10+ characters) is set in `.env` before `pnpm db:setup`.

## Running tests on this PC

- Vitest runs 2 workers (`vitest.config.mts`): more starve PGlite and setup
  times out. `pnpm test` takes about 3 minutes.
- `pnpm test:e2e` builds the app and runs `next start` on port 3100 (set
  `E2E_PORT` to use another; parallel sessions use 3110 and 3120) with a
  fresh PGlite database in the system temp folder. The first run takes a few
  minutes because of the production build.

## Open items for the owner

- Submit two WhatsApp templates in Meta early: "quote ready" and "payment received" (G19).
- Never paste keys into chat; `.env` stays local.
- To try demo sign-in locally: add `DEMO_BUYER_PASSWORD` (10+ characters) to
  `D:\dealwise\.env`, then run `pnpm db:setup` from `D:\dealwise`.

## Parallel work and its rules

- DW-18 and DW-14 run in another session (`dealwise-d1`): DW-18 on port 3100,
  DW-14 on 3120; this session's browser tests use `E2E_PORT=3110`.
- Their rules: each generated migration goes in its own last commit titled
  "temp migration, regenerate after rebase onto DW-11"; keep `seed.ts` edits
  minimal; a test that times out is rerun once before it counts as a failure
  (this applies here too).
- DW-18 changes `seedDemo` options; the agreed merged signature is
  `opts: { products?: "all" | "core"; buyerPassword?: string }`, keeping the
  `seedDemoBuyers` call.
- DW-13 is parked on its own worktree (`.worktrees/dw-13`).
