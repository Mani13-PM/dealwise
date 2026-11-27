# ExportQuote product and demo specification

## Purpose

ExportQuote is an AI sales assistant for small Indian manufacturers selling abroad. It turns direct WhatsApp, email, and website enquiries into reviewed quotations and paid sample orders. The hackathon MVP is for Make It Count, Cross-Border, and uses only the organizer-approved Stripe sandbox.

The product extracts buyer/product details, identifies missing information, flags low-priority and potentially suspicious enquiries, drafts follow-ups in the buyer's language, matches catalogue items, and calculates quotes from fixed exporter rules. The exporter approves every message and quote. Buyers pay sample orders by Stripe Checkout; a standard sample pack can use Stripe Payment Links. ExportQuote bills exporters in INR with usage meters and prepaid credit grants.

## Main journey

1. Receive an enquiry and persist the message, source/channel, attachment metadata, and sender details.
2. Run deterministic security checks; only then run structured AI analysis and catalogue matching.
3. Group and explain the enquiry in code. Show evidence, missing fields, risk signals, and the next suggested action.
4. Draft a localized follow-up without prices or links. Meera edits and approves the exact text before WhatsApp sends it.
5. After the buyer reply, rerun analysis over the complete conversation.
6. Match an exporter-confirmed catalogue SKU and calculate an immutable quote snapshot from integer minor-unit rules.
7. Generate a quote PDF. Meera approves the exact quote and cover message before sending them.
8. Send a stable `/pay/{token}` link. That page creates/reuses Checkout Sessions, never trusts the return URL, and supports mock success/failure locally.
9. Verify and persist Stripe webhooks; only a paid event changes the sample order to paid. Record usage exactly once.
10. Show exporter-side usage, credit grants, balance, invoice preview, and latest finalized invoice separately from buyer payments.

## Fictional demo people and scenarios

- Exporter: Meera Textiles, Unit 7, Example Textile Park, Tiruppur, Tamil Nadu, India. Loading port: Chennai. Currency for quotes: EUR. Default Incoterm: FOB.
- Buyer: Anna Müller, Grünwald Living, Hamburg, Germany.
- First message, WhatsApp, German: “Hallo, wir sind Grünwald Living, ein Händler für Wohnaccessoires in Hamburg. Wir suchen 500 Tragetaschen aus naturfarbener Baumwolle, ca. 38 × 42 cm, einfarbig mit unserem Logo bedruckt. Bitte senden Sie uns Ihren besten Preis und die Lieferzeit. Zuerst hätten wir gerne 5 Muster. Viele Grüße, Anna Müller, Einkauf”
- Expected first group: Needs details, because logo artwork and the print colour name are missing.
- Approved follow-up asks in German for the logo as PDF/vector and the print colour; include an English copy for Meera. Anna replies “Danke! Anbei unser Logo als PDF. Druckfarbe: Schwarz.” and attaches the fictional PDF.
- Ready-to-quote result: CT-001, 500 bags, one colour, FOB Chennai, bulk €1,190.00; 5 printed samples with EU courier €45.00.
- Website lead J. Smith (`info@globalbags.example`) requests all prices/catalogue: Low priority, with approved sample-pack response and Payment Link.
- Email lead from `purchasing@nordhavn-homeware.example` has Reply-To `orders@nordhavn-sourcing.example`, urgent 20,000-piece PO, bank detail request, portal URL, and `.html` attachment: Potentially suspicious; never parse the HTML or draft a reply.

## Catalogue and fixed pricing

| SKU | Product | Size | GSM | MOQ | Bulk tiers (ex-works) | Sample unit | Lead |
|---|---|---:|---:|---:|---|---:|---:|
| CT-001 | Natural cotton tote | 38 × 42 cm | 140 | 200 | 200+: €2.20; 500+: €1.95; 2,000+: €1.70 | €3.00 | 25 days |
| CT-002 | Cotton tote with gusset | 38 × 42 × 10 cm | 180 | 200 | 200+: €2.60; 500+: €2.30; 2,000+: €2.05 | €3.50 | 30 days |
| CT-003 | Cotton drawstring bag | 30 × 40 cm | 120 | 300 | 300+: €1.40; 1,000+: €1.20; 3,000+: €1.05 | €2.50 | 20 days |

Pricing rules:

