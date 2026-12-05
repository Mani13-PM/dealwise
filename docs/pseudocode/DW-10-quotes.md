# DW-10: quotes, seller approval, Payment Links

Step 9 · branch `feat/dw-10-quotes-approval` · migration `0010_dw10_quotes`
· adds the `request_quote` tool to DW-07 · dashboard `/dashboard/quotes`.

**Goal.** Anything the rules say needs approval becomes a quote. The seller
edits, approves or rejects it. An approved quote becomes an order and a
Payment Link limited to one payment. A rejected quote's terms never reach the buyer.

## Quote states

```
pending_approval ──approve──▶ approved ──link posted──▶ sent ──paid (DW-11)──▶ paid
       │                                                  └── valid_until passed ──▶ expired
       └──reject──▶ rejected            buyer or seller cancels before payment ──▶ cancelled
```

## Pseudocode

```
ALGORITHM: createQuote(conv, {lines?, requestedPercent?, customNote?, bulk?})   // request_quote tool
  lines ← lines ?? current cart lines                     // "this, but 20 of them"
  resolve each line to a current snapshot and variant; unknown → error result
  decision ← evaluateDeal(policy, {lines, discountBps: requestedPercent×100, customerType,
                                   destinationCountry: lead.destination, neededBy: lead.neededBy,
                                   custom: customNote ≠ none, bulkRequest: bulk,
                                   specialPrice: asked for a lower price without a number})
  IF decision.outcome = refused THEN RETURN reason   // e.g. below minimum price, under MOQ
  TX {
    quote ← INSERT quotes(status pending_approval, number Q-…, conversation, customer,
             totals and lines from decision, reasons, requested_discount_bps, buyer_note,
             valid_until ← today + policy.quoteValidityDays)
    setLeadStage(conv, quoted)
    IF decision.handoff THEN conv.status ← seller          // unsupported destination
  }
  RETURN "Sent to the shop for approval. You'll hear back here." + quote card (status only, no price)

ALGORITHM: editQuote(quoteId, {lines, discountPercent, sellerNote})   // dashboard, status pending_approval only
  decision ← evaluateDeal(… sellerApproved: true …)       // approvals pass; stock and minimum price still apply
  show reasons live; save lines and totals from decision only

ALGORITHM: approveQuote(quoteId)
  TX {
    quote ← FOR UPDATE; IF status ≠ pending_approval THEN RAISE already_decided
    decision ← evaluateDeal(current snapshots, sellerApproved: true)   // fresh check
    IF decision.outcome ≠ allowed THEN RETURN reason                    // e.g. stock ran out
    order ← INSERT orders(status pending_payment, number ORD-…, quote_id, conversation, customer,
             lines and totals from decision, pay_expires_at ← quote.valid_until end of day)
    quote.status ← approved; quote.order_id ← order.id
  }
  link ← createPaymentLink(order)      // outside TX; on failure quote stays approved, "Retry link" button
  quote.status ← sent; store link id and url; order.stripe_payment_link_id ← link.id
  appendMessage(conv, assistant, "Your quote Q-1001 is approved: <total>.", card payment url)
  deliver on WhatsApp if that channel (DW-13; G19 if outside 24 h)

ALGORITHM: createPaymentLink(order)
  // Payment Links need Price objects: one Price per line, amount = line total (G9)
  prices ← FOR EACH line → prices.create({currency usd, unit_amount: line.line_total,
             product_data {name: "<name> · <size> · <colour> × <qty>", metadata {order_id}}})
  RETURN paymentLinks.create({
      line_items: prices → {price, quantity 1},
      restrictions: {completed_sessions: {limit: 1}},
      shipping_address_collection: {allowed_countries: countriesServed},
      shipping_options: [{shipping_rate: free delivery rate}],
      payment_intent_data: {metadata {order_id, merchant_id, quote_id}},       // G15
      metadata: {order_id, merchant_id, quote_id},
      after_completion: {type redirect, url APP_BASE_URL/pay/done?o=<pay_code>} },
      idempotencyKey "plink:" + order.id)

ALGORITHM: rejectQuote(quoteId, {messageToBuyer?})        // G18
  quote.status ← rejected (only from pending_approval)
  text ← messageToBuyer ?? "The shop can't offer that one. Here's what's available at the standard price."
  appendMessage(conv, assistant, text)                     // the quote's terms aren't shown
  setLeadStage(conv, qualified)
  conv.status ← assistant                                  // the assistant can carry on

ALGORITHM: expireQuotes(merchant)        // on the Quotes page load and on each DW-11 event
  FOR EACH quote with status sent AND valid_until < today
     paymentLinks.update(link, {active: false}); quote.status ← expired; order.status ← expired

AFTER PAID (in DW-11 markPaid): paymentLinks.update(link, {active: false}) after commit
```

## Edge cases

- The seller approves twice (two tabs) → the second gets `already_decided`.
- Stock runs out between the quote and approval → approval refused with the reason.
- The Payment Link API fails → the order exists, the quote is approved, and
  a retry button makes the link with the same idempotency key.
- The buyer pays an expired link → can't happen once it's deactivated. If it
  happens before the deactivation, the order is paid and the seller sees it.

## Tests (Stripe mocked)

1. 20 dresses at 10% → quote pending_approval; the buyer sees no price.
2. Under the bulk minimum → refused, no quote.
3. Approve → order pending_payment, Payment Link with limit 1 and the order
   id in metadata; line prices add up to the total.
4. Reject → status rejected; the chat gets the neutral message and no terms.
5. A rejected or pending quote never creates a link.
6. Approve after stock ran out → refused.
7. DW-11 payment through the link → order and quote paid, link deactivated.
8. Expiry → link deactivated, quote and order expired.

Complexity: O(lines) Stripe calls per approval (one Price per line, then
one link). Gaps: G9, G15, G18, G19.
