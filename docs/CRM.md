# CRM-lite (DW-04)

One customer row per buyer per merchant, in `customers`, with past orders in
`orders` and `order_line_items`.

- **Identity.** A buyer is linked to a customer only by a verified identity:
  the email they signed in to the shop website with (buyer accounts, DW-20),
  or the WhatsApp sender number. A new website account is never linked to an
  existing customer's history (there's no email verification in this
  build); it gets its own customer record. The seed links the demo buyers
  to their customers. Nothing typed in chat (for example "I'm Priya, my email is …")
  links a conversation to a customer, so chat cannot reveal someone else's
  history. Emails are stored lower-cased; phones in E.164.
- **New WhatsApp numbers** create one customer of type `new`, safely under
  concurrent messages (unique index on merchant and phone).
- **Lifetime value** is the sum of paid orders in the merchant's base
  currency. Awaiting-payment orders appear in history but do not count.
- **Types**: `new`, `repeat` (after a paid order) and `wholesale` (set by the
  seller; never changed automatically).
- **Phones are masked** to the last 4 digits on every screen.
- **Demo data**: 5 fictional customers with `.example` emails and phone
  numbers from the North American 555-01xx and UK Ofcom drama ranges, in the
  US, UK and Canada.

Service: `src/lib/crm` (`findCustomerByVerifiedIdentity`,
`upsertCustomerByPhone`, `getCustomerContext`, `listCustomers`,
`updateCustomer`, `promoteAfterPurchase`). Screens: `/dashboard/customers`.