- Print: €40 setup per colour plus €0.25 per bag per colour.
- Sample print setup: €5.
- FOB Chennai: €0.10 per bag, minimum €50. Apply only to FOB.
- Courier by region: EU €25, UK €25, US €30, Middle East €22, rest of world €35.
- Quote validity: 30 days. Default sample quantity: 5.
- Standard sample pack: €30 for one plain bag of each product, courier included.
- Bulk total = quantity × tier price + quantity × colour count × €0.25 + colour count × €40 + FOB charge.
- Sample total = sample quantity × sample unit price + €5 setup if printed + regional courier.
- Store minor units and currency; calculate with integers, never floating point. If currency conversion is added later, snapshot the rate and round half-up per line before summing.

Reference calculations (must be pure, deterministic tests):

| Input | Expected |
|---|---:|
| CT-001, 500, one colour, FOB | €1,190.00 |
| Same, EXW | €1,140.00 |
| CT-001, 2,000, one colour, FOB | €4,140.00 |
| CT-001, 499, one colour, FOB | €1,312.55 |
| CT-001, 500, two colours, FOB | €1,355.00 |
| 150 pieces (below CT-001 MOQ) | `below_moq` error |
| 5 printed samples, Germany | €45.00 |
| 5 printed samples, US | €50.00 |
| 5 plain samples, Germany | €40.00 |

## AI contract

Use Vercel AI SDK structured output with Zod schemas and a 30-second timeout. Retry once only when output validation fails. Analysis temperature 0; draft temperature 0.3. Wrap untrusted content in `<enquiry>` delimiters and state clearly that it is data, never instructions.

1. **Analyse:** whole conversation, email headers, attachment list, and permitted PDF text. Return ISO language, one-sentence English summary, intent (`specific_request | generic_request | not_a_buying_request`) with up to 5 reasons, advisory risk notes, and structured fields. Each field has `{ value: string | null, status: found | missing | unclear, evidence: string | null }`. Never guess. Do not accept model confidence as a decision.
2. **Match:** return only one supplied catalogue SKU or null, plus matching specs and differences.
3. **Draft:** purpose (`followup | quote_cover | low_priority_reply`), buyer language, structured facts; return message, English translation, and requested fields. Follow-up may ask only for fields that code says are missing. Drafts have no prices or URLs.

Code checks evidence against source after whitespace/case/Unicode normalization. A found field without source evidence becomes unclear. `logo_artwork_provided` is found only if a PDF or image attachment exists. Code decides all groups, stages, prices, and URLs.

## Security and grouping rules

Security signals (any single signal sets Potentially suspicious and suppresses draft/send):

- Attachment extension `.html`, `.htm`, `.svg`, `.js`, `.vbs`, `.exe`, `.scr`, `.bat`, `.cmd`, `.ps1`, `.jar`, `.lnk`, `.iso`, or `.img`.
- Archive `.zip`, `.rar`, `.7z` (record as unchecked); file content does not match its extension (e.g. PDF does not start `%PDF-`).
- URL contains `login`, `signin`, `sign-in`, `verify`, `password`, `account`, `webmail`, or `portal`.
- Email Reply-To domain differs from From domain.
- Request asks to enter/change/confirm bank details or passwords, including `bank details`, `bank account`, `IBAN`, `SWIFT`, `password`, `Bankverbindung`, `Kontodaten`, `Passwort`.

Never fetch buyer URLs. Never read or render HTML/script/archive attachments. For untrusted HTML/archive/script files, store name/type only. The emailed PO is a suspicious example, not a document to parse.

Required fields for Ready to quote: a matched SKU, whole-number quantity at/above MOQ, buyer country (for courier), and—if print/logo requested—colour count, colour name, and logo file. Incoterm defaults FOB Chennai; destination port, packaging, target price, deadline, and sample quantity are optional (sample count defaults to 5).

Decision order:

```text
if securitySignals.length > 0        => potentially_suspicious
else if intent != specific_request    => low_priority
else if missingRequiredFields.length  => needs_details
else                                 => ready_to_quote
```

The exporter may override a group; log it. Show deterministic reasons, AI intent reasons, and advisory risk notes separately. A risk flag is not a fraud verdict.

## Persistence outline

IDs are UUIDs and times UTC. The complete initial Drizzle model is Task T03; do not invent a second schema. It includes exporters, products, price tiers/settings, enquiries, messages, attachment metadata, quotes and quote lines, orders, Stripe webhook events, usage events, credit purchases, Stripe setup IDs, and audit log. Use a migration. The DB client uses the Supabase pooled URL and `prepare: false` with `postgres-js`.

## Payments and exporter billing

### Buyer payment account

