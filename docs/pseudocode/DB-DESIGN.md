# Database design

Postgres through Drizzle. PGlite locally and in tests, Neon on Vercel. One
database serves every module. Every business table has `merchant_id`, and
every query filters on it. Money is integer cents. Times are `timestamptz`
in UTC. Each ticket adds its own migration `NNNN_dwNN_<change>` and never
edits an earlier one.

## Map

```
merchants ─┬─ sales_policies (1:1)            assistant_settings (1:1, DW-17)
           ├─ pim_attributes, pim_families ── products ─┬─ product_variants
           │                                             ├─ product_images
           │                                             └─ product_versions
           ├─ customers ─┬─ buyer_accounts (DW-20)
           │             └─ (orders, quotes, conversations point here)
           ├─ conversations ─┬─ messages ── message_translations (DW-14)
           │                 ├─ leads (1:1)
           │                 └─ agent_runs (DW-07)
           ├─ orders ── order_line_items        quotes ── quote_line_items (DW-10)
           ├─ stripe_events (DW-11)             usage_events (DW-11 outbox; DW-12 sender)
           ├─ billing_accounts (1:1, DW-12)     merchant_secrets (DW-15)
           ├─ rate_limits (DW-07)               search_synonyms (DW-19)
           └─ counters
```

## Tables that already exist (DW-01 to DW-06)

| Table | Key columns | Notes |
| --- | --- | --- |
| merchants | slug unique, name, country, base_currency, countries_served jsonb, shipping_policy, returns_policy, fictional | DW-06 renames the seed to Saffron Thread, IN, serving US, GB, CA, AU |
| sales_policies | merchant_id PK, max_auto_discount_bps, max_approval_discount_bps, min_bulk_qty, approval flags, quote_validity_days, transit_days | Database checks keep 0 ≤ auto ≤ approval ≤ 9000 |
| pim_attributes, pim_families, pim_family_attributes | | Product attribute definitions |
| products | sku, name, description, category, fabric, style, occasions, colours, currency, price, min_price, made_to_order, lead_time_days, active, attributes, completeness, version | `version` changes on content edits, not on stock edits |
| product_variants | sku, size, colour, stock | |
| product_images | content_type, bytes (bytea ≤ 2 MB), alt | Served by a safe image route |
| product_versions | product_id, version, snapshot, changes, actor, source | Order lines point at these |
| customers | email (lower-case), phone (E.164), country, type new/repeat/wholesale, preferences, notes, fictional | Unique (merchant, email) and (merchant, phone); NULLs allowed |
| orders | number, customer_id, status, currency, subtotal, discount_total, total, paid_at | Check: total = subtotal − discount_total |
| order_line_items | product_id, product_version, variant_id, sku, name, size, colour, quantity, unit_price, discount_bps, line_total | Copied at sale time |
| counters | (merchant, name) PK, value | Order and quote numbers |
| conversations | channel web/whatsapp, external_id, customer_id, status assistant/seller/closed, last_message_at | Unique (merchant, channel, external_id) |
| messages | seq identity, role buyer/assistant/seller/system, text, cards jsonb, channel_message_id | Unique (merchant, channel_message_id) skips redeliveries |
| leads | conversation_id unique, intent, stage, details jsonb, qualified_at | |

## Changes and new tables, by ticket

### DW-07 `0005_dw07_agent_runs`

**agent_runs**: one row per assistant turn. It gives one run at a time per
conversation, lets a lost WhatsApp run be retried, and counts AI use.

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid PK | |
| merchant_id, conversation_id | uuid FK | |
| trigger_seq | bigint | Last buyer message seq this run answers |
| status | enum pending/running/done/failed/skipped | |
| attempts | int default 0 | Retry at most 3 |
| mode | enum ai/scripted/canned | `canned` = cap reached, no AI call |
| tool_calls | jsonb | Tool names and argument keys only, no free text |
| input_tokens, output_tokens | int | |
| error_code | text | Never a message body |
| started_at, finished_at, created_at | timestamptz | |

