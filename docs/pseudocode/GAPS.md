# Gaps found while writing the pseudocode

29 gaps. Three need your decision (**Your call**), one needs an action from
you (**Action**), and the rest have a default that the pseudocode already
uses. Severity: **High** means money or private data could go wrong;
**Medium** means a journey could break; **Low** means polish.

## Needs you

| # | Gap | Ticket | Recommendation |
| --- | --- | --- | --- |
| G3 | **Your call.** When may the assistant offer the automatic discount (up to 5%)? Nothing says. If it offers it to everyone, every buyer gets 5% off | DW-07, DW-09 | Only when the buyer asks for a better price; once per cart; never to repeat or wholesale buyers (their discounts are drafts for you); never volunteered |
| G18 | **Your call.** What does the buyer hear when you reject a quote? "A rejected quote never reaches the buyer" leaves them waiting forever | DW-10 | You can type a short message; if you don't, a neutral line: "The shop can't offer that one; here's what's available at the standard price." The quote's terms are never shown |
| G23 | **Your call.** Images for about 50 products. Claude can't make images | DW-18 | (a) simple illustrations drawn in code, (b) images you make with an image tool, or (c) reuse the 15 existing images. Default (a) |
| G19 | **Action.** WhatsApp only allows free-form messages within 24 hours of the buyer's last message. A quote approved the next day, or a late payment confirmation, can't be sent without an approved template | DW-13, DW-10, DW-11 | Submit two templates early in Meta (approval takes time): "quote ready" and "payment received". Until approved, the inbox shows "not delivered (24-hour window)" |

## Defaults already in the pseudocode

| # | Sev. | Gap | Ticket | Default |
| --- | --- | --- | --- | --- |
| G1 | High | On a shared computer, the next person keeps the signed-out buyer's chat and bag, because the chat is keyed by the browser cookie | DW-20, DW-08 | Sign-out gives the browser a new visitor id, so it starts a new chat and bag |
| G2 | High | Sign-up with an existing customer's email: the decision says "fresh account", but `customers` has a unique email per shop, and ARCHITECTURE and CRM.md promise email verification that doesn't exist | DW-20 | The new account gets a new customer row with no email stored on it, so it never touches the old history. Docs corrected: there's no verification in this build |
| G4 | High | Nothing stops the AI from writing a wrong price in its own words | DW-07 | Every amount in a reply must match an amount a tool returned that turn; otherwise the reply is rewritten without prices |
| G5 | Medium | Abuse and cost caps have no numbers, and there's no Redis | DW-07 | 20 messages per 10 minutes per visitor or WhatsApp number, 500 AI runs per day per shop, counted in a Postgres table. Over the cap: a polite fixed reply with no AI call |
| G6 | Medium | Two fast messages could start two assistant runs and two replies | DW-07 | One running run per chat, enforced by a unique index; the later message is answered by the next run |
| G7 | Medium | Seller replies and "payment received" can't reach an open web chat; there's no push | DW-08, DW-11, DW-14 | The widget polls every 4 seconds while open (15 seconds when the tab is hidden) |
| G8 | Medium | A cart has no owner (orders have no link to a chat), and order numbers would be used up by abandoned carts | DW-09 | `orders.conversation_id` with one open cart per chat; the order number is given when checkout starts |
| G9 | High | Stripe's line amounts could differ by a cent from our totals when a discount doesn't divide evenly | DW-09, DW-10 | One Stripe line per order line, quantity 1, amount = our line total, with "× 3" in the name. The Stripe total always equals ours |
| G10 | High | Each `/pay` open makes a new Checkout Session, so two open sessions could both be paid | DW-09, DW-11 | Expire the previous session before making a new one; a second payment is flagged `double_payment` for you to refund |
| G11 | Low | "Expired" order isn't defined, and a Checkout Session expiring after 30 minutes isn't the order expiring | DW-09, DW-11 | The pay link lasts the quote validity (7 days); after that the order is expired. A session expiring changes nothing |
| G12 | High | Stock is never taken when an order is paid | DW-11 | Taken in the webhook transaction, only if enough is left; otherwise the order is still paid and flagged `oversold` |
| G13 | Medium | Refunds: orders have no `refunded` state, and Stripe's handling of a negative usage total in a period is unverified | DW-11, DW-12 | Add `refunded`; full refunds only; within 24 hours cancel the meter event, after that send −1. Check negative totals in the sandbox before relying on it |
| G14 | Medium | One webhook route but two signing secrets (shop and billing) | DW-11 | Try both secrets, then route by event type. With one sandbox both are the same value |
| G15 | High | Payment Link payments don't carry our order id on the Checkout Session | DW-10, DW-11 | Put the order id in `payment_intent_data.metadata` and look the order up by the Payment Link id |
| G16 | Medium | Where migrations run on Neon isn't decided | Deploy | From your PC with Neon's direct URL, before deploying; never at runtime |
| G17 | Medium | The Dealwise fee is priced in USD, but your sandbox's currency is INR. Stripe accepted the USD price; whether an Indian card can be charged in USD on the invoice isn't proven | DW-12 | Test it in the sandbox as the first step of DW-12. Fallback: an INR price (about ₹42) with the same meter |
| G20 | Low | "Take over pauses the assistant on every channel" isn't defined for guests | DW-14 | It pauses every open chat of the same customer; a guest chat pauses only itself |
| G21 | Medium | The setup page's test chat would make real carts, quotes and usage | DW-17 | Test chats are flagged; tools check the rules but save nothing and make no Stripe calls |
| G22 | Low | A key saved in settings vs the one in `.env`: which wins? Also `SETTINGS_ENCRYPTION_KEY` is missing from `.env.example` | DW-15 | A saved key wins; `.env` is the fallback. The variable is added to `.env.example` |
| G24 | Low | Claude re-ranking adds delay to every search | DW-19 | 2.5-second timeout with plain ranking as fallback, and a 10-minute cache |
| G25 | Low | No password reset (there's no email sending) | DW-20 | Accepted for the hackathon; demo buyers use the seeded password |
| G26 | Low | A guest who pays isn't linked to any customer, so they don't appear in Customers | DW-11 | Kept unlinked and shown as "Guest" in Orders. The Stripe email isn't verified, so it doesn't create or match a customer |
| G27 | Medium | DW-07 comes before the cart (DW-09) and quotes (DW-10), so the assistant's buy and quote tools have nothing to call | DW-07 | DW-07 ships the catalogue, lead and handoff tools; DW-09 and DW-10 add their own tools and tests |
| G28 | Medium | With a test clock, a meter event timestamped in real time may fall outside the clock's billing period | DW-12 | Send the clock's frozen time as the timestamp in demo mode; confirm in the sandbox |
| G29 | Low | WhatsApp can't show product cards | DW-13 | Product lines as text with links, plus at most one product image per reply |
