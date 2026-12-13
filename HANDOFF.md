# Handoff: where the build stands

Written 5 Dec 2026 when the build moved to Claude Code on the owner's PC.
Update this file at the end of each ticket. Last updated 11 Dec 2026: DW-18, DW-19, DW-14, DW-13, DW-12, DW-10, DW-17, DW-15 and DW-16 merged into `main` (named `feat/dw-20-buyer-accounts` until 11 Dec 2026), then the scripted chat fix (PR #22) and Gemini support (PR #23). Every coding ticket is merged. The site is deployed at https://kipsell.vercel.app with its Neon database migrated and seeded (see "Deployment" below); what remains is the Stripe webhook and sandbox runs, WhatsApp, the video and the submission.

**Name and licence (13 Dec 2026):** the product's public name is **Kipsell**
(chosen by the owner after a name check). The README, page titles, dashboard
header, sign-in page, shop footer and billing text say Kipsell. The GitHub repository
(`Mani13-PM/kipsell`), the Vercel project (`kipsell`) and the site address
(https://kipsell.vercel.app) were renamed the same day; GitHub redirects the
old repository address and Vercel the old site address. Internal docs
(including this one), code comments and Stripe identifiers (`dealwise_order_paid` and so on)
still say Dealwise, on purpose. The licence is "All rights reserved"
(Mani13-PM), replacing the MIT file that came with the ExportQuote starter;
`package.json` says `UNLICENSED`.

## State

| Ticket | Branch | Status |
| --- | --- | --- |
| DW-01 to DW-05 | `feat/dw-01…05-*` | Done |
| Docs, pseudocode, database design | `docs/plan-sync-dec5` | Done |
| DW-06 Conversations, messages, leads; Saffron Thread seed | `feat/dw-06-conversations` | Done, 20 tests |
| DW-07 Assistant core | `feat/dw-07-agent-core` | Done, 20 tests |
| DW-08 Shop website and chat widget | `feat/dw-08-storefront-chat` | Done, 11 tests + 2 browser tests |
| DW-20 Buyer sign up and sign in | `feat/dw-20-buyer-accounts` | Done, 13 tests + 2 browser tests. Commit `1fff11f`, pushed. 222/222 tests, build and 4/4 browser tests green |
| DW-09 Cart and Stripe Checkout | `feat/dw-09-cart-checkout` | **Done; PR #2 merged** into `feat/dw-20-buyer-accounts` as `732b075`; not deployed |
| DW-11 Stripe webhook and order states | `feat/dw-11-stripe-webhook` | **Done; PR #3 merged** into `feat/dw-20-buyer-accounts` as `3c16677`; 10 webhook tests, 242 total tests, typecheck, lint and build pass; not deployed |
| DW-13 WhatsApp | `feat/dw-13-whatsapp` | **Done; PR #9 merged** into `feat/dw-20-buyer-accounts` as `c2815cb`; 29 tests + 2 browser tests; no migration; 422 tests with coverage, build and 9 browser tests pass; not deployed. Seller replies now send on WhatsApp. Built ahead of DW-12 and DW-10 at the owner's request (6 Dec 2026) |
| DW-14 Seller dashboard | `feat/dw-14-dashboard` | **Done; PR #7 merged** into `feat/dw-20-buyer-accounts` as `379f148`; 35 tests + 1 browser test; migration `0011_dw14_inbox`; 394 tests with coverage, build and 7 browser tests pass; not deployed. Quote approval (DW-10), usage (DW-12), WhatsApp sending (DW-13) and the test-chat filter (DW-17) are marked hooks. Built ahead of order at the owner's request (5 Dec 2026) |
| DW-12 Usage meter and seller plan | `feat/dw-12-usage-billing` | **Done; PR #11 merged** into `feat/dw-20-buyer-accounts` as `b0853e2`; 49 tests + 1 browser test; migration `0012_dw12_billing` (new `billing_accounts` table); 471 tests with coverage (thresholds raised), build and 10 browser tests pass; not deployed. Fills DW-14's usage hook. The sandbox run (ticket test 8; G13, G17, G28) needs the owner's go-ahead |
| DW-10 Quotes, approval, Payment Links | `feat/dw-10-quotes-approval` | **Done; PR #13 merged** into `feat/dw-20-buyer-accounts` as `7bbd096`; 43 tests + 1 browser test; migration `0013_dw10_quotes` (new `quotes` and `quote_line_items` tables; `orders.quote_id` and `orders.stripe_payment_link_id`); 514 tests with coverage (thresholds raised), build and 11 browser tests pass; not deployed. Fills DW-14's quote hook. Run `pnpm db:migrate` against Neon before the deployed app uses quotes |
| DW-17 Assistant setup and test chat | `feat/dw-17-assistant-setup` | **Done; PR #15 merged** into `feat/dw-20-buyer-accounts` as `77a6fc0`; 33 tests + 1 browser test; migration `0014_dw17_assistant_settings` (new `assistant_settings` table; `conversations.is_test`); 547 tests with coverage (statements threshold raised to 73), build and 12 browser tests pass. Fills DW-14's test-chat filter hook; not deployed. Run `pnpm db:migrate` against Neon (0013 and 0014) before the deployed app uses it |
| DW-15 Settings and encrypted keys | `feat/dw-15-onboarding-keys` | **Done; PR #17 merged** into `feat/dw-20-buyer-accounts` as `2bfabe6`; 25 tests + 1 browser test; migration `0015_dw15_merchant_secrets` (new `merchant_secrets` table); 572 tests with coverage (branches and functions thresholds raised to 62 and 70), build and 13 browser tests pass. Not deployed. Needs `SETTINGS_ENCRYPTION_KEY` on the host to save keys; run `pnpm db:migrate` against Neon (0013 to 0015) before the deployed app uses it |
| DW-16 Acceptance run | `test/dw-16-acceptance` | **Local part done; PR #19 merged** into `feat/dw-20-buyer-accounts` as `eba9678`: 10 tests + 2 browser tests (the three journeys end to end with signed webhooks; data check; secrets scan); criteria D-01…D-15 in TEST-PLAN, derived from PRODUCT-SPEC at the owner's direction; `pnpm check:data` and `pnpm check:secrets`; README updated; 15 browser tests pass. Left for the owner: the sandbox runs on the public URL, `pnpm check:data` against Neon, the video and the submission |
| DW-18 Catalogue of 50 | `feat/dw-18-catalogue-50` | **Done; PR #5 merged** into `feat/dw-20-buyer-accounts` as `5f5ffeb`; 29 tests; migration `0009_dw18_search_description`; 321 tests with coverage, build and 5 browser tests pass. Built ahead of the documented order at the owner's request (5 Dec 2026) |
| DW-19 Smarter search | `feat/dw-19-smart-search` | **Done; PR #6 merged** into `feat/dw-20-buyer-accounts` as `ca879f5`; 37 tests + 1 browser test; migration `0010_dw19_synonyms`; 359 tests with coverage, build and 6 browser tests pass; not deployed. Built ahead of order at the owner's request (5 Dec 2026) |

The repository's one long-lived branch is `main`: the default branch, the
target of every PR and Vercel's Production Branch. It began as the DW-20 ticket
branch and became the integration branch (DW-09 PR #2's merge target); it was
named `feat/dw-20-buyer-accounts` until 11 Dec 2026, so the PR records in this
file use that name. It has been the default branch since 6 Dec 2026 (before
that, the planning branch `docs/dw-00-ticket-plan`, which still showed the
ExportQuote README). The stale `master` baseline (the old `mini-pim` commit)
was deleted on 11 Dec 2026. Do not target `docs/dw-00-ticket-plan` for feature
code or deployment. The first deployment was made by the owner on 10 Dec 2026
(see "Deployment"). DW-18, DW-19 and DW-14 were merged on 6 Dec 2026
through stacked PRs #5, #6 and #7, DW-13 through PR #9, DW-12 through
PR #11, DW-10 through PR #13, DW-17 through PR #15, DW-15 through PR #17 and DW-16 (local part) through PR #19. No feature worktrees remain. Docs PR #1 was closed unmerged on 5 Dec 2026: its commits were already
in `feat/dw-20-buyer-accounts` through the stacked DW-06 to DW-11 branches.

## Deployment

- **Site:** https://kipsell.vercel.app (Vercel project `kipsell`,
  team `maverick-b09d`, function region iad1), built from `main`. Until
  13 Dec 2026 the project was `dealwise-fi9j` at https://dealwise-fi9j.vercel.app;
  that address now redirects (308) to the new one. Vercel's
  Production Branch must be `main` (project Settings → Environments →
  Production). It was `master` until 11 Dec 2026, so merges only built
  previews and production had to be deployed by hand. `kipsell` is the team's
  only project: the unused `dealwise` and `dealwise-5wyc` were deleted on
  14 Dec 2026.
- **Database:** Neon `dealwise-db`, free plan, region iad1, added on 10 Dec 2026
  through the Vercel Marketplace and connected to Production and Preview.
  Vercel manages `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED`.
- **State on 10 Dec 2026:** migrations 0000 to 0015 applied; the fictional demo
  shop is loaded (50 products, 5 demo buyer sign-ins); `pnpm check:data` passes
  against Neon; the shop pages load with no server errors.
- **The build does not migrate.** `pnpm build` is only `next build`. Before
  deploying code with a new migration, run `pnpm db:migrate` (or
  `pnpm db:setup` for a fresh database) with `DATABASE_URL` set to the
  **unpooled** Neon URL in your own shell. `vercel env pull <file>
  --environment=production` downloads it; keep that file outside the
  repository and delete it afterwards.
- **Without `DATABASE_URL`** the app falls back to embedded PGlite, which
  fails on Vercel (`ENOENT: mkdir './.data/pglite'`) and leaves every shop
  page on "Loading…".
- **Production variables:** `DEMO_BUYER_PASSWORD` is set (and kept in the
  owner's local `.env`); it is only read when seeding. `APP_BASE_URL` and
  `SETTINGS_ENCRYPTION_KEY` are not set, by the owner's choice: pay links use
  the request's origin, and the Settings page cannot save keys.
- **Still to do:** set `APP_BASE_URL=https://kipsell.vercel.app` in the
  shell before `pnpm stripe:setup` (the script skips the webhook without a
  public https URL), add the webhook secrets to Vercel, redeploy, then the
  paid test order and the sandbox runs.

## How to pick up the next ticket

1. Read `AGENTS.md` (rules), then **only** these two files for the ticket:
   `docs/pseudocode/<ticket>.md` and `docs/pseudocode/DB-DESIGN.md`.
   The pseudocode files are small on purpose; don't load the others.
2. DW-09 PR #2 is merged into `feat/dw-20-buyer-accounts`; DW-11 is complete locally on `feat/dw-11-stripe-webhook`.
3. Write the ticket's tests first (listed at the end of its pseudocode file),
   then the code. Schema changes get their own migration:
   `pnpm drizzle-kit generate --name dw11_<change>`.
4. Done when `pnpm typecheck`, `pnpm lint`, `pnpm test:coverage` (which runs
   every test and checks the coverage thresholds) and `pnpm build` are
   green (and `pnpm test:e2e` for screen changes), one mutation check fails a test, and the ticket's section is added
   to `docs/TEST-PLAN.md` and its status updated in `docs/TICKETS.md`.
5. DW-09 is merged. After DW-11, stop and ask the owner before deployment.

Build order after DW-20: DW-09, DW-11, deploy (stop and ask the owner before deploying), DW-12, DW-10, DW-13,
DW-17, DW-14, DW-15, DW-18, DW-19, DW-16 (see `docs/pseudocode/README.md`).

## DW-09: where it stands

Done, merged into `feat/dw-20-buyer-accounts` through PR #2:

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

GitHub review before DW-09: PR #1 (docs sync) was the only existing PR and
remains open; there were no merged PRs. DW-09 PR #2 merged into
`feat/dw-20-buyer-accounts` as `732b075`. No CI checks are configured, and
GitHub branch protection is unavailable for this private repository plan.

## DW-11: where it stands

Complete locally on `feat/dw-11-stripe-webhook`, based on merged DW-20/DW-09.
Migration `0008_dw11_stripe_webhook` adds `refunded`, event receipts, the
usage-event outbox and a unique payment-intent index. The Node route verifies
the raw request bytes, deduplicates signed events and transactionally records
paid orders, stock changes, lead/chat updates and usage intent. It flags
oversold stock and double payments, records actual presentment currency, and
handles failed attempts and full refunds. `stripe:setup` now refreshes enabled
webhook event types on its existing endpoint.

Validation: 10 DW-11 webhook tests pass; `pnpm test` (242 passed),
`pnpm typecheck`, `pnpm lint` and `pnpm build` pass. The double-payment
mutation check disabled the flagging branch and the regression test failed as
expected; the branch was restored and the webhook tests passed again. No live
Stripe calls were made. PR #3 is merged; the work is not deployed.

Test coverage is measured (branch `chore/test-coverage`): `pnpm test:coverage`
runs Vitest with V8 coverage of every `src` file and fails below the
thresholds in `vitest.config.mts`. Baseline 62.0/50.4/62.0/64.2
(statements/branches/functions/lines, 242 tests); after focused tests for
webhooks, cart and pay links, the Stripe gateway, identity, money and chat
cards it is 66.3/55.3/65.4/67.1 with 293 tests, and 93.5/88.6/92.9/95.1 for
`src/lib/{commerce,stripe,buyers,auth,money,rules}`. Thresholds sit just under
those. `.github/workflows/ci.yml` runs typecheck, lint and coverage once per
PR push and on pushes to `main`; a branch without a PR
can be run by hand from the Actions tab. Details: the Coverage section of
`docs/TEST-PLAN.md`. Raise thresholds as tickets add tests; never lower them.

DW-11 PR #3 is merged. The integration branch and Vercel Production Branch
is `main` (renamed from `feat/dw-20-buyer-accounts` on 11 Dec 2026; the old
`master` baseline is deleted). Before any deployment, get the owner's approval. Deploy needs `STRIPE_SHOP_WEBHOOK_SECRET`,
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

## Acceptance (DW-16)

`src/test/journeys.integration.test.ts` runs the three demo journeys through
the chat route handler, the scripted assistant, the pay link and quote
service, a `FakeStripe` and signed Stripe webhooks; `e2e/journeys.spec.ts`
and `e2e/quotes.spec.ts` are the browser side (in mock mode a browser can't
mark an order paid: no page shows the shop's internal ids, and no test-only
route was added). `pnpm check:data` (`src/lib/demo/data-check.ts`) checks the
database the app uses for non-fictional emails, phones and real brands,
printing row and field only. `pnpm check:secrets`
(`scripts/scan-secrets.ts`, patterns in `src/lib/security/secret-scan.ts`)
scans the git history, tracked files and `.next/static`, and checks no
`.env` is tracked; allowed fictional values are in
`scripts/secret-scan-allowlist.json` with their reasons. The criteria
D-01…D-15 in `docs/TEST-PLAN.md` stand in for the PRD's AC-01…AC-15 until
that text is available.

## How the assistant works (DW-07)

`src/lib/agent`: `runAssistant(deps, merchantId, conversationId, triggerSeq)`.
`modelFromEnv` picks Claude when `ANTHROPIC_API_KEY` is set, otherwise Gemini
when `GOOGLE_GENERATIVE_AI_API_KEY` (or `GEMINI_API_KEY`) is set
(`gemini.ts`, model `GEMINI_MODEL`, default `gemini-3.8-flash`), otherwise
scripted mode. The owner's `.env` and Vercel have a Gemini key and no Claude
key, so the live assistant is Gemini once this is deployed. Inbox translation
uses the same model; search re-ranking stays Claude-only.
Tools are in `tools.ts`; DW-09 added the cart tools and DW-10
`request_quote` (bulk, custom and better-price requests become quotes; the
handoff tool is for "talk to a person" and things the assistant can't do). The reply guard is `guard.ts`. Tests use a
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

## How search works (DW-19)

`src/lib/pim/search.ts` `rankProducts` applies the hard filters (active, in
stock, size, colour, budget, category, occasion, destination in the shop's
countries served) and the lexical score, with the seller's search words from
`search_synonyms` (`synonyms.ts`; dashboard page `/dashboard/search-words`).
`smart-search.ts` `smartSearch` lets Claude re-order only the top 20
(`src/lib/agent/rerank.ts`, 2.5 s, then lexical order) and caches Claude's
order for 10 minutes. Only the assistant's `search_products` tool re-ranks;
the public products API and shop pages never call Claude.

## How the seller inbox works (DW-14)

`src/lib/inbox/service.ts`: `listInbox`, `openConversation` (marks read with
`seller_read_seq`), `takeOver` and `handBack` (all open chats of the same
customer, G20), `sellerReply`, `translateMessage` (cached in
`message_translations`; the model gets no tools and the message as data),
`overview`, `listOrders` and `cancelUnpaidOrder` (expires the Stripe session
first; refuses if Stripe says it was just paid). Pages are in
`src/app/dashboard` (`/dashboard` is the overview; `inbox`, `orders`,
`quotes`), and refresh every 10 seconds while visible. `pendingQuotes` is
filled by DW-10, `usageThisPeriod` by DW-12 and the "Test chats" filter by
DW-17; no marked hooks remain. WhatsApp
seller replies are sent by DW-13 through `sellerReply`'s `sendWhatsApp`.

## How the assistant setup works (DW-17)

`src/lib/agent/settings.ts`: `assistantSettingsInput` (tone; first message
up to 300, shop notes up to 2000, instructions up to 1000; control
characters and fence markers stripped), `getAssistantSettings` (defaults
until saved) and `saveAssistantSettings` (upsert). `buildSystemPrompt` puts
the locked rules first, then shop facts, the limits from the sales rules,
the tone, the seller's notes and instructions inside `<seller_notes>` and
`<seller_instructions>` fences, the lead, and a closing reminder.

The test chat (`src/lib/agent/test-chat.ts`) is one `web` conversation per
shop with external id `test:seller` and `is_test = true` (G21). `runAssistant`
sets the tools' `dryRun` from `is_test`; cart, discount and quote tools then
run the real code inside a transaction that is always rolled back
(`rehearse` in `tools.ts`), so the rules are checked and nothing is saved.
Checkout only answers "a payment link would be made here". The inbox and
overview leave test chats out; the "Test chats" filter shows them. Page:
`/dashboard/assistant` (form, test chat, Reset).

The first message is the widget's greeting (the shop layout passes it to
`ChatWidget`) and the reply to a first-ever WhatsApp hello
(`processWhatsApp`). Empty means the default greeting on the web and the
assistant's own reply on WhatsApp.

## How seller keys work (DW-15)

`src/lib/settings/secrets.ts`: `saveSecret` checks the format (live Stripe
keys refused), encrypts with AES-256-GCM under `SETTINGS_ENCRYPTION_KEY`
(the merchant and kind are the additional data) and upserts
`merchant_secrets`, keeping only the last four characters in the clear.
`sellerEnv(db, merchantId)` returns the environment with the shop's saved
keys in place of `STRIPE_SHOP_*` and `WHATSAPP_*` (G22: saved wins, removing
falls back); every shop Stripe and WhatsApp client is built from it
(`src/server/keys.ts` `demoSellerEnv()` for routes), and
`key-access.test.ts` fails on a direct `process.env` read. A saved key that
can't be decrypted (the encryption key changed) is logged by kind only and
the environment's is used. `settingsView` gives sources and masked values;
`testConnection` asks Stripe for the key's account and Meta for the phone
number, and shows only a country, a masked number or an error code. Page:
`/dashboard/settings`. Dealwise's billing key stays in the environment.

## How billing works (DW-12)

`src/lib/stripe/billing.ts`, with the Stripe calls behind `BillingGateway`
(`billing-gateway.ts`: `StripeBillingGateway`, and `FakeBilling` for tests).
`billingGateway()` is null in `STRIPE_MODE=mock`: no plan can start, nothing
is sent, and the Billing page says so. **Start plan** (`startPlan`) creates
the Stripe customer once (on a test clock when `STRIPE_BILLING_INTERVAL=day`)
and opens Checkout in subscription mode. The Stripe webhook updates
`billing_accounts` from the plan Checkout, `customer.subscription.*` and
`invoice.*` events, never calling Stripe inside its transaction and ignoring
events older than the last one applied. `flushUsage` sends the pending
`usage_events` rows (one meter event per paid order, identifier = order id;
refunds cancel within 24 hours, else -1; no plan means `skipped`; 5 failed
tries mean `failed`). It runs after each Stripe webhook (`after()`) and on
each Billing page load. `/dashboard/billing` shows the plan, usage this
period, the upcoming and last invoice, a payment warning, recent usage and,
for the demo, **Advance demo clock**. The overview's usage card uses
`usageThisPeriod`.

## How quotes work (DW-10)

`src/lib/quotes/service.ts`. The assistant's `request_quote` tool calls
`createQuote`: lines from the tool or the buyer's bag, priced and checked by
the rules engine; a refusal returns the reason, a deal the rules allow goes
back to the bag (`not_needed`), and only one quote per chat waits at a time.
The buyer sees the quote card (number, status, pieces; no price until
approved). The seller works on `/dashboard/quotes` (list) and
`/dashboard/quotes/<id>`: `editQuote` (quantities, one discount, a private
note; the rules run again with the seller's approval, so stock and the floor
still apply), `approveQuote` (fresh check against the current catalogue and
stock; if prices changed, the new figures are saved and the seller approves
again; then the order and the Payment Link, made outside the transaction) and
`rejectQuote` (the seller's message or a neutral line, never the terms; the
assistant takes the chat back). If Stripe fails, the quote stays approved and
**Send payment link** retries with the same idempotency key. The buyer gets
the shop's `/pay/<code>` link, which redirects to the Payment Link; on
WhatsApp it is sent as a full address. The DW-11 webhook matches link
payments by `orders.stripe_payment_link_id` and marks the quote paid.
`expireQuotes` and `deactivateClosedLinks` run on the Quotes pages, after
each Stripe webhook and when the seller cancels a quote's order.

## How WhatsApp works (DW-13)

`src/lib/channels/whatsapp`: `handleWebhook` checks Meta's signature over the
raw body, stores each buyer message (skipping redelivered wamids), links the
sender's number to the customer (a verified identity) and answers 200; the
route (`src/app/api/webhooks/whatsapp`) runs the replies with `after()`.
`processWhatsApp` runs the same assistant as the website; `deliver` sends the
reply through the adapter (`WHATSAPP_MODE=mock` keeps an in-memory outbox and
shows a "WhatsApp mock" label on the inbox; `meta` calls the Cloud API).
Outside 24 hours, or when Meta refuses, the seller sees a "Not delivered"
note. `retryStaleRuns`, run after each webhook, answers messages whose reply
was lost (up to 3 tries). Seller replies from the inbox go out through
`sendText` (`src/server/whatsapp.ts` builds the context). Not yet: payment
confirmations on WhatsApp, and templates (G19).

## Running tests on this PC

- Vitest runs 2 workers (`vitest.config.mts`): more starve PGlite and setup
  times out. `pnpm test` takes about 3 minutes.
- `pnpm test:e2e` builds the app and runs `next start` on port 3100 (set
  `E2E_PORT` to use another; parallel sessions use 3110 and 3120) with a
  fresh PGlite database in the system temp folder. The first run takes a few
  minutes because of the production build.

## Open items for the owner

- Submit two WhatsApp templates in Meta early: "quote ready" and "payment received" (G19).
- Deployed on 10 Dec 2026 (see "Deployment"). Next: the Stripe webhook, the
  paid test order and the sandbox runs on the public URL.
- Never paste keys into chat; `.env` stays local.
- To try demo sign-in locally: add `DEMO_BUYER_PASSWORD` (10+ characters) to
  `D:\dealwise\.env`, then run `pnpm db:setup` from `D:\dealwise`.

## Parallel work and its rules

- DW-18 (0009), DW-19 (0010) and DW-14 (0011) were built ahead of order and
  are merged into `feat/dw-20-buyer-accounts`. DW-13 (no migration, PR #9) is
  merged too and fills DW-14's WhatsApp hook. DW-12 takes migration 0012
  and fills the usage hook; DW-10 takes 0013 and fills the quote hook.
  DW-17 takes 0014 and fills the last marked hook (the test-chat filter).
  DW-15 takes 0015. DW-16 (acceptance tests) is the last ticket.
- DW-18 used port 3100 and DW-14 used 3120; this session's browser tests use
  `E2E_PORT=3110`. A timed-out test is rerun once before counting it as failed.
- DW-18 changes `seedDemo` options; the agreed merged signature is
  `opts: { products?: "all" | "core"; buyerPassword?: string }`, keeping the
  `seedDemoBuyers` call.
- The docs currently describe the organiser sandbox as one shared account.
  `pnpm stripe:setup` creates one webhook endpoint in the shop account and
  prints its secret as `STRIPE_SHOP_WEBHOOK_SECRET`; for that shared endpoint,
  use the same signing secret for billing events. A separate billing account
  needs its own webhook endpoint before separate-account billing can work.
