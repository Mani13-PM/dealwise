# DW-13: WhatsApp channel

Step 11 · branch `feat/dw-13-whatsapp` · no migration · module
`src/lib/channels/whatsapp` · routes `GET` and `POST /api/webhooks/whatsapp`.

**Goal.** The same assistant on the Meta test number. A message from a known
number is a verified identity, so the repeat-buyer journey works here.

## Pseudocode

```
ALGORITHM: GET /api/webhooks/whatsapp                 // Meta's one-time verification
  IF hub.mode = subscribe AND timingSafeEqual(hub.verify_token, WHATSAPP_VERIFY_TOKEN)
  THEN RETURN 200 hub.challenge ELSE RETURN 403

ALGORITHM: POST /api/webhooks/whatsapp
  raw ← body text
  expected ← "sha256=" + hex(HMAC_SHA256(WHATSAPP_APP_SECRET, raw))
  IF NOT timingSafeEqual(expected, header X-Hub-Signature-256) THEN RETURN 401
  payload ← JSON.parse(raw); runs ← []
  FOR EACH entry.changes[].value
    IF value.metadata.phone_number_id ≠ configured id THEN CONTINUE
    FOR EACH m IN value.messages ?? []
      phone ← normalisePhone("+" + m.from); IF null THEN CONTINUE
      customer ← upsertCustomerByPhone(phone, value.contacts[0].profile.name ?? "")
      conv ← getOrCreateConversation(whatsapp, phone); linkCustomer(conv, customer)
      text ← m.type = text ? m.text.body
           : m.type = interactive ? the chosen reply title
           : NONE
      IF text is NONE THEN text ← "[" + m.type + " message]"      // stored so the seller sees it
      {duplicate, message} ← appendMessage(conv, buyer, text, channelMessageId: m.id)
      IF NOT duplicate THEN runs.append(conv, message.seq)
    // value.statuses (sent, delivered, read) are ignored in this build
  RETURN 200 immediately
  AFTER_RESPONSE {
    FOR EACH (conv, seq) IN runs: processWhatsApp(conv, seq)
    retryStaleRuns(limit 3)                               // failed or stuck runs from earlier
  }

ALGORITHM: processWhatsApp(conv, seq)
  IF the message type wasn't text THEN sendText(conv, "I can read text messages only for now."); RETURN
  msg ← runAssistant(merchant, conv, seq)                 // DW-07; one run at a time per chat
  IF msg THEN deliver(conv, msg)

ALGORITHM: deliver(conv, msg)
  IF now − conv.last_buyer_message_at > 24 h THEN         // G19
      IF a template for this kind exists THEN sendTemplate ELSE
          mark "not delivered: WhatsApp 24-hour window" for the seller; RETURN
  body ← msg.text + render cards as text:
           product → "Name · $price · APP_BASE_URL/p/<sku>"
           payment → "Pay securely: APP_BASE_URL/pay/<code>"
  IF the first card is a product with an image THEN
      sendImage(link APP_BASE_URL/api/images/<id>, caption body)      // one image at most (G29)
  ELSE sendText(body)
  store the returned wamid on the message (channel_message_id) for the seller's view

ALGORITHM: sendText(to, body)                          // also used by seller replies (DW-14)
  POST https://graph.facebook.com/<version>/<phone_number_id>/messages
       Authorization: Bearer <token>; {messaging_product: whatsapp, to, type: text, text {body}}
  timeout 10 s; 429/5xx → one retry after 1 s; other errors → error_code only, no body logged

ALGORITHM: retryStaleRuns(limit)
  runs ← agent_runs WHERE channel whatsapp AND (status failed AND attempts < 3
          OR status running AND started_at < now − 2 min) LIMIT limit
  FOR EACH: processWhatsApp(conversation, trigger_seq)

ADAPTER: WHATSAPP_MODE = mock → sendText and sendImage append to an in-memory outbox
         that tests read; a visible "WhatsApp mock" label on the inbox.
```

## Edge cases

- The same message delivered twice → the second is skipped by the unique wamid.
- Three quick messages → one run answers all three (the run reads the history,
  and later messages wait for the lock).
- The seller has taken over → messages are stored and no assistant run happens.
- A number that isn't verified on the test app → Meta refuses the send; the
  inbox shows "not delivered".

## Tests (mock adapter, signed with a test secret)

1. GET verification: right token → challenge; wrong → 403.
2. Bad signature → 401, nothing stored.
3. A new number creates one customer and one conversation, even with two
   concurrent webhooks.
4. Known demo number → the reply uses the customer's name and saved size.
5. A duplicate wamid → no second run.
6. A non-text message → stored, and the "text only" reply is sent.
7. A last buyer message 25 hours ago → not sent, flagged for the seller.
8. Manual (recorded for the video): a real phone, a real reply.

Complexity: O(messages in the webhook). AI work happens after the response,
so Meta gets its 200 within a second. Gaps: G19, G29.
