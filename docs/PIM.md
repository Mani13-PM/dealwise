# PIM-lite (product catalogue)

Dealwise AI Assistant keeps its own small product information manager. It is
the only source of product facts for the storefront, the AI assistant, carts
and quotes. It borrows the PIM *concepts* of attribute families and typed
attributes (as used by tools such as [UnoPIM](https://github.com/unopim/unopim))
but is written from scratch in TypeScript. No UnoPIM code is copied, and UnoPIM
is not a runtime dependency.

## Model

| Table | Holds |
| --- | --- |
| `merchants` | The seller: profile, base currency, countries served, policies, fictional flag |
| `products` | SKU, name, category, description, fabric, style, occasions, colours, currency, retail `price`, `min_price`, `made_to_order`, `lead_time_days`, active, family `attributes` JSON, `completeness`, `version` |
| `product_variants` | One row per size and colour: variant SKU (`<SKU>-<SIZE>-<COLOUR>`), `stock` |
| `pim_attributes` | Typed attribute definitions: `text`, `textarea`, `integer`, `decimal`, `boolean`, `select`, `multiselect`, `measurement`, `price`; options, validation, translatable flag |
| `pim_families` / `pim_family_attributes` | Which attributes a family uses, their group, order and whether they are required |
| `product_versions` | Append-only history: full snapshot + field-level changes, actor and source for every version |

Money is integer minor units (cents). No floating-point money anywhere.

Availability is derived: `made_to_order` if the product is made to order,
otherwise `in_stock` when any variant has stock, else `out_of_stock`. Archived
products are always `out_of_stock`.

## Rules

- Every write goes through `saveProduct` (`src/lib/pim/service.ts`): validate →
  lock the row → diff against the current snapshot → if changed, bump `version`
  and append a `product_versions` row; sync variants. All in one transaction.
- Stock is live inventory, not part of the snapshot: a stock-only edit updates
  the variant rows and reports `stockChanged` without creating a new version.
- Unchanged input writes nothing, so re-imports and seeds are idempotent.
- Optimistic concurrency: the editor sends `expectedVersion`; a stale edit is
  rejected with a clear message instead of overwriting someone else's change.
- Invariants: at least one variant; each size and colour pair once; the minimum
  price is not above the retail price.
- Completeness = share of the family's required attributes that are filled.
- Quote and order lines store `(product_id, version)`, so later catalogue edits
  never change what a buyer was offered.
- Other modules read the catalogue through `CatalogueProvider`
  (`src/lib/pim/provider.ts`). An external PIM adapter can replace the native one.

## CSV format

```
sku,name,family,category,description,fabric,style,occasions,colours,currency,
price,min_price,made_to_order,lead_time_days,variants,active,
attr.<code>,attr.<code>@<locale>
```

- Money is a plain decimal in the row currency (`220.00`). Commas, signs and
  more than two decimals are rejected. Currencies: USD, GBP, EUR.
- `variants` is `size/colour:stock|…`, e.g. `S/Pink:2|M/Pink:4|L/Pink:0`.
- `occasions` and `colours` are `a|b`. Attribute cells: multiselect `a|b`,
  measurement `38 cm`, price `3.00 USD`, boolean `true/false`.
- Import updates by SKU, rejects bad rows with a line number and reason, and
  imports the rest in one transaction. Preview runs the same import and rolls back.
- Export writes the same format (archived products included) and neutralises
  spreadsheet formulas (`=`, `+`, `-`, `@` get a leading `'`).

The demo catalogue (`fixtures/catalogue.csv`) holds 15 fictional products for a
fictional merchant.

## Search and detail API (DW-03)

Buyers, the storefront and the AI agent read the catalogue through
`searchProducts` and `getProductDetail` in `src/lib/pim/search.ts`, also served
publicly over HTTP:

- `GET /api/shops/{merchant}/products?q=&category=&colour=&size=&occasion=&maxPrice=&includeOutOfStock=&limit=`
  returns `{ products: ProductCard[] }`, best match first (default 6, at most 20).
- `GET /api/shops/{merchant}/products/{sku}` returns `{ product: ProductDetail }`,
  or 404 when the product does not exist or is inactive.

Rules:

- Only active products are returned. Sold-out products are left out unless
  `includeOutOfStock=true`.
- `maxPrice` is in major units of the shop's currency (`200` means $200.00).
- A size filter needs that size in stock (in the requested colour, when one is
  given). Free-size and made-to-order products count as available in any size.
- Colour words match shades (`pink` finds Blush, Rose Gold and Dusty Pink).
- Responses never include the minimum price or exact stock counts; variants
  carry `available` and `lowStock` (2 or fewer left) instead.
