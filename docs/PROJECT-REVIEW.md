# Hackathon fit and risk review

Updated 5 Dec 2026 for Dealwise AI Assistant. This replaces the 27 Nov
review of the earlier ExportQuote plan (EUR samples, INR platform billing,
email intake), which no longer applies.

## The event

Dealwise is a Cross-Border entry for Stripe's Make It Count hackathon.

- The Cross-Border track pairs with Stripe Checkout and Payment Links, so
  those are the demo's first proof. a usage-based Billing meter adds
  Stripe depth but must not delay the buyer payment journey.
  [Make It Count overview](https://luma.com/o6pn8l13)
- Judging calls out originality, depth of Stripe usage, a working demo and
  real-world applicability.
- Submission: a public repository, a one-page write-up and a working
  prototype; a short video is optional. Original work, organiser-approved
  Stripe test environments, synthetic data only. No production keys,
  personal data, real payments or confidential material anywhere.
  [Terms](https://www.theproductfolks.com/make-it-count-terms-and-conditions)
- Public listings disagree on the final cutoff. The registered event portal
  is the source of truth; record the exact time in the release checklist.

## Requirements check

| Requirement | How Dealwise meets it | Status |
| --- | --- | --- |
| Checkout | Cart orders pay on a Stripe Checkout Session (DW-09) | Planned |
| Payment Links | Each approved quote gets a one-payment Payment Link (DW-10) | Planned |
| Cross-border | Indian seller, buyers in US, UK, CA, AU; Adaptive Pricing shows local currency | Planned |
| Webhook | Signed, idempotent, drives order states (DW-11) | Planned |
| Billing depth | Seller signs up through Checkout (subscription mode); usage-based price on a meter, $0.50 per paid order; billing webhooks (DW-12) | Planned |
| Working demo | Public Vercel URL, web chat judges can use | Planned |
| Public repo, write-up | README for judges, one-page write-up (DW-16) | README drafted |
| Synthetic data | Fictional shop, products, buyers, `.example` emails | Done |

## Risks carried into the plan

1. **Indian accounts and international payments.** Stripe India's
   international payments are invite-only; an eligible registered business
   must opt in, and goods exports need the buyer's name, billing address,
   shipping address and an item description (plus IEC for card networks).
   Checkout collects the address fields; product names are the description.
   The demo runs in the organisers' sandbox only. The write-up names the
   production path. [Stripe India](https://docs.stripe.com/india-accept-international-payments)
2. **Adaptive Pricing depends on the account.** It needs the price currency
   (USD) to be a settlement currency for the account and, for Indian
   accounts, international payments enabled. If the sandbox does not offer
   it, buyers pay in USD and the write-up says so.
   [Adaptive Pricing](https://docs.stripe.com/payments/currencies/localize-prices/adaptive-pricing)
3. **Usage totals lag.** Meter aggregates and invoice previews can take time
   to update. Show Dealwise's own usage count immediately and label Stripe's
   preview as delayed. Use a daily billing interval in the demo so a real
   invoice exists, monthly in production.
   [Recording usage](https://docs.stripe.com/billing/subscriptions/usage-based/recording-usage)
4. **How Dealwise charges an Indian seller.** The organisers' sandbox is an
   Indian account. Stripe lets Indian platforms take application fees only
   on domestic payments; cross-border payments with an application fee are
   not supported, and neither are separate charges and transfers. So a fee
   taken out of each buyer payment isn't possible. Instead, a meter event is
   recorded the moment each buyer payment succeeds, and Stripe bills the
   seller. The seller signs up through Checkout in subscription mode and the
   usage is charged to the saved card. Stripe Billing handles India's
   e-mandate rules for recurring card charges (a 24-hour pre-debit notice,
   and extra authentication above INR 15,000, about 360 orders a month at
   $0.50). This
   usage charge is a domestic Indian payment; the cross-border proof is the buyer
   payment flow. Production path for sellers: Connect with direct charges and
   no application fee.
   [Stripe India marketplaces](https://support.stripe.com/questions/stripe-india-support-for-marketplaces),
   [RBI e-mandates](https://support.stripe.com/questions/rbi-regulations-context-and-faqs)
5. **`after()` is not a queue.** Store the verified webhook or message and
   the pending work before answering; use `after()` only to start the work,
   and keep a retry path for rows still pending.
6. **Judges cannot message the WhatsApp test number**, which reaches only up
   to 5 phones verified by us. The website chat is the judges' surface;
   WhatsApp is shown in the video.
7. **Meta's business API terms (2026)** bar general-purpose AI chatbots. A
   shop assistant that stays on topic is the allowed case, which the
   assistant prompt enforces.
8. **Public URL cost.** Anyone can send chat messages to the hosted demo.
   Per-browser and daily caps limit AI spend.
9. **Duties and taxes.** Delivery is free; any import duty is paid by the
   buyer on delivery and the policy says so. The app gives no customs or tax
   advice. Stripe Tax is listed as a next step.

## Prior art checked (27 Nov)

No public repository matched the full flow (catalogue-grounded sales chat,
rules-checked pricing, seller approval, Stripe Checkout and Payment Links,
usage billing). Stripe's
[subscription use cases sample](https://github.com/stripe-samples/subscription-use-cases)
is a useful reference for the billing setup.
