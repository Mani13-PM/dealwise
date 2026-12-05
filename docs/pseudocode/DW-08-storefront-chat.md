# DW-08: shop website and chat widget

Step 3 · branch `feat/dw-08-storefront-chat` · no migration · routes under
`src/app/(shop)` and `src/app/api/chat`.

**Goal.** A small public shop built from the mocks (home, category, product,
bag), with the chat widget on every page. Saffron Thread is labelled
fictional on every page.

## Routes

| Route | Renders | Data |
| --- | --- | --- |
| `/` | Hero, categories, 6 featured products, "Free delivery to US, UK, CA, AU" | `listShopCategories`, `searchProducts` |
| `/c/[category]` | Product grid, size and price filters (query string) | `searchProducts` |
| `/p/[sku]` | Images, sizes with stock state, price, lead time, delivery estimate, Add to bag | `getProductDetail` |
| `/bag` | Cart lines, total, Checkout button | DW-09 (a placeholder until then) |
| `/api/images/[id]` | Image bytes | Done in DW-02 |
| `POST /api/chat` | Streams the assistant's reply | below |
| `GET /api/chat/messages?after=<seq>` | New messages since `seq` | Polling (G7) |

## Pseudocode

```
ALGORITHM: visitorId(request, response)                  // middleware for shop routes
  id ← signed cookie "dw_visitor"
  IF missing or bad signature THEN
      id ← random 128-bit, base64url
      set cookie dw_visitor = sign(id); HttpOnly, Secure, SameSite=Lax, 180 days
  RETURN id

ALGORITHM: POST /api/chat  {text}
  merchant ← demo merchant (single-shop demo)
  vid ← visitorId(req)
  same-origin check (Origin header = APP_BASE_URL), else 403
  text ← trim; 1..2000 characters, else 400
  conv ← getOrCreateConversation(merchant, web, vid)
  buyer ← readBuyerSession(req)                           // DW-20; null before it exists
  IF buyer AND conv.customerId ≠ buyer.customerId THEN linkCustomer(conv, buyer.customerId)
  {duplicate, message} ← appendMessage(conv, buyer role, text)
  stream ← response stream
  AFTER first byte: runAssistant(merchant, conv, message.seq) piping text deltas to stream
  final event: {seq, cards}                               // the widget renders product/cart/payment cards
  IF conv.status = seller THEN reply 200 {handedOff: true} with no stream

ALGORITHM: GET /api/chat/messages?after=seq
  conv ← conversation for (merchant, web, visitorId); none → []
  RETURN messages where seq > after, at most 50        // seller replies and payment confirmations

WIDGET (client):
  on open: load the last 30 messages
  on send: disable input; POST; render the streamed text; re-enable at the end
  while open: poll /api/chat/messages every 4 s, every 15 s when the tab is hidden   // G7
  cards: product → image, name, price, "View" and "Add to bag"; cart → lines and total;
         payment → "Pay securely with Stripe" button to /pay/<code>
  first message: the merchant's greeting (DW-17) or the default
  label "Demo mode" when the server reports scripted mode

ALGORITHM: Add to bag button (product page)
  server action → DW-09 addToCart(conv for this visitor, sku, size, colour, qty)
  show the rule result: added / "only 2 left" / "out of stock"
```

## Edge cases

- Cookies blocked → the widget explains that chat needs cookies.
- A long reply → streamed; the final stored text is the guarded version
  (DW-07 G4). If the guard rewrote it, the widget replaces the streamed text
  with the stored one.
- An unknown `/p/[sku]` → 404 page with a link back to the shop.

## Tests

1. Integration: `POST /api/chat` stores the buyer message, runs scripted mode
   and returns a reply with product cards.
2. A second browser (new cookie) never sees the first browser's messages.
3. The messages endpoint returns only messages after `seq`.
4. Cross-origin POST is refused.
5. Playwright: home → product → ask in chat → product cards appear.

Complexity: page queries are indexed. Polling costs one indexed query per
open widget every 4 seconds. Gap: G7.
