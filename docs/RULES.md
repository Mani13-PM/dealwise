# Sales rules (DW-05)

`evaluateDeal(policy, deal)` in `src/lib/rules/engine.ts` is plain,
deterministic code with no AI in it. It prices every line from the catalogue
and returns `allowed`, `needs_approval` or `refused`, with every reason in
evaluation order and the deciding `primaryReason`. The assistant can only
propose; the same check runs when it proposes, when the seller approves, and
right before a Checkout Session or Payment Link is created.

Every limit below is set by the seller on the **Sales rules** page; the
numbers shown are the demo shop's defaults.

| Rule | Demo default | When broken |
| --- | --- | --- |
| Maximum automatic discount | 5% | Above it: needs approval. Above the approval limit (30%): refused |
| Minimum selling price | Per product | Any line below it: refused, even after approval |
| Minimum bulk quantity | 10 pieces | Bulk pricing below it: refused; at or above: needs approval |
| Custom order | Needs approval | Needs approval |
| Special price request | Needs approval | Needs approval |
| Repeat or wholesale buyer with a discount | Draft only | Needs approval; the assistant never sends a final price |
| Out-of-stock variant, too few in stock, inactive product | Never offered | Refused |
| Made-to-order item | Allowed | Lead time plus transit shown; a warning if later than the date needed |
| Destination not in countries served | Escalate | Needs approval and hands the conversation to the seller |
| Currency other than the shop's (USD) | — | Refused |

Delivery is free to every country served. The seller's transit days are
added to each product's lead time for the delivery estimate. Any import
duty is paid by the buyer on delivery; the shop's delivery policy says so.

Evaluation order: stock, destination, minimum price, MOQ, then discount and
other approvals. The first refusal wins; otherwise any approval makes the
cart a quote. A seller-approved deal passes the approval rules but must still
respect stock and the minimum price.

Discounts are basis points (500 = 5%) and are rounded half up to whole cents.

Interpretation: an unsupported destination is "needs approval with handoff"
rather than a refusal, so the seller can still agree to ship and approve the
quote.

The seller edits the policy at **Sales rules** in the dashboard (one policy
per merchant, stored in `sales_policies`, with the countries served on the
merchant). Invalid settings are rejected by the form and by database checks.
Re-seeding the demo keeps the seller's settings.
