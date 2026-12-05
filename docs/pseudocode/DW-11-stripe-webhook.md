# DW-11: Stripe webhook and order states

Step 6 · branch `feat/dw-11-stripe-webhook` · migration
`0008_dw11_stripe_events` · route `POST /api/webhooks/stripe` (Node runtime).

**Goal.** The webhook is the only thing that marks an order paid. Each event
is handled once, stock is taken safely, and the buyer sees a confirmation in
the chat.

## Order states

```
cart ──startCheckout──▶ pending_payment ──paid──▶ paid ──full refund──▶ refunded
                         │   ▲                     
                         │   └── failed attempt (stays payable, flag shown)
                         └──── pay_expires_at passed ──▶ expired
seller cancels (dashboard) from cart or pending_payment ──▶ cancelled
```

## Pseudocode

```
ALGORITHM: POST /api/webhooks/stripe
  raw ← request body bytes (never parsed or transformed before verifying)
  sig ← header stripe-signature; missing → 400
  event, secretRole ← NONE
  FOR (secret, name) IN [(SHOP_WEBHOOK_SECRET, shop), (BILLING_WEBHOOK_SECRET, billing)]   // G14
      TRY event ← stripe.webhooks.constructEvent(raw, sig, secret); secretRole ← name; BREAK
  IF event is NONE THEN RETURN 400
  account ← event domain (billing for invoice/subscription events and subscription Checkout;
                          shop for buyer payment/refund events)
  inserted ← INSERT stripe_events(id, type, account, object_id, status received)
             ON CONFLICT (id) DO NOTHING
  IF NOT inserted THEN
      row ← existing; IF row.status IN (processed, ignored) THEN RETURN 200
      // a previous attempt failed half-way: process again (handlers are idempotent)
  TRY
      handled ← dispatch(event)                       // below
      UPDATE stripe_events SET status = handled ? processed : ignored, processed_at
      RETURN 200
  CATCH e
      UPDATE stripe_events SET status failed, error_code
      RETURN 500                                      // Stripe retries with backoff

ALGORITHM: dispatch(event)
  SWITCH event.type
    checkout.session.completed:
        IF session.mode = subscription THEN RETURN DW-12 onSubscriptionCheckout
        IF session.payment_status = paid THEN RETURN markPaid(session)
        RETURN false                                  // async method: wait for the next event
    checkout.session.async_payment_succeeded: RETURN markPaid(session)
    checkout.session.async_payment_failed:    RETURN noteFailedAttempt(session)
    checkout.session.expired:                 RETURN noteSessionExpired(session)
    payment_intent.payment_failed:            RETURN noteFailedAttempt(by metadata.order_id)
    charge.refunded:                          RETURN markRefunded(charge)          // G13
    customer.subscription.*, invoice.*:       RETURN false   // DW-12 adds handlers
    default:                                  RETURN false

ALGORITHM: findOrder(session)
  id ← session.client_reference_id ?? session.metadata.order_id
  IF id is none AND session.payment_link THEN id ← order by stripe_payment_link_id   // DW-10, G15
  RETURN order or NONE (log unknown_order, return ignored)

ALGORITHM: markPaid(session)
  TX {
    order ← findOrder(session) FOR UPDATE
    IF order.status IN (paid, refunded) THEN
        IF order.stripe_checkout_session_id ≠ session.id THEN add flag double_payment     // G10
        RETURN true
    // The session id was created server-side for this locked order. Adaptive Pricing
    // can change presentment currency and amount; do not compare that amount to
    // order.total. Record Stripe's actual presentment amount/currency below.
    FOR EACH line ORDER BY variant_id                                 // fixed order avoids deadlocks
        n ← UPDATE product_variants SET stock = stock − qty WHERE id = line.variant_id AND stock ≥ qty
        IF n = 0 THEN add flag oversold                                // G12
    UPDATE orders SET status paid, paid_at now, stripe_checkout_session_id = session.id,
        stripe_payment_intent_id, presentment_currency = session.currency,
        presentment_total = session.amount_total,
        ship_country = session.collected_information?.shipping_details?.address.country     // country only
    IF order.customer_id THEN promoteAfterPurchase(customer)
    setLeadStage(order.conversation_id, won)
    IF order.quote_id THEN quotes.status ← paid; deactivate the Payment Link after commit (DW-10)
    appendMessage(order.conversation_id, assistant,
        "Payment received for ORD-1001. We'll send it within N days.", card {payment: paid})
    INSERT usage_events(order_id, kind order_paid, identifier order.id, value 1, pending)
        ON CONFLICT DO NOTHING
  }
  // usage_events is a durable outbox; DW-12 owns delivery. The assistant message
  // is persisted here; DW-13 owns outbound WhatsApp delivery.
  RETURN true

ALGORITHM: noteFailedAttempt(session or intent)
  order ← findOrder; add flag payment_failed_attempt; status unchanged   // the buyer can retry on /pay

ALGORITHM: noteSessionExpired(session)
  // Nothing changes: /pay makes a new session. The order expires only via pay_expires_at (G11).
  RETURN true

ALGORITHM: markRefunded(charge)                       // G13; refunds are made in Stripe's dashboard
  IF charge.amount_refunded < charge.amount THEN RETURN false     // partial refunds: no state change
  order ← by stripe_payment_intent_id; IF status ≠ paid THEN RETURN true
  TX { status ← refunded; INSERT usage_events(kind order_refunded, identifier id:refund, value −1) }
  // Stock isn't put back automatically; the seller adjusts it.
```

## Edge cases

- Events can arrive out of order (expired after completed) → handlers check
  the current state and do nothing when it no longer applies.
- A payment for a session that was expired by `/pay` → Stripe doesn't let an
  expired session be paid; if a race still produces two payments, the second
  is flagged `double_payment` for the seller to refund.
- A crash after the insert but before processing → status `received` or
  `failed`; Stripe's retry processes it again.

## Tests (signed with a test secret; no network)

1. Bad signature → 400, nothing stored.
2. `completed` + paid → order paid, stock taken, lead won, a chat message,
   one usage row.
3. The same event again → 200, nothing changes.
4. Stock taken by someone else first → order paid with the `oversold` flag.
5. Adaptive Pricing: a verified, paid server-created session in GBP for a USD order
   marks it paid and records the GBP presentment amount without a false mismatch.
6. `expired` after `completed` → still paid.
7. Full refund → refunded and a −1 usage row; partial → nothing.
8. Unknown order id → `ignored`, 200.

Complexity: O(lines) per payment, inside one transaction. Gaps: G10, G12,
G13, G14, G15.
