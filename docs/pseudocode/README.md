# Pseudocode, one file per ticket

Written 5 Dec 2026, before any of this code exists. Each file is small on
purpose: when you build a ticket, load **only** that ticket's file plus
[DB-DESIGN.md](DB-DESIGN.md). You don't need the rest.

Gaps found while writing are numbered G1, G2 and so on, listed in
[GAPS.md](GAPS.md), and referenced from the ticket files. Where a gap needed
a default, the pseudocode already uses it. Gaps marked **Your call** need a
decision before that ticket starts.

## Files, in build order

| Step | File | Ticket |
| --- | --- | --- |
| — | [DONE-DW-01-05.md](DONE-DW-01-05.md) | Contracts of finished tickets that later tickets call |
| 1 | [DW-06-conversations.md](DW-06-conversations.md) | Conversations, messages, leads, seed rename |
| 2 | [DW-07-agent.md](DW-07-agent.md) | Assistant: prompt, tools, guardrails, scripted mode, caps |
| 3 | [DW-08-storefront-chat.md](DW-08-storefront-chat.md) | Shop website and chat widget |
| 4 | [DW-20-buyer-accounts.md](DW-20-buyer-accounts.md) | Buyer sign up and sign in |
| 5 | [DW-09-cart-checkout.md](DW-09-cart-checkout.md) | Cart, Checkout, `/pay/<code>`, `stripe:setup` |
| 6 | [DW-11-stripe-webhook.md](DW-11-stripe-webhook.md) | Stripe webhook and order states |
| 7 | [DEPLOY.md](DEPLOY.md) | First deploy (Vercel and Neon) |
| 8 | [DW-12-usage-billing.md](DW-12-usage-billing.md) | Seller sign-up, $0.50 meter, billing webhooks |
| 9 | [DW-10-quotes.md](DW-10-quotes.md) | Quotes, approval, Payment Links |
| 10 | [DW-13-whatsapp.md](DW-13-whatsapp.md) | WhatsApp channel |
| 11 | [DW-17-assistant-setup.md](DW-17-assistant-setup.md) | Assistant setup page and test chat |
| 12 | [DW-14-dashboard.md](DW-14-dashboard.md) | Inbox, take over, overview, translation |
| 13 | [DW-15-keys.md](DW-15-keys.md) | Seller keys stored encrypted |
| 14 | [DW-18-catalogue-50.md](DW-18-catalogue-50.md) | About 50 products with search descriptions |
| 15 | [DW-19-smart-search.md](DW-19-smart-search.md) | Synonyms and Claude re-ranking |
| 16 | [DW-16-acceptance.md](DW-16-acceptance.md) | Acceptance run and submission |

## Conventions

- `←` assigns. `TX { … }` is one database transaction. `AFTER_RESPONSE { … }`
  is Next.js `after()`: it runs once the HTTP response has been sent.
- Money is integer cents. `evaluateDeal` (DW-05) is the only thing that prices.
- Every query is scoped by `merchantId`. It is left out of the pseudocode
  only where obvious.
- `RAISE Error(code)` maps to a typed error (`ConversationError`,
  `CommerceError` …) that a route turns into a 4xx with a safe message.
- `LOG` never includes message bodies, addresses, emails, full phones,
  keys or webhook bodies.
- Every ticket ends with its test list. Write those tests first where money
  or identity is involved.
