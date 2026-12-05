# DW-18: catalogue of about 50 products

Step 14 · branch `feat/dw-18-catalogue-50` · migration
`0014_dw18_search_description` · fixture `fixtures/catalogue-50.json`.

**Goal.** About 50 fictional Indian occasion-wear products, each with a
seller-editable search description, loaded by the seed and by CSV import.

## Pseudocode

```
ONE-OFF SCRIPT (run by a developer, output committed): scripts/make-catalogue.ts
  categories ← {lehenga 8, anarkali 8, saree 8, kurta set 10, sharara 6, dupatta 5, jacket 5}
  FOR EACH category, n:
    ask Claude (once, offline) for n items as JSON: name, description ≤ 400, fabric, style,
        occasions[], colours[], price_usd, min_price_usd, made_to_order, lead_time_days,
        sizes[], search_description ≤ 500 (plain words a buyer would type, incl. Hindi terms)
    validate with the product schema; reject brand names, real people, superlatives about health
    sku ← category code + running number (LG-101 …)
    variants ← sizes × colours, stock 0..8 (about 10% zero, some low)
  image ← per product: IMAGE PLAN (G23)
  write fixtures/catalogue-50.json and image files; a person reviews the diff

SEED: load the fixture through saveProductInTx (versions and completeness as usual)
      upsert by SKU, so re-seeding keeps the seller's edits to search_description

CSV: add a search_description column to export and import (existing DW-01 CSV code)

EDITOR: a "Search description" textarea (≤ 500) on the product page; a content edit, so it bumps the version
```

**Image plan (G23, your call).** Claude can't make images. The options are:
(a) simple illustrations drawn in code (an outfit silhouette in the
product's colours on a patterned background), saved as WebP; (b) images you
make with an image tool and drop into `fixtures/images/<sku>.webp`; or
(c) the 15 existing images reused across categories. The plan assumes (a)
until you choose.

## Edge cases

- A duplicate name or SKU in the generated JSON → the script fails; nothing is written.
- Prices below the minimum price → the schema rejects them.
- Fixture images larger than 2 MB → refused by the DW-02 check.

## Tests

1. The seed loads 50 ± 5 products, all valid, with variants and images.
2. No product text contains a real brand (a list check) or a real email/phone.
3. CSV export then import round-trips `search_description`.
4. Editing the search description bumps the version; a stock edit doesn't.

Complexity: one-off script; the seed is O(products × variants). Gap: G23.
