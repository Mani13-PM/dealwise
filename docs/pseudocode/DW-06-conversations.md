# DW-06: conversations, messages, leads

Step 1 · branch `feat/dw-06-conversations` · in progress (service and
migration `0004` written, not committed) · tables: conversations, messages,
leads.

**Goal.** Store every chat from both channels in order, skip redelivered
messages, keep a lead per conversation, and rename the demo shop.

## Pseudocode

```
ALGORITHM: getOrCreateConversation(merchantId, channel, externalId)
  INSERT conversations(merchantId, channel, externalId)
    ON CONFLICT (merchant, channel, external_id) DO NOTHING
  row ← SELECT by (merchant, channel, externalId)
  ensure a leads row exists (INSERT … ON CONFLICT (conversation_id) DO NOTHING)
  RETURN row

ALGORITHM: appendMessage(merchantId, conversationId, {role, text, cards, channelMessageId?})
  text ← trim(text); IF empty OR length > 4000 THEN RAISE invalid_message
  cards ← validate against MessageCard union; drop unknown types
  TX {
    inserted ← INSERT messages … ON CONFLICT (merchant, channel_message_id) DO NOTHING RETURNING *
    IF inserted is none THEN RETURN {duplicate: true}
    UPDATE conversations SET last_message_at = now()
      (+ last_buyer_message_at when role = buyer, from DW-14 on)
  }
  RETURN {duplicate: false, message: inserted}

ALGORITHM: listMessages(conversationId, limit = 30)
  RETURN last `limit` rows ORDER BY seq            // seq, not created_at, breaks ties

ALGORITHM: updateLead(conversationId, {intent?, details?})
  patch ← leadDetailsSchema.parse(details)         // budget in cents, ISO dates, ISO countries
  TX {
    lead ← SELECT … FOR UPDATE
    merged ← lead.details ⊕ patch                  // arrays replace, scalars overwrite, null clears
    stage ← lead.stage
    IF stage IN (new, qualifying) AND missingDetails(merged) is empty THEN
        stage ← qualified; qualified_at ← now()
    ELSE IF stage = new AND patch not empty THEN stage ← qualifying
    UPDATE leads
  }

ALGORITHM: linkCustomer(conversationId, customerId)
  // Callers: the buyer session (DW-20) or a verified WhatsApp sender (DW-13). Never chat text.
  UPDATE conversations SET customer_id

SEED CHANGE (demo):
  merchant ← {slug: "saffron-thread", name: "Saffron Thread", country: "IN",
              baseCurrency: "USD", countriesServed: [US, GB, CA, AU],
              shippingPolicy: "Free delivery to US, UK, Canada and Australia. Import duty, if any, is paid by the buyer on delivery."}
  keep the seller's saved sales policy on re-seed (upsert, don't overwrite)
```

`missingDetails` needs occasion or style, size, budget, neededBy and
destination. Quantity is needed only when intent is bulk_order.

## Edge cases

- The same WhatsApp message delivered twice → the second insert is a no-op.
- Web messages have no channel id (NULL), so they're never treated as duplicates.
- Re-seeding while customers exist keeps the conversations of customers who
  are kept.

## Tests (`describe("DW-06 …")`)

1. Messages come back in seq order even with equal timestamps.
2. A duplicate channel message id is skipped and reported as a duplicate.
3. Lead details merge; invalid details are rejected.
4. A lead becomes qualified when nothing is missing.
5. The seed creates Saffron Thread with country IN and four countries served,
   and keeps the seller's edited policy.

Complexity: every call is O(1) indexed lookups. `listMessages` is O(limit)
through `messages_conversation_seq`.
