# Dealwise AI Assistant: architecture

Updated 5 Dec 2026. One Next.js app serves the shop website, the assistant,
the webhooks and the seller dashboard from one Postgres database. The
assistant can act only through backend modules, and every price passes the
rules engine.

## Stack

| Layer | Choice |
| --- | --- |
| App | Next.js 16 App Router, TypeScript, server actions, Node.js runtime for AI, Stripe and webhook routes |
| Database | Postgres through Drizzle ORM. PGlite (embedded) locally and in tests; Neon (pooled URL, `prepare: false`) on Vercel |
| AI | Anthropic SDK, Claude with tool use; or Gemini (Google Gen AI SDK) when only `GOOGLE_GENERATIVE_AI_API_KEY` is set. Scripted mode when no key is set |
| Payments | Stripe Node SDK: Checkout Sessions, Payment Links, webhooks, Billing meters |
| WhatsApp | Meta Cloud API through `fetch`, behind a mock/Meta adapter |
| Tests | Vitest (unit and integration on PGlite), Playwright for browser checks |
| Hosting | Vercel |

No vector database, queue, Redis or agent framework.

## Modules

| Module | Path | Ticket | Job |
| --- | --- | --- | --- |
| Money | `src/lib/money` | done | Integer cents, rounding half up in one place |
| Merchant | `src/lib/merchant` | DW-01 | Shop profile, policies, countries served |
| PIM | `src/lib/pim` | DW-01 to DW-03 | Products, variants, stock, versions, CSV, images, search |
| CRM | `src/lib/crm` | DW-04 | Customers, past orders, verified-identity matching |
| Rules | `src/lib/rules` | DW-05 | `evaluateDeal`: allowed, needs approval or refused |
| Conversations | `src/lib/conversations` | DW-06 | Conversations, messages, leads, duplicate skipping |
| Agent | `src/lib/agent` | DW-07 | Prompt, tool loop, tools, guardrails, scripted mode |
| Buyer accounts | `src/lib/buyers` | DW-20 | Sign up, sign in, buyer session |
| Settings | `src/lib/settings`, `src/lib/agent/settings.ts` | DW-15, DW-17 | Encrypted seller keys (DW-15); assistant tone, first message, notes and instructions (DW-17) |
| Commerce | `src/lib/commerce` | DW-09, DW-10 | Carts, quotes, orders, Stripe links |
| Payments | `src/lib/stripe` | DW-09 to DW-12 | Stripe client, webhook handler, usage meter |
| Channels | `src/lib/channels` | DW-08, DW-13 | Web chat and WhatsApp adapters |

## Request flows

**Web chat message.** Browser → `POST /api/chat` → load conversation (buyer
identity from the buyer session cookie, never from message text) → store
message → agent tool loop (capped at 8 tool calls) → stream reply → store
reply.

**WhatsApp message.** Meta → `POST /api/webhooks/whatsapp` → verify
`X-Hub-Signature-256` on the raw body → store the message, skipping a
duplicate message id → answer 200 at once → run the agent after the
response (`after()`), one run at a time per conversation → send the reply
through the Cloud API. Pending work is stored first, so a lost background
run can be retried.

**Checkout.** The agent calls `create_checkout(cart_id)` → the rules engine
checks the saved cart → code creates an order (pending payment) → the buyer
gets `/pay/<code>`, which creates a fresh Checkout Session each time it is
opened while the order is unpaid. The session uses the saved lines, USD,
free delivery, and an address form limited to the countries served.

