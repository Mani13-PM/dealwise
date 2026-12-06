# Dealwise AI Assistant: product spec

Short version of the PRD, updated 5 Dec 2026. Where this file and an older
document disagree, this file and [TICKETS.md](TICKETS.md) win. The repository
is `dealwise` (it began as ExportQuote); the product is Dealwise AI Assistant.

## What it is

Dealwise is an AI sales assistant for small Indian fashion sellers who sell
abroad. It answers buyers on the shop's website and on WhatsApp, finds real
products in the seller's catalogue, builds a cart or a quote that code prices
and checks against the seller's rules, and gets the order paid through Stripe.
The seller pays Dealwise $0.50 for each paid order.

**The problem.** A boutique in India gets enquiries from buyers in the US,
UK, Canada and Australia while the owner is asleep. Replies come hours late,
and prices, stock and discounts are answered from memory. Sales are lost or
promises are made that the shop cannot keep.

**The demo shop.** Saffron Thread, a fictional boutique in Jaipur, India,
selling Indian occasion wear in USD to the US, UK, Canada and Australia. It is
labelled fictional on screen. The real inspiration is an interview with an
Indian boutique owner with US clients; she is not presented as a customer.

## Decisions in force

| Topic | Decision |
| --- | --- |
| Seller | Indian (fictional Saffron Thread, Jaipur). Base currency USD. |
| Buyers | US, UK, Canada, Australia (the seller can change the list). |
| Channels | Website chat and WhatsApp (Meta test number). Instagram later. |
| Buyer accounts | Buyers can sign in on the website with email and password. Signed-in buyers are recognised; guests can still chat and buy. |
| Shipping | Free delivery to every country served. Delivery estimate is lead time plus transit days. Any import duty is paid by the buyer on delivery and the policy says so. |
| Discounts | Configurable by the seller on the Sales rules page. Demo defaults: up to 5% automatic, up to 30% with seller approval, refused above that, bulk from 10 pieces. |
| Repeat and wholesale buyers | The assistant never sends them a final discounted price; it drafts a quote for approval. |
| Payments | Stripe Checkout for carts, a Stripe Payment Link for each approved quote, Adaptive Pricing so buyers can pay in their own currency, one verified webhook. |
| Dealwise revenue | Usage-based: $0.50 per paid order, counted by a Stripe Billing meter the moment the buyer's payment succeeds. The seller signs up through Stripe Checkout (subscription mode, $0 upfront, card saved), and usage is charged to that card each period (daily in the demo, monthly in production). Webhooks keep the app in sync. No credit grant. Stripe lets an Indian platform take an application fee only on domestic payments, not cross-border ones, so a fee deducted from each buyer payment isn't possible here. |
| Hosting | Vercel with Neon Postgres. Product images are stored in Postgres. |
| AI | Claude through the Anthropic SDK. A labelled scripted mode runs the demo if no AI key is set. |

## The three demo journeys

1. **New buyer, direct purchase (website).** A buyer in New York asks for an
   outfit for a wedding under $250. The assistant asks only for missing
   details (size, date needed), shows 2 or 3 real products with reasons, and
   adds the chosen size to the cart. The buyer pays on Stripe Checkout with a
   test card. The webhook marks the order paid on the dashboard and in the
   chat.
2. **Bulk quote.** A buyer asks for 20 dresses at a better price. The
   assistant collects quantity, colours, country and date, and the rules
   engine turns it into a draft quote. The seller edits, approves or rejects
   it. An approved quote goes out as a Payment Link limited to one payment.
   A rejected quote never reaches the buyer.
3. **Repeat buyer.** A returning buyer signs in on the website (or writes
   from her known WhatsApp number). The assistant greets her by name, uses
   her saved size and colours, and turns a request for a better price into a
   quote for the seller instead of answering it.

Behind all three, each paid order adds one $0.50 unit to the seller's
Dealwise invoice.

## What the buyer gets

- A small shop website: home, category, product and bag pages, and a sign-in
  page. Prices in USD; Stripe shows local currency where available.
- A chat widget on every page, and the same assistant on WhatsApp.
- Answers from catalogue facts only. Unknown products are admitted, not
  invented.
- Replies in the buyer's language (English, Hindi, Hinglish).
- A person on request: the chat is handed to the seller.

## What the seller gets

One password-protected dashboard:

| Screen | Purpose |
| --- | --- |
| Overview | Leads, open quotes, paid orders, revenue, Dealwise usage |
| Inbox | Every chat from both channels, lead summary, customer context, take over and hand back |
| Quotes | Edit, approve or reject; approved quotes get a Payment Link |
| Orders | Pending, paid, failed, cancelled, with the Stripe reference |
| Catalogue | Products, variants, stock, lead times, images, CSV import and export |
| Customers | Profile, type, preferences, past orders and chats, notes |
| Sales rules | Discount limits, bulk quantity, countries served, transit days |
| Billing | Dealwise plan, usage this month, upcoming invoice |

## Rules the assistant cannot break

The AI talks; code decides money. These are enforced in code and tested:

- Product facts come only from the catalogue.
- No tool accepts a price. Totals are calculated by the backend.
- Every cart and quote passes the rules engine when proposed, when approved
  and again just before the Stripe link is made.
- Out-of-stock variants are never offered.
- Customer history is shown only for a verified identity: the signed-in
  website account or the WhatsApp sender number. Nothing typed in chat links
  a buyer to a customer record.
- Buyer messages are untrusted; tests cover prompt-injection attempts.
- Phone numbers are masked to the last 4 digits. Message bodies, addresses
  and webhook payloads are not logged.

## Out of scope for the hackathon

Instagram and email channels, Stripe Connect onboarding (the seller's keys
are stored encrypted in settings for the demo), Stripe Tax, shipping labels,
refunds beyond Stripe's own dashboard.

In scope but built after the core journey: the assistant setup page, the
50-product catalogue with smart search, inbox translation and the full
dashboard.

## Data

All products, customers, phone numbers and emails are fictional
(`.example` domains, reserved phone ranges). Product images are generated
illustrations. The demo uses only the organisers' Stripe sandbox.
