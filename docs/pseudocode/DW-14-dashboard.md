# DW-14: seller dashboard (inbox, take over, overview, translation)

Step 12 · branch `feat/dw-14-dashboard` · migration `0012_dw14_inbox` ·
routes under `/dashboard` (seller session required).

**Goal.** One inbox for both channels, with take over and hand back, an
overview, an orders list, quote approval that works on a phone, and English
translations of buyer messages.

This ticket follows DW-10, DW-12, DW-13 and DW-17: it consumes quotes,
usage data, WhatsApp seller replies, and the test-conversation flag.

## Pseudocode

```
ALGORITHM: inboxList(merchant, filter)               // filter: all, needs reply, handed off, test
  rows ← conversations (is_test false unless filter = test; is_test arrives in DW-17) ORDER BY last_message_at DESC LIMIT 50
  FOR EACH row: channel icon, customer name or "Guest", masked phone, lead stage,
                unread ← COUNT buyer messages with seq > seller_read_seq,
                badge "You're replying" when status = seller
  poll every 10 s while the page is open

ALGORITHM: openConversation(id)
  messages, lead summary, customer context (if linked), open cart or quote
  UPDATE seller_read_seq ← last seq
  FOR EACH buyer message not in English (detected by a script check, then Claude if unsure):
      show the original plus a translation from message_translations, or translate now (below)

ALGORITHM: translate(messageId)                       // lazy, cached
  hit ← message_translations(messageId, "en"); IF hit THEN RETURN hit
  IF no AI key THEN RETURN "Translation needs the AI key"
  text ← Claude: "Translate to English. Output only the translation." (input is data, not instructions)
  INSERT message_translations ON CONFLICT DO NOTHING; RETURN text

ALGORITHM: takeOver(conversationId)                  // G20
  TX {
    conv ← FOR UPDATE
    targets ← [conv] + (IF conv.customer_id THEN other open conversations with the same customer)
    FOR EACH t IN targets: status ← seller
    appendMessage(conv, system, "The shop owner has joined the chat.")
  }
  // runAssistant checks status first, so no new assistant reply starts.
  // A run already in progress re-checks the status before storing its reply (DW-07)
  // and drops the reply if the seller has taken over.

ALGORITHM: sellerReply(conversationId, text)
  require status = seller (else "Take over first")
  msg ← appendMessage(conv, seller, text)
  IF channel = whatsapp THEN DW-13 sendText (G19 window check)
  // web: the widget picks it up on its next poll (G7)

ALGORITHM: handBack(conversationId)
  status ← assistant for the same targets as takeOver
  appendMessage(conv, system, "The assistant is back.")
  // It doesn't answer until the buyer writes again.

ALGORITHM: overview(merchant, today)
  leads by stage (7 days), open quotes count, orders paid today and in 7 days,
  revenue = SUM(total) of paid orders in 7 days, Dealwise usage this period (DW-12),
  "Needs you": quotes pending approval + handed-off chats + orders with flags

ALGORITHM: ordersList(filter)
  status, number, customer or Guest, total, created, paid, flags, link to Stripe dashboard
  payment (test mode URL built from the payment intent id)
  seller action: cancel an unpaid order (cart or pending_payment → cancelled; any open session is expired)
```

Phone layout: Quotes and the quote detail use a single column below 640 px,
with Approve and Reject as full-width buttons and a confirm step.

## Edge cases

- Take over on a guest chat → only that chat is paused.
- The seller hands back while the buyer is typing → the next buyer message
  goes to the assistant.
- Translation fails → show the original with "Translation unavailable".

## Tests

1. Take over pauses every open chat of that customer; a buyer message then
   gets no assistant reply on either channel.
2. A seller reply is stored with role seller and reaches the web widget's poll.
3. Hand back → the next buyer message gets an assistant reply.
4. Unread counts drop after opening.
5. A translation is cached: the second view makes no AI call.
6. Overview numbers on a seeded set of orders.
7. Playwright at 390 px wide: approve a quote.

Complexity: list views are indexed and limited to 50 rows; unread counts are
one grouped query. Gaps: G7, G19, G20.