Indexes: partial unique `(conversation_id) WHERE status = 'running'` (one run
at a time, G6). `(status, created_at)` to find stale runs.

**rate_limits**: fixed-window counters, because there's no Redis (G5).

| Column | Type | Notes |
| --- | --- | --- |
| key | text | e.g. `chat:visitor:<id>`, `chat:wa:<phone hash>`, `signin:<ip hash>:<email hash>`, `ai:merchant:<id>` |
| window_start | timestamptz | |
| count | int | |

PK `(key, window_start)`. Increment with `INSERT … ON CONFLICT DO UPDATE SET
count = count + 1 RETURNING count`. Delete windows older than a day on write.
Keys hash phones and emails (SHA-256 with `SESSION_SECRET`).

### DW-20 `0006_dw20_buyer_accounts`

**buyer_accounts**

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid PK | |
| merchant_id | uuid FK | |
| email | text, lower-case | Unique per merchant |
| password_hash | text | `scrypt$N$r$p$salt$hash`, all base64 |
| name | text | |
| customer_id | uuid FK customers | Always set; see G2 |
| session_version | int default 1 | Bumped on sign-out-everywhere or password change; the cookie carries it |
| fictional | bool | Seeded demo buyers |
| created_at, updated_at, last_sign_in_at | timestamptz | |

Unique `(merchant_id, email)`, unique `(customer_id)`.

### DW-09 `0007_dw09_checkout`

Changes to **orders**:

| Column | Type | Notes |
| --- | --- | --- |
| number | text, now nullable | Assigned when checkout starts, so abandoned carts don't use up order numbers (G8) |
| conversation_id | uuid FK, nullable | The cart's owner |
| buyer_account_id | uuid FK, nullable | Set when a signed-in buyer checks out |
| pay_code | text unique, nullable | 12 characters, base32, from a CSPRNG |
| pay_expires_at | timestamptz | created + quote_validity_days (G11) |
| stripe_checkout_session_id | text | The newest open session (G10) |
| stripe_payment_intent_id | text | |
| presentment_currency, presentment_total | text, int | What the buyer actually paid under Adaptive Pricing |
| ship_country | text | Country only; no address is stored |
| flags | text[] default '{}' | `oversold`, `double_payment`, `payment_failed_attempt` |

Indexes: unique `stripe_payment_intent_id` when set; partial unique
`(conversation_id) WHERE status = 'cart'` (one open cart per chat). Unique
`(merchant_id, number) WHERE number IS NOT NULL` replaces the old unique index.

### DW-11 `0008_dw11_stripe_events`

Add `refunded` to `order_status` (G13).

**stripe_events**: one row per Stripe event id, so a repeated delivery does
nothing.

| Column | Type | Notes |
| --- | --- | --- |
| id | text PK | Stripe `evt_…` |
| type | text | |
| account | enum shop/billing | Business domain; on the shared sandbox, classify by event type when both domains use one endpoint secret |
| object_id | text | e.g. the `cs_…` id |
| status | enum received/processed/ignored/failed | |
| error_code | text | |
| received_at, processed_at | timestamptz | |

The body isn't stored.

**usage_events**: a durable outbox written in the same transaction as the
paid/refunded order state. DW-12 adds the sender and billing-account setup.

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid PK | |
| merchant_id, order_id | uuid FK | |
| kind | enum order_paid/order_refunded | |
| identifier | text unique | `<order id>` or `<order id>:refund` |
| value | int | 1 or −1 |
| status | enum pending/sent/cancelled/skipped/failed | `skipped` = billing wasn't set up |
| attempts | int | |
| occurred_at, sent_at | timestamptz | |
| error_code | text | |

Unique `(order_id, kind)`.

### DW-12 `0009_dw12_billing`

**billing_accounts**: one per merchant.

