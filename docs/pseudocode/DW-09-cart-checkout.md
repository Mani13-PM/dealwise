# DW-09: cart and Stripe Checkout

Step 5 · branch `feat/dw-09-cart-checkout` · migration `0007_dw09_checkout`
· modules `src/lib/commerce`, `src/lib/stripe` · adds the cart tools to DW-07.

**Goal.** A cart priced only by the rules engine, a `/pay/<code>` link that
opens a fresh Stripe Checkout Session, free delivery limited to the countries
served, and the `pnpm stripe:setup` script.

## Pseudocode: cart

```
ALGORITHM: getOrCreateCart(conv)
  INSERT orders(status cart, conversation_id, currency USD, number NULL)
    ON CONFLICT (conversation_id) WHERE status = 'cart' DO NOTHING
  RETURN the cart for this conversation

ALGORITHM: addToCart(conv, sku, size, colour, quantity)
  TX {
    cart ← getOrCreateCart(conv) FOR UPDATE
    snap ← getQuoteSnapshot(sku); variant ← snap variant matching size and colour
    IF none THEN RETURN refused(not_found)
    lines ← current lines; merge with the same variant (add quantities)
    decision ← evaluateDeal(policy, {lines, customerType, today, discount: cart discount})
    IF decision.outcome = refused THEN RETURN decision.primaryReason   // nothing saved
    IF decision.outcome = needs_approval THEN
        save nothing; RETURN "needs approval" + suggest request_quote
    writeCart(cart, decision)
  }
  RETURN cart card

ALGORITHM: writeCart(cart, decision)
  DELETE the cart's lines; INSERT decision.lines (snapshot fields, product_version)
  UPDATE orders SET subtotal, discount_total, total from decision

ALGORITHM: setCartDiscount(conv, percent)           // the assistant's apply_discount tool (G3)
  bps ← percent × 100
  decision ← evaluateDeal(… discountBps = bps on every line …)
  IF outcome = allowed THEN writeCart; RETURN applied
  IF outcome = needs_approval THEN RETURN "above automatic limit" → assistant offers request_quote
  RETURN refused reason

removeFromCart / setQuantity: same pattern, re-evaluated every time.
```

## Pseudocode: checkout

```
ALGORITHM: startCheckout(conv, buyer?)
  TX {
    cart ← cart FOR UPDATE; IF no lines THEN RAISE empty_cart
    decision ← evaluateDeal(current snapshots for the cart lines)  // prices may have changed
    IF decision.outcome ≠ allowed THEN RETURN reason
    writeCart(cart, decision)
    UPDATE orders SET status pending_payment,
        number ← nextCounter("order") formatted ORD-1001,
        pay_code ← randomBase32(12), pay_expires_at ← now + policy.quoteValidityDays,
        customer_id ← conv.customerId, buyer_account_id ← buyer?.id
  }
  RETURN APP_BASE_URL + "/pay/" + pay_code                     // shown as a payment card

ALGORITHM: GET /pay/[code]
  order ← by pay_code; none → 404
  IF order.status = paid THEN show "Already paid" page
  IF order.status IN (cancelled, expired, refunded) THEN show "This link has expired" page
  IF now > pay_expires_at THEN mark expired; show expired page                         // G11
  // Re-check stock only; prices are frozen at checkout start.
  FOR EACH line: variant.stock ≥ quantity, else show "Item no longer available" + "chat with us"
  IF order.stripe_checkout_session_id THEN
      TRY stripe.checkout.sessions.expire(old id)                // G10: only one payable session
      ON error "already complete" → wait for the webhook; show "Payment is being confirmed"
  session ← stripe.checkout.sessions.create({
      mode: payment, currency: usd,
      line_items: FOR EACH line → {quantity 1, price_data {currency usd,
           unit_amount: line.line_total,                          // G9: exact cents
           product_data {name: "<name> · <size> · <colour> × <qty>"}}},
      shipping_address_collection: {allowed_countries: merchant.countriesServed},
      shipping_options: [{shipping_rate: STRIPE free-delivery rate id}],   // from stripe:setup
      customer_email: buyer?.email,
      client_reference_id: order.id,
      metadata: {order_id, merchant_id},
      payment_intent_data: {metadata: {order_id, merchant_id}},
      success_url: APP_BASE_URL/pay/<code>/thanks?session_id={CHECKOUT_SESSION_ID},
      cancel_url: APP_BASE_URL/bag,
      expires_at: now + 30 minutes }, idempotencyKey: order.id + ":" + attemptCounter)
  UPDATE orders SET stripe_checkout_session_id = session.id
  REDIRECT 303 to session.url

ALGORITHM: /pay/[code]/thanks
  show "Thank you, we're confirming your payment"; poll order status every 3 s up to 30 s
  // The webhook is the only thing that marks the order paid.

STRIPE CLIENT:
  IF STRIPE_MODE = mock THEN use FakeStripe (records calls, returns fixed ids and URLs)
  ELSE new Stripe(STRIPE_SHOP_SECRET_KEY, pinned apiVersion)
```

## Pseudocode: `pnpm stripe:setup` (idempotent)

```
FOR EACH object, find it first and create only if missing:
  meter      → list active meters, match event_name dealwise_order_paid          (exists)
  product    → GET products/dealwise_usage                                       (exists)
  price      → prices.list(lookup_keys [dealwise_order_paid_day])               (exists)
  shipping   → shippingRates.list(active), match metadata.dealwise = free_delivery
               else create {display_name "Free delivery", fixed_amount 0 usd,
               delivery_estimate 7–21 business days}
  webhook    → only if APP_BASE_URL is https and not localhost:
               webhookEndpoints.list, match url APP_BASE_URL/api/webhooks/stripe
               else create with the events in DW-11 + DW-12; print "add the signing secret to .env"
PRINT ids (never keys). Refuse to run with a live key (sk_live_).
```

## Edge cases

- The price changes between add-to-cart and checkout → `startCheckout`
  re-prices from the current snapshot, and the assistant shows the new total.
- The buyer opens `/pay` twice in two tabs → the first session is expired
  before the second is made (G10).
- An empty cart, or one needing approval → no link is made.

## Tests (Stripe mocked)

1. `add_to_cart` saves lines at the engine's prices; a needs-approval change
   saves nothing.
2. 5% auto discount applied; 6% suggests a quote; 31% is refused.
3. Out of stock or insufficient stock is refused.
4. `startCheckout` sets pending_payment, an order number and a pay code.
5. `/pay` builds the session from saved lines only: line amounts add up to
   `order.total`; allowed countries = countries served; free shipping rate;
   metadata has the order id.
6. Opening `/pay` again expires the earlier session first.
7. A paid or expired order's `/pay` makes no session.
8. `stripe:setup` run twice creates nothing the second time (mock).

Complexity: O(lines) per cart change. One Stripe call per `/pay` open, two
when an older session must be expired. Gaps: G3, G8, G9, G10, G11, G27.
