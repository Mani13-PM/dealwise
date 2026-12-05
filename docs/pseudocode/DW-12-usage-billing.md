# DW-12: seller sign-up and the $0.50 usage meter

Step 8 · branch `feat/dw-12-usage-billing` · migration `0009_dw12_billing` ·
module `src/lib/stripe/billing` · dashboard page `/dashboard/billing`.

**Goal.** The seller starts a Dealwise plan through Stripe Checkout
(subscription mode, $0 today, card saved). Each paid buyer order sends one
meter event. A test clock shows a real invoice in the demo.

The sandbox objects already exist: meter `dealwise_order_paid`, product
`dealwise_usage` and price lookup key `dealwise_order_paid_day`.

## Pseudocode

```
ALGORITHM: startPlan(merchant)                         // "Start plan" button on Billing
  acct ← billing_accounts row
  IF acct.subscription_status IN (active, trialing, past_due) THEN RETURN "already on a plan"
  IF acct is none OR acct.stripe_customer_id is none THEN
      clock ← IF STRIPE_BILLING_INTERVAL = day THEN testClocks.create(frozen_time now) ELSE none
      customer ← customers.create({name: merchant.name, email: merchant.contactEmail,
                                   metadata {merchant_id}, test_clock: clock?.id},
                                   idempotencyKey "cust:" + merchant.id)
      UPSERT billing_accounts(stripe_customer_id, test_clock_id)
  price ← prices.list(lookup_keys [dealwise_order_paid_day]) → first
  session ← checkout.sessions.create({mode: subscription, customer,
      line_items: [{price: price.id}],                 // metered: no quantity
      client_reference_id: merchant.id, metadata {merchant_id, purpose: dealwise_plan},
      success_url: APP_BASE_URL/dashboard/billing?started=1, cancel_url: APP_BASE_URL/dashboard/billing})
  REDIRECT session.url

ALGORITHM: onSubscriptionCheckout(session)            // called from DW-11 dispatch
  IF session.metadata.purpose ≠ dealwise_plan THEN RETURN false
  sub ← subscriptions.retrieve(session.subscription)
  UPDATE billing_accounts SET subscription id, item id (sub.items[0]), status, period start and end
  AFTER_RESPONSE flushUsage(merchant)

ALGORITHM: onSubscriptionEvent(customer.subscription.created | updated | deleted)
  acct ← by stripe_customer_id; none → ignored
  UPDATE status, period start and end (deleted → canceled)

ALGORITHM: onInvoiceEvent(invoice.paid | invoice.payment_failed | invoice.finalized)
  UPDATE billing_accounts SET last_invoice_id, status, total
  payment_failed → the dashboard shows "Update your card" (link to the Stripe customer portal: out of scope; the text says so)

ALGORITHM: flushUsage(merchantId)                     // after each paid order, and on Billing page load
  acct ← billing_accounts
  rows ← usage_events WHERE status = pending ORDER BY occurred_at LIMIT 50 FOR UPDATE SKIP LOCKED
  FOR EACH row
    IF acct is none OR acct.subscription_status ∉ (active, trialing, past_due) THEN
        status ← skipped; CONTINUE                    // G20: usage before a plan isn't billed
    IF row.kind = order_paid THEN
        TRY billing.meterEvents.create({event_name: dealwise_order_paid,
               payload: {stripe_customer_id: acct.stripe_customer_id, value: "1"},
               identifier: row.identifier,
               timestamp: acct.test_clock_id ? clock.frozen_time : unix(row.occurred_at)})   // G28
    ELSE  // order_refunded, G13
        original ← usage row (order, order_paid)
        IF original.status = skipped THEN status ← skipped; CONTINUE
        IF original.sent_at > now − 24 h THEN
            billing.meterEventAdjustments.create({event_name, type: cancel,
                  cancel: {identifier: original.identifier}}); original.status ← cancelled
        ELSE
            meterEvents.create({… value: "-1", identifier: row.identifier})
    ON success: status ← sent, sent_at ← now
    ON error: attempts += 1; error_code; IF attempts ≥ 5 THEN status ← failed
    // A duplicate-identifier error from Stripe counts as success.

ALGORITHM: advanceDemoClock()                         // Billing page button, demo only
  acct ← billing account with test_clock_id; none → hidden button
  clock ← testClocks.retrieve; IF status ≠ ready THEN RETURN "still advancing"
  testClocks.advance(clock, frozen_time + 1 day + 1 hour)
  // Stripe makes the invoice → invoice.* webhooks update the page

ALGORITHM: billingView(merchant)
  usageThisPeriod ← COUNT usage_events sent this period (local, instant)
                   − refunds sent this period
  upcoming ← invoices.createPreview({customer, subscription})   // check the API version (ARCHITECTURE)
  RETURN {plan status, usage count, upcoming amount, last invoice, notes:
          "Stripe's meter totals can lag by a few minutes"}
```

## Edge cases

- A paid order before the seller started a plan → `skipped`, shown as
  "not billed (no plan yet)".
- The meter call fails → stays pending; the next flush retries.
- A refund on an invoice that's already finalised → −1 lands in the next
  period. Whether Stripe allows a negative period total is to be checked (G13).
- An Indian card for a USD subscription → to be confirmed in the sandbox (G17).

## Tests (Stripe mocked)

1. `startPlan` creates the customer once (idempotency key) and a
   subscription-mode session with the metered price.
2. Subscription checkout webhook → plan active, ids saved.
3. A paid order with an active plan → one meter event with identifier = order id.
4. The same order paid twice (event replay) → still one meter event.
5. No plan → usage row skipped, no Stripe call.
6. Refund within 24 h → cancel adjustment; after 24 h → value −1.
7. `invoice.payment_failed` → dashboard shows the warning.
8. Manual sandbox run (recorded in TEST-PLAN.md): start the plan with a test
   card, pay two orders, advance the clock, see a $1.00 invoice.

Complexity: one Stripe call per usage row, at most 50 per flush. Gaps: G13,
G17, G20, G28.
