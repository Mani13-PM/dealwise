# DW-01 to DW-05: what later tickets call

These tickets are built and tested. This file lists only the functions later
tickets depend on, so you don't need to open the code to plan.

| Module | Call | Returns | Used by |
| --- | --- | --- | --- |
| merchant | `getMerchantBySlug(slug)` | Public shop profile with countries served | DW-08, DW-09 |
| pim | `searchProducts(merchantId, search, locale)` | Up to 20 `ProductCard`s. Inactive and out-of-stock items are left out | DW-07 tool, DW-08, DW-19 |
| pim | `getProductDetail(merchantId, sku, locale)` | `ProductDetail` or null | DW-07 tool, DW-08 |
| pim | `getQuoteSnapshot(merchantId, sku)` | Current version snapshot: the input for `evaluateDeal` | DW-09, DW-10 |
| pim | `getProductVersion(productId, version)` | Snapshot for an order or quote line | DW-10 re-check |
| pim | `availabilityOf(product, variants)` | in_stock / low_stock / made_to_order / out_of_stock | DW-08 |
| pim | `getProductImage(imageId)` + `imageHeaders` | Bytes and safe headers | DW-08 image route |
| crm | `findCustomerByVerifiedIdentity({email or phone})` | Customer or null | DW-20, DW-13 |
| crm | `upsertCustomerByPhone(phone)` | Customer, safe under concurrent calls | DW-13 |
| crm | `getCustomerContext(customerId)` | Name, type, preferences, past orders, lifetime value | DW-07 tool |
| crm | `promoteAfterPurchase(customerId)` | new → repeat; wholesale is left alone | DW-11 |
| rules | `getSalesPolicy(merchantId)` | Seller limits plus countries served | DW-07, DW-09, DW-10 |
| rules | `evaluateDeal(policy, input)` | `{outcome, reasons, primaryReason, handoff, lines, subtotal, discountTotal, total, estimatedArrival}` | DW-07, DW-09, DW-10 |
| money | `applyBasisPointsHalfUp`, `formatMoney`, `sumMinor` | Integer cents | Everywhere |

## The core rule, in one block

```
ALGORITHM: evaluateDeal(policy, deal)      // pure, no I/O, deterministic
  reasons ← []
  check shape: empty, quantity 1..1000, discount 0..9000 bps, currency = shop's
  FOR EACH line: inactive → refused; stock 0 → refused; stock < qty → refused
  destination not served → needs_approval + handoff
  any line net unit price < min_price → refused (even if seller approved)
  bulk request: qty < min_bulk_qty → refused, else needs_approval
  discount > max_approval → refused; > max_auto → needs_approval
  special price, repeat/wholesale with discount (draft only), custom → needs_approval
  made to order: lead time + transit later than neededBy → warning
  IF deal.sellerApproved: drop needs_approval reasons, keep refusals
  outcome ← first refused ELSE any needs_approval ELSE allowed
  price lines: gross = unit × qty; discount = half-up(gross × bps); line = gross − discount
  RETURN decision
```

Complexity: O(lines). Every later ticket calls this; none prices anything itself.
