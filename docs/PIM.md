# Mini-PIM (catalogue)

ExportQuote keeps its own small product information manager. It borrows the
PIM *concepts* of attribute families and typed attributes (as used by tools
such as [UnoPIM](https://github.com/unopim/unopim)) but is written from
scratch in TypeScript for this project. No UnoPIM code is copied, and UnoPIM is
not a runtime dependency.

## Model

| Table | Holds |
| --- | --- |
| `products` | Sales-quote fields (SKU, name, material, dimensions, GSM, MOQ, lead time, sample price, floor price, currency, active), family-defined `attributes` JSON, `completeness`, `version` |
| `price_tiers` | Ex-works tiers per product (`min_qty`, `unit_price` in minor units) |
| `pim_attributes` | Typed attribute definitions: `text`, `textarea`, `integer`, `decimal`, `boolean`, `select`, `multiselect`, `measurement`, `price`; options, validation, translatable flag |
| `pim_families` / `pim_family_attributes` | Which attributes a family uses, their group, order and whether they are required |
| `product_versions` | Append-only history: full snapshot + field-level changes, actor and source for every version |
| `pricing_settings` | Fixed pricing rules and the discount policy (automatic limit, approval limit, samples, auto-send) |

Attribute values are stored as `{ common: { code: value }, locales: { de: { code: value } } }`.
Translatable attributes (for example `marketing_name`) live under `locales`, which
lets drafts use the buyer's language. Decimals and measurements are stored as
strings; prices as integer minor units. No floating-point money anywhere.

## Rules

- Every write goes through `saveProduct` (`src/lib/pim/service.ts`): validate →
  lock the row → diff against the current snapshot → if changed, bump `version`,
  replace tiers and append a `product_versions` row. All in one transaction.
- Unchanged input writes nothing, so re-imports and seeds are idempotent.
- Optimistic concurrency: the editor sends `expectedVersion`; a stale edit is
  rejected with a clear message instead of overwriting someone else's change.
- Invariants: at least one tier; unique tier quantities; the lowest tier starts at
  or below the MOQ; the floor price is not above the cheapest tier.
- Completeness = share of the family's required attributes that are filled
  (translatable ones in the exporter's default language).
- Quotes must store `(product_id, version)` and price from
  `getProductVersion`, so later catalogue edits never change an approved quote.
- Other modules read the catalogue through `CatalogueProvider`
  (`src/lib/pim/provider.ts`). An external PIM adapter can replace the native one.

## CSV format

```
sku,name,family,description,material,dimensions,gsm,moq,lead_time_days,currency,
sample_unit_price,floor_unit_price,tiers,active,attr.<code>,attr.<code>@<locale>
```

- Money is a plain decimal in the row currency (`2.20`). Commas, signs and
  more than two decimals are rejected.
- `tiers` is `minQty:price|minQty:price`, e.g. `200:2.20|500:1.95|2000:1.70`.
- Multiselect `a|b`, measurement `38 cm`, price `3.00 EUR`, boolean `true/false`.
- Import updates by SKU, rejects bad rows with a line number and reason, and
  imports the rest in one transaction. Preview runs the same import and rolls back.
- Export writes the same format (archived products included) and neutralises
  spreadsheet formulas (`=`, `+`, `-`, `@` get a leading `'`).

## Discounts

`src/lib/pricing/discount.ts` decides discounts. The assistant may only propose a
whole number of basis points with a reason. Code then:

| Proposal | Result |
| --- | --- |
| 0 | No discount |
| ≤ automatic limit (default 5%) | `auto`: applied; may auto-send if the exporter turned that on |
| ≤ approval limit (default 12%) | `needs_approval` |
| above the approval limit, or below the SKU floor price | `refused`, amount 0 |

The amount is the bulk total × basis points / 10,000, rounded half up, in integers.