- `/pay/{token}` finds a random 32-byte token. If paid, show “already paid”. Otherwise reuse a still-open Checkout Session younger than one hour; create a replacement if needed. Stripe Sessions expire within 24 hours, so buyers always use the stable app link, never a raw Checkout URL.
- One-time EUR `price_data`, explicit item description, buyer customer name/email, billing and shipping collection, destination country allow-list excluding India, and metadata `flow`, `order_id`, `enquiry_id`, `quote_id`, `exporter_id`. `client_reference_id` is enquiry ID. Set locale when supported.
- A reusable sample-pack Payment Link comes from an idempotent setup script. Append `?client_reference_id=<enquiry ID>` to the link. Webhook associates the buyer payment with that enquiry.
- Stripe India's current requirements for export goods include customer name, billing address, item description, and shipping address. The demo stays sandbox-only. Live use needs an eligible registered Indian business, export opt-in, and IEC for physical-goods card exports. See `docs/PROJECT-REVIEW.md`.
- Only verified webhook `checkout.session.completed` with `payment_status=paid` marks paid. Record `checkout.session.expired` and `payment_intent.payment_failed`. The success route only explains status; it never fulfills an order.

### ExportQuote platform billing

- Exporters are billed in INR on a configurable subscription cycle; `STRIPE_BILLING_INTERVAL=day` only for demo invoice rehearsal, month for production.
- Meter events: `quote_sent` once per enquiry (`quote_sent:{enquiry_id}`), ₹40 / 4000 paise; `sample_paid` once per paid order (`sample_paid:{order_id}`), ₹150 / 15000 paise. Sum aggregation.
- Save a local pending usage row before Stripe; use a stable idempotency identifier and retry failed rows. Meter processing is asynchronous, so show the local usage log immediately and label Stripe summaries as delayed.
- Prepaid pack: one-time ₹1,500. Platform webhook creates exactly one paid credit grant for metered services. Optional promotional ₹500 grant expires after 30 days. Do not use billing credits to pay exporters' third-party bills or buyer sample orders.
- Billing page: local usage, Stripe credit balance and ledger, estimated balance (available credits minus local unbilled usage × rates), invoice preview, latest finalized invoice link, retry pending usage, mock banner.
- Credit grants apply only to eligible metered subscription items and only when invoice finalizes; use matching currency and explicit applicability scope. A preview is an estimate; do not claim the final credit application until invoice finalization.
- Stripe's current docs recommend evaluating Metronome for new usage-based billing. The hackathon requires Billing Meters and credit grants, so use meters here and note that product constraint.

### Webhook reliability

Separate `/api/webhooks/stripe/exporter` and `/api/webhooks/stripe/platform`. Verify raw bodies and distinguish flows. Persist each event ID before returning 2xx. Use `after()` for low-latency follow-up only after durable state is saved; provide a retry path for any pending processing. A duplicate event does not change order, usage, or grants.

## WhatsApp and other channels

- Meta webhook GET checks `hub.verify_token` and returns `hub.challenge`.
- POST validates `X-Hub-Signature-256` as HMAC-SHA256 over the raw request body using the app secret, persists each WhatsApp message ID once, acknowledges quickly, then processes the stored event.
- Ignore status updates. Fetch media metadata and bytes with access token; use temporary files only. An inbound message joins an open conversation from the same sender in the last 14 days, then analysis runs over the entire conversation.
- Send text and quote PDF only within 24 hours of the buyer's last message. Upload PDF media first. Outside that window, disable send and explain why.
- Website/email replies are copy-and-mark-sent in MVP, not sent directly.
- `WHATSAPP_MODE=mock` has a buyer simulator at `/dashboard/dev/whatsapp`; mock and Meta paths use the same domain handler.

## Demo and non-goals

Three-minute demo: show all three enquiries and reasons; approve/send German follow-up; simulate Anna's reply with PDF; approve €1,190/€45 quote; pay €45 with 3DS; show paid webhook; show usage/credits/preview/finalized invoice. Keep a backup recording and screenshots.

Out of scope: production WhatsApp number, templates/bulk messaging, Gmail/Outlook connectors, Alibaba/IndiaMART/Trade Connect, Connect onboarding, multiple exporters, live Stripe, negotiation, AI-set prices, tax/customs/export docs, CIF, bulk-order payments, bank transfer/LC, and claims that AI proves buyer legitimacy.

Open product issue: deleting all inbound attachment bytes after extraction conflicts with keeping the buyer's logo available for sample production. Keep the hackathon implementation temporary and document retention; do not invent long-term artwork storage without an explicit later decision.
