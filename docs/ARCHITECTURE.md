# Architecture decisions

## App and persistence

One Next.js App Router app on Node.js runtime. Server Route Handlers own integrations and business decisions; browser code renders data, posts edits, and redirects buyers. Supabase Postgres is the only database and Drizzle ORM owns migrations. Use Supabase's pooled connection string with `prepare: false` in `postgres-js`. Keep auth and data access in server-only modules. Do not add Redis, queues, microservices, or another backend.

## PIM boundary

The P0 catalogue lives inside ExportQuote as versioned fixture/CSV data, then Drizzle-managed product tables. The model holds only sales-quote fields: SKU, name, dimensions, material, GSM, MOQ, lead time, sample unit price, active status, price tiers, and pricing settings.

[UnoPIM](https://github.com/unopim/unopim) is a future external PIM reference and possible integration source. It is not a runtime dependency for this Next.js application. A future server-only `CatalogueProvider` adapter can consume an approved UnoPIM API response or CSV export and normalize it into the local quote snapshot. Quote calculation must continue from ExportQuote's stored snapshot, never from a live external catalogue call.

## Approval and AI boundary

AI produces structured, Zod-validated suggestions. Pure TypeScript functions determine security signals, required fields, enquiry group, pricing, order state, and links. Persist the exact approved text/quote before send; send services refuse draft/unapproved entities. Store quote input and line-item snapshots so catalogue edits cannot change an approved quote.

## Webhook boundary

Use Node.js Route Handlers and raw request bodies for signature verification. Insert the event/message ID before acknowledging; uniqueness handles duplicates. Persist work state before `after()` post-response processing. `after()` reduces latency but is not a durable queue, so failed or pending work must be visible and retryable. Do not hold webhook response open for AI, media downloads, WhatsApp send, or Stripe Billing meter submission.

## Stripe separation

Exporter sandbox handles buyer sample payments and sample-pack Payment Links. Platform sandbox handles ExportQuote exporter subscriptions, Billing meters, credit-pack Checkout, and credit grants. Never mix a buyer's sample payment with exporter usage or credit. Keep the Stripe SDK server-side, use test-mode keys only, and maintain separate webhook secrets even when one sandbox serves both flows.

## Mock interfaces

`STRIPE_MODE` and `WHATSAPP_MODE` are explicit. Mock and real paths enter the same payment/message domain handlers. A mock event is labeled `mock`; a real integration failure never silently becomes a successful mock event.

## Future database shape

T03 defines Drizzle tables. Stable identifiers and public API contracts are reviewed before implementation. Schema changes after T03 require approval per project instructions. Use UTC timestamps, UUID IDs, integer minor-unit money plus currency, JSON for structured extraction/evidence, and unique external event/message IDs.

## External references

- [Next.js Route Handlers](https://nextjs.org/docs/app/api-reference/file-conventions/route)
- [Stripe accept international payments from India](https://docs.stripe.com/india-accept-international-payments)
- [Stripe record usage](https://docs.stripe.com/billing/subscriptions/usage-based/recording-usage)
- [Stripe Billing credits](https://docs.stripe.com/billing/subscriptions/usage-based/billing-credits)
- [Meta WhatsApp Cloud API](https://developers.facebook.com/docs/whatsapp/cloud-api/get-started/)
- [Vercel AI SDK structured output](https://ai-sdk.dev/docs/ai-sdk-core/generating-structured-data)