Checkout Sessions use server-calculated `price_data` from frozen order lines,
re-run the rules engine and stock check before creating the session, and expire
any prior open session for that order first. We omit
`payment_method_types` so Stripe can use dynamic payment methods, enable
Adaptive Pricing, and include `integration_identifier` with an eight-letter
random suffix for flow tracking. See the
[Checkout Sessions create reference](https://docs.stripe.com/api/checkout/sessions/create).

**Quote.** `request_quote` → draft quote → seller approves in the dashboard
→ rules engine re-checks → Stripe Payment Link for the approved lines,
limited to one completed payment, deactivated once paid.

**Payment webhook.** Stripe → `POST /api/webhooks/stripe` → verify the
signature over the untouched request bytes → transactionally store the event,
update payment/order state, re-check stock, append the chat confirmation and
write the usage outbox row → acknowledge. Duplicate event ids are no-ops;
Stripe retries a failed transaction. DW-12 delivers the durable meter outbox,
and DW-13 handles WhatsApp delivery. Stripe requires raw-body signature
verification and recommends event-driven fulfillment rather than relying on a
success page ([webhook verification](https://docs.stripe.com/webhooks#verify-events),
[Checkout fulfillment](https://docs.stripe.com/checkout/fulfillment)).

The demo setup creates one endpoint in the shared organiser sandbox and one
signing secret. Re-running `stripe:setup` refreshes that endpoint's enabled
event list without rotating its signing secret. The event domain is inferred
from event type (and Checkout mode) when shop and billing flows share that
endpoint. A separate billing account requires its own endpoint and signing
secret; `stripe:setup` does not create that second endpoint yet.

## Identity

| Who | How they are identified |
| --- | --- |
| Seller | `DEMO_PASSWORD` and a signed, HTTP-only cookie for `/dashboard/*` |
| Website buyer | Email and password (hashed with Node's `scrypt`), separate signed cookie. Guests allowed |
| WhatsApp buyer | Sender number from the verified webhook |

A website sign-up never attaches to an existing customer's history. There's
no email verification in this build, so a sign-up with an email that already
belongs to a customer gets a new, empty customer record. The seeded demo
buyer accounts are linked to their customers by the seed.

## Two Stripe money flows

| Flow | Account | Objects |
| --- | --- | --- |
| Buyer pays seller | The seller's Stripe account | Checkout Sessions, Payment Links, webhook |
| Seller pays Dealwise | Dealwise's Stripe account | Checkout in subscription mode (sign-up, card saved), customer, metered price, meter events, billing webhooks |

In the demo both use the organisers' sandbox, which is an Indian account, and
the screen says so.

Why a meter and not a per-payment application fee: Stripe lets an Indian platform take an application fee only on domestic payments, not cross-border ones, so a fee deducted from each buyer payment isn't possible here. The fee is metered instead: one meter event when each buyer payment succeeds, invoiced to the seller.
The seller signs up through Checkout in subscription mode ($0 today, card
saved), and each period's usage is charged to that card. Stripe Billing sets
up the Indian e-mandate and sends the 24-hour pre-debit notice; charges above
INR 15,000 need the seller to authenticate, which at $0.50 an order means
roughly 360 orders a month. Billing webhooks (subscription created, updated
or deleted; invoice paid or failed) keep the seller's plan status in sync.

Production path for the seller's account: Stripe Connect with direct charges
and no application fee, which Stripe supports for Indian connected accounts
taking international payments. Until then, the seller's keys are stored
encrypted in settings (DW-15).
[Stripe India support for marketplaces](https://support.stripe.com/questions/stripe-india-support-for-marketplaces)

## Configuration

Environment variables are listed in `.env.example`. Keys live in the local
`.env` or in Vercel's project settings, never in the repository or chat.
`STRIPE_MODE=mock` and `WHATSAPP_MODE=mock` keep the app usable before keys
arrive; mock mode is labelled on screen and never used as a silent fallback.

## Usage meter settings

The `usage_events` outbox is created with DW-11 so the paid/refunded order
transaction can persist the meter intent atomically. DW-12 owns billing
account setup and outbox delivery.

A meter can't be changed after it is created (only its display name), so
these are fixed up front.
[Create a meter](https://docs.stripe.com/billing/subscriptions/usage-based/meters/create)

| Setting | Value | Why |
| --- | --- | --- |
| Event name | `dealwise_order_paid` | One event name per meter |
| Aggregation | Sum | Lets a refund be recorded as -1 |
| Event ingestion | Raw (default) | Each paid order is its own event; pre-aggregated would overwrite |
| Customer mapping | `stripe_customer_id` (default) | The seller's Dealwise customer |
| Value | `value` = 1 per paid order | |
| Identifier | The order id | Stripe drops a repeated event; also needed to cancel one |

Refunds: within 24 hours of the event, cancel it with a meter event
adjustment (by identifier); after that, send a `value` of -1. A refund on an
already finalised invoice is not corrected by Stripe.

## API decisions

- Gemini (11 Dec 2026, `src/lib/agent/gemini.ts`): the owner's deployment has a
  Gemini key and no Claude key, so `modelFromEnv` picks Claude when
  `ANTHROPIC_API_KEY` is set, otherwise Gemini when `GOOGLE_GENERATIVE_AI_API_KEY`
  (or `GEMINI_API_KEY`) is set, otherwise scripted mode. `geminiModel` implements
  the same `ModelClient`, so the tool loop, tools, guard and rules are unchanged;
  it only translates Anthropic messages and tool blocks to Gemini contents
  (`functionCall` / `functionResponse` parts, results in a `user` turn) and back.
  `@google/genai` 3.8: `models.generateContentStream` with `config.systemInstruction`,
  `config.tools[].functionDeclarations[]` using `parametersJsonSchema` (the tools'
  JSON schemas as they are), `maxOutputTokens: 2048`, `thinkingConfig.thinkingLevel:
  LOW` for `gemini-3*` models, `httpOptions: { timeout: 25000, retryOptions: {
  attempts: 2 } }` (the SDK default is 5 attempts with up to 60 s between them).
  Gemini 3 and later reject a request (400) unless each turn's first function call
  comes back with its `thoughtSignature`; the client remembers signatures by
  tool_use id and uses Google's documented `skip_thought_signature_validator` for a
  call it didn't receive itself. Finish reasons: `MAX_TOKENS` is `max_tokens`;
  `SAFETY`, `PROHIBITED_CONTENT`, `BLOCKLIST`, `SPII` and `RECITATION` are
  `refusal` (the safe fallback reply). Model: `GEMINI_MODEL`, default
  `gemini-3.8-flash` (stable on the models page, 11 Dec 2026). Search re-ranking
  (below) stays Claude-only, so with Gemini the search keeps its lexical order.
  Docs: [function calling](https://ai.google.dev/gemini-api/docs/generate-content/function-calling),
  [thought signatures](https://ai.google.dev/gemini-api/docs/generate-content/thought-signatures),
  [models](https://ai.google.dev/gemini-api/docs/models),
  [js-genai](https://github.com/googleapis/js-genai).
- Search re-ranking (DW-19, `src/lib/agent/rerank.ts`): `messages.parse`
  with `output_config: { effort: "low", format: zodOutputFormat(...) }` from
  `@anthropic-ai/sdk/helpers/zod` (structured outputs, SDK 1.17), no tools,
  `maxRetries: 0`, a 2.5 s client timeout and an abort signal from
  `smartSearch`. The model is `ANTHROPIC_MODEL` (default `claude-opus-5-5`).
  Any stop reason other than `end_turn`, a parse failure or a timeout falls
  back to the lexical order. No refusal fallback model is configured: the
  fallback is the lexical order.

- WhatsApp Cloud API (DW-13, `src/lib/channels/whatsapp`): messages are
  sent with `POST https://graph.facebook.com/<version>/<phone number id>/messages`.
  The version defaults to `v26.0`, the latest on Meta's
  [Graph API versions page](https://developers.facebook.com/docs/graph-api/changelog/versions/)
  (released 29 July 2026; see the
  [v26.0 announcement](https://developers.facebook.com/blog/post/2026/07/29/introducing-graph-api-v26-and-marketing-api-v26/));
  `WHATSAPP_GRAPH_VERSION` overrides it. Limits from Meta's
  [text](https://developers.facebook.com/docs/whatsapp/cloud-api/messages/text-messages/)
  and [image](https://developers.facebook.com/docs/whatsapp/cloud-api/messages/image-messages/)
  message docs: text up to 4096 characters; image captions up to 1024; images
  JPEG or PNG only, so other product images are sent as text. Inbound
  webhooks are verified with `X-Hub-Signature-256` (HMAC-SHA256 of the raw
  body with the app secret). Outside the 24-hour customer-service window
  nothing is sent until templates are approved (G19).

- Stripe Billing (DW-12, `src/lib/stripe/billing.ts` and
  `billing-gateway.ts`), on the pinned API version `2026-11-18.endive` (SDK
  23.2.0). Parameter shapes were taken from the SDK's types and Stripe's docs:
  - Usage: `billing.meterEvents.create({ event_name, payload: {
    stripe_customer_id, value }, identifier, timestamp })`. The identifier is
    the order id (the refund's is `<order id>:refund`); Stripe rejects a
    repeated identifier for at least 24 hours, and that answer is counted as
    sent. The timestamp must be within the past 35 days and at most 5 minutes
    ahead. [Meter events](https://docs.stripe.com/api/billing/meter-event),
    [v2 meter events](https://docs.stripe.com/api/v2/meter-events),
    [Recording usage](https://docs.stripe.com/billing/subscriptions/usage-based/recording-usage-api.md)
  - Refunds: within 24 hours, `billing.meterEventAdjustments.create({
    event_name, type: "cancel", cancel: { identifier } })`; after that a
    `value` of `-1`.
  - Sign-up: `customers.create` (idempotency key `cust:<merchant id>[:<clock>]`,
    `test_clock` for the demo), then `checkout.sessions.create` in
    `subscription` mode with the metered price and no quantity, plus
    `metadata` and `subscription_data.metadata` `{ merchant_id, purpose:
    "dealwise_plan" }`.
  - Demo clock: `testHelpers.testClocks.create({ frozen_time })` at the top
    of the hour (so a retry within the hour reuses it through its idempotency
    key), `.retrieve`, and `.advance({ frozen_time })` by a day and an hour,
    only when the status is `ready`. [Test your Billing integration](https://docs.stripe.com/billing/testing)
  - Upcoming invoice: `invoices.createPreview({ customer, subscription })`.
    On this API version the billing period is on the subscription item
    (`items.data[0].current_period_start` and `_end`), not the subscription.
  - The webhook makes no Stripe calls inside its transaction: unlike the
    pseudocode, the subscription is not retrieved on
    `checkout.session.completed`. The Checkout event links the subscription
    and marks the plan active; the `customer.subscription.*` events (which the
    endpoint receives anyway) fill in the item and period. Each event is
    applied only if it is not older than the last one applied
    (`subscription_event_at`, `invoice_event_at`).
  - Still to confirm in the sandbox (needs the owner's go-ahead): whether
    meter events stamped with a test clock's time are accepted and billed in
    the clock's period (G28); the exact v1 error code for a repeated
    identifier (the code matches `duplicate_meter_event` or a message naming
    the identifier); whether a period may total below zero (G13); and an
    Indian test card on a USD subscription (G17).

- Stripe Payment Links for approved quotes (DW-10, `src/lib/quotes/service.ts`
  and `src/lib/stripe/gateway.ts`), on the pinned API version
  `2026-11-18.endive` (SDK 23.2.0). Parameters were taken from the SDK's
  types (`resources/PaymentLinks.d.ts`) and Stripe's
  [Payment Links API](https://docs.stripe.com/api/payment-link/create):
  - `paymentLinks.create` with idempotency key `plink:<order id>`, so the
    "Send payment link" retry after a failure never makes a second link.
  - `line_items[]` use inline `price_data { currency, unit_amount,
    product_data { name } }` with `quantity: 1`: one line per order line,
    priced at our line total and named "<name> · <size> · <colour> × <qty>",
    so Stripe's total equals ours. This replaces the pseudocode's separate
    Price objects (G9): no extra API calls and no Prices left behind. Up to 20
    line items, matching the 20-line quote limit.
  - `restrictions.completed_sessions.limit: 1` (one payment per link),
    `shipping_address_collection.allowed_countries` from the shop's countries
    served, `shipping_options: [{ shipping_rate }]` with the free-delivery rate
    from `stripe:setup`, `after_completion { type: "redirect", redirect { url:
    <origin>/pay/<code>/thanks } }` and an `inactive_message`.
  - `metadata` and `payment_intent_data.metadata` are both `{ order_id,
    merchant_id, quote_id }`. Stripe copies a link's `metadata` to the
    Checkout Sessions it creates (G15).
  - The webhook matches a session to its order by `session.payment_link`
    (stored on the order as `stripe_payment_link_id`, unique), and refuses
    the match if the session's metadata names another order or shop. The
    link's first completed session is the expected one, so it isn't flagged
    as a double payment; it is stored as the order's Checkout Session.
  - Links are switched off with `paymentLinks.update(id, { active: false })`
    for paid, expired and cancelled quotes. This runs after each Stripe
    webhook (`after()`, best effort), on each Quotes page load and when the
    seller cancels the order; a failure is retried on the next run
    (`link_deactivated_at` stays empty). The one-payment restriction closes a
    link anyway, so this mostly matters for expiry.
  - The buyer is sent the shop's own `/pay/<code>` link, which redirects to
    the Payment Link while the quote is sent and the order is unpaid. Chat
    cards, WhatsApp and the thanks page work the same as for Checkout.
  - Mock mode (`FakeStripe`): link ids are `plink_mock_<random>`, because the
    database id is unique and a restarted mock server must not reuse one; the
    mock link URL is the thanks page.

- Seller keys (DW-15, `src/lib/settings/secrets.ts`, gap G22):
  - Stored in `merchant_secrets` with Node's `aes-256-gcm`: a fresh 12-byte
    IV per save, the 16-byte tag, and `<merchant id>:<kind>` as additional
    data, so a row copied to another shop or kind fails to decrypt.
    `SETTINGS_ENCRYPTION_KEY` is 32 random bytes in base64; a malformed value
    is an error, an unset one means keys can't be saved (the environment's
    keys still work). Key rotation is out of scope: after a change the
    Settings page asks the seller to re-enter each saved key.
  - A saved key wins over its environment variable
    (`STRIPE_SHOP_SECRET_KEY`, `STRIPE_SHOP_WEBHOOK_SECRET`, `WHATSAPP_*`);
    removing it falls back. `sellerEnv(db, merchantId)` returns the
    environment with the saved keys in place, and every Stripe shop and
    WhatsApp client is built from it (`shopCheckoutGateway`, `adapterFromEnv`
    and `whatsappConfigFromEnv` no longer default to `process.env`;
    `key-access.test.ts` scans `src` for direct reads). Dealwise's own
    billing key (`STRIPE_BILLING_*`) stays in the environment.
    `scripts/stripe-setup.ts` still reads the environment.
  - Test buttons: Stripe uses the SDK's `accounts.retrieveCurrent()`
    (`GET /v1/account`, the key's own account; SDK 23.2.0
    `resources/Accounts.js`) and shows only the country. WhatsApp reads the
    phone number node, `GET /<version>/<phone number id>?fields=display_phone_number`
    with the access token as a Bearer token; the response shape (`id`,
    `display_phone_number`) is in Meta's
    [business phone numbers](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers)
    page. Only a masked number or an HTTP status and Meta error code is
    shown; Stripe's and Meta's messages are dropped because they can echo
    the key. Both calls are tested against fakes only; the first real use
    is in the owner's sandbox run.

## API notes to check before coding

- Stripe API version of the organisers' sandbox, especially the invoice
  preview call used for the upcoming Dealwise invoice.
- Adaptive Pricing availability for the sandbox's country.
- Payment Link `restrictions.completed_sessions.limit` for one-time quote
  links: in the SDK types and used by DW-10; to confirm in the sandbox run.
- The WhatsApp test button's `GET /<phone number id>?fields=display_phone_number`
  (DW-15): Meta documents the response shape but the search found no page
  with that exact request; confirm with a real token.