| Column | Type | Notes |
| --- | --- | --- |
| merchant_id | uuid PK | |
| stripe_customer_id | text unique | |
| stripe_subscription_id, stripe_subscription_item_id | text | |
| subscription_status | text | Copied from Stripe: incomplete/active/past_due/canceled… |
| price_lookup_key | text | `dealwise_order_paid_day` in the demo |
| current_period_start, current_period_end | timestamptz | |
| test_clock_id | text, nullable | Demo only |
| last_invoice_id, last_invoice_status, last_invoice_total | text, text, int | |
| updated_at | timestamptz | |

### DW-10 `0010_dw10_quotes`

**quotes**

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid PK | |
| merchant_id, conversation_id, customer_id | uuid FK | customer nullable |
| number | text | `Q-1001`, unique per merchant |
| status | enum pending_approval/approved/rejected/sent/paid/expired/cancelled | |
| currency, subtotal, discount_total, total | | Same check as orders |
| requested_discount_bps | int | What the buyer asked for |
| flags | jsonb | custom, special_price, bulk_request, destination |
| reasons | jsonb | `RuleReason[]` from the latest evaluation |
| buyer_note | text ≤ 1000 | Customisation details |
| seller_note | text ≤ 1000 | Internal; never sent |
| valid_until | date | |
| order_id | uuid FK, nullable | Made on approval |
| stripe_payment_link_id, payment_link_url | text | |
| approved_at, rejected_at | timestamptz | |
| created_at, updated_at | timestamptz | |

**quote_line_items**: the same columns as order lines (`lineColumns()`)
plus `quote_id`.

Changes to **orders**: `quote_id` uuid FK nullable and
`stripe_payment_link_id` text, unique where not null.

### DW-14 `0012_dw14_inbox`

**message_translations**: `(message_id, lang)` PK, text, created_at.
Changes to **conversations**: `seller_read_seq` bigint (for unread counts)
and `last_buyer_message_at` (also used for WhatsApp's 24-hour window, G19).

### DW-13: no migration

It uses conversations, messages, customers and agent_runs as they are.

### DW-17 `0014_dw17_assistant_settings` (built; 0011 was taken by DW-14)

**assistant_settings**: merchant_id PK, tone enum (warm/formal/playful),
first_message ≤ 300 (empty means the default greeting), shop_notes ≤ 2000, seller_instructions ≤ 1000,
updated_at. Changes to **conversations**: `is_test` bool default false (G21).

### DW-15 `0015_dw15_merchant_secrets` (built; 0013 was taken by DW-10)

**merchant_secrets**: (merchant_id, kind) PK. `kind` is one of
stripe_secret_key, stripe_webhook_secret, whatsapp_access_token,
whatsapp_app_secret, whatsapp_phone_number_id, whatsapp_verify_token.
Columns: ciphertext bytea, iv bytea (12 bytes), auth_tag bytea, last4 text,
updated_at. AES-256-GCM with `SETTINGS_ENCRYPTION_KEY`; additional data
`<merchant_id>:<kind>`. Checks: iv 12 bytes, auth_tag 16 bytes, last4 at most
4 characters.

### DW-18 `0014_dw18_search_description`

Changes to **products**: `search_description` text ≤ 500, default ''.
Editing it bumps the version like any content edit.

### DW-19 `0015_dw19_synonyms`

**search_synonyms**: id, merchant_id, term (lower-case), expands_to text[],
unique (merchant_id, term).

## Invariants the tests check

1. An order's `total` always equals `subtotal − discount_total`, and both
   come only from `evaluateDeal`.
2. A conversation has at most one open cart and at most one running agent run.
3. `stripe_events.id` and `usage_events.identifier` are unique, so a replay
   changes nothing.
4. Stock never goes below zero. A paid order that couldn't take stock keeps
   `paid` and gains the `oversold` flag.
5. `customer_id` on a conversation is set only from a buyer session or a
   verified WhatsApp sender.
6. No table stores a full card, address, webhook body or plain-text key.
