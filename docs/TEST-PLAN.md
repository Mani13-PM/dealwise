# Dealwise AI Assistant: test plan

Every ticket in [TICKETS.md](TICKETS.md) ships with its own integration tests
and is closed only when its tests, the full suite, typecheck, lint and a
production build are green. Tickets are built strictly one at a time: the next
ticket starts only after the previous one passes. Each ticket adds its section
below in the same commit.

## How tests run

| Command | What it does |
| --- | --- |
| `pnpm test` | Runs every unit and integration test (Vitest). |
| `pnpm vitest run <file>` | Runs one ticket's tests. |
| `pnpm typecheck` / `pnpm lint` / `pnpm build` | Static checks and a production build. |

- **Integration tests** run against a real Postgres engine (PGlite in memory),
  with every migration applied and the fictional demo shop seeded. They are
  named after their ticket (`describe("DW-03 …")`).
- **API tests** call the real route handlers with a `Request` and assert on the
  HTTP status, headers and JSON body.
- **Browser checks** drive the production build in headless Chrome
  (Playwright) for tickets that change screens.
- **Mutation checks**: for each ticket at least one key rule is deliberately
  broken and the suite must go red, to prove the tests guard it.
- Stripe and WhatsApp are mocked in automated tests. No real keys, buyer data
  or raw webhook bodies appear in tests.

## Status

| Ticket | Scope | Tests | Result | Other checks |
| --- | --- | --- | --- | --- |
| DW-01 | Merchant workspace and fashion catalogue | 23 | Pass | Typecheck, lint, build, browser |
| DW-02 | Product images | 7 | Pass | Typecheck, lint, build, browser |
| DW-03 | Product search and detail API | 23 | Pass | Typecheck, lint, build, live HTTP, mutation |
| DW-04 | CRM-lite | — | Not started | |
| DW-05 | Sales rules engine | — | Not started | |
| DW-06 | Conversations, messages and leads | — | Not started | |
| DW-07 | AI agent core | — | Not started | |
| DW-08 | Storefront and chat widget | — | Not started | |
| DW-09 | Cart and Stripe Checkout | — | Not started | |
| DW-10 | Quotes, approval, Payment Links | — | Not started | |
| DW-11 | Stripe webhook and order states | — | Not started | |
| DW-12 | Usage billing meter | — | Not started | |
| DW-13 | WhatsApp channel | — | Not started | |
| DW-14 | Merchant dashboard | — | Not started | |
| DW-15 | Onboarding and keys | — | Not started | |
| DW-16 | Acceptance tests | — | Not started | |

Shared tests that predate the tickets (money, session, health check: 32
tests) run with every ticket and pass.

## DW-01 Merchant workspace and fashion catalogue

Files: `src/lib/pim/pim.integration.test.ts`, `src/lib/pim/csv.test.ts`,
`src/lib/pim/forms/product-form.test.ts`.

| # | Test | Proves | Result |
| --- | --- | --- | --- |
| 1 | Seed creates 15 fictional products with variants and full completeness | The demo shop is ready after setup | Pass |
| 2 | Seed is idempotent | Running setup twice changes nothing | Pass |
| 3 | Creates, versions and keeps old snapshots immutable | Product edits create versions; history never changes | Pass |
| 4 | Updates stock without creating a new version | Stock is live inventory, not a product change | Pass |
| 5 | Adds and removes variants as a new version | Size and colour changes are versioned | Pass |
| 6 | Writes nothing when nothing changed | No empty versions | Pass |
| 7 | Rejects a stale edit | Two people editing cannot overwrite each other | Pass |
| 8 | Rejects attributes that break the family rules and reports completeness | Attribute validation and completeness score | Pass |
| 9 | Hides inactive products from quoting but keeps their history | Inactive products cannot be sold | Pass |
| 10 | CSV import reports bad rows with line numbers and imports the good ones | Partial imports with clear errors | Pass |
| 11 | CSV dry run previews without writing | Safe preview | Pass |
| 12 | CSV export re-imports with no changes | Round trip | Pass |
| 13 | The fixture CSV matches the seeded catalogue | Fixture and seed agree | Pass |
| 14–20 | CSV parsing: variants, BOM and quoted commas, bad currency, minimum above price, duplicate variants, unknown family, missing and unknown columns, shifted columns | Bad files are rejected with reasons | Pass |
| 21 | CSV cells neutralise formula injection | Exported files are safe to open in a spreadsheet | Pass |
| 22–23 | Product form parses money as strings, variants, lists, attributes, and collects readable errors | The editor form maps cleanly to the product model | Pass |

Browser check: sign in, 15 products listed with availability, stock-only edit
says "Stock updated.", price edit saves version 2, new product created.

## DW-02 Product images

File: `src/lib/pim/images.integration.test.ts`.

| # | Test | Proves | Result |
| --- | --- | --- | --- |
| 1 | Seeds two generated illustrations per product, idempotently | Every demo product has images; seeded SVGs carry no scripts or links | Pass |
| 2 | Detects PNG, JPEG and WebP from bytes, not names | File type comes from content | Pass |
| 3 | Accepts real image bytes and rejects everything else | SVG, HTML, empty and over-2 MB uploads are refused | Pass |
| 4 | Limits a product to 8 images | Upload cap | Pass |
| 5 | Will not attach images to another merchant's product | Merchant isolation | Pass |
| 6 | Reorders and deletes images | Make main and remove work | Pass |
| 7 | Serves images with safe headers and rejects bad ids | `nosniff`, sandbox CSP, caching; bad ids are not found | Pass |

Browser check: 15 catalogue thumbnails load, image route sends `nosniff`, PNG
upload accepted, an SVG renamed to `.png` rejected with a clear message,
images readable without signing in (for the storefront).

## DW-03 Product search and detail API

File: `src/lib/pim/search.integration.test.ts`.

| # | Test | Proves | Result |
| --- | --- | --- | --- |
| 1 | Ranks keyword matches, best first | "pink lehenga for a wedding" returns LG-102 first | Pass |
| 2 | Understands plurals and common spellings | "sarees" and "sari" find sarees | Pass |
| 3 | Returns nothing for a keyword the catalogue does not have | No made-up matches | Pass |
| 4 | Filters by category | Category filter, singular or plural | Pass |
| 5 | Filters by colour, including shades of a colour | "pink" finds Blush, Rose Gold and Dusty Pink | Pass |
| 6 | Needs the size in stock in the requested colour | L in pink excludes LG-102, whose only L left is lavender | Pass |
| 7 | Treats free size and made-to-order products as available in any listed size | Sarees and made-to-order lehengas show for XL; sold-out XL does not | Pass |
| 8 | Offers made-to-order pieces only in colours they can be made in | Emerald lehenga for "green", not for "pink"; custom-colour lehenga for any colour | Pass |
| 9 | Filters by maximum price, cheapest first | Under $150 returns exactly the 5 in-stock pieces | Pass |
| 10 | Filters by occasion | Mehendi returns the 4 mehendi outfits | Pass |
| 11 | Leaves out sold-out products unless asked | SH-512 hidden by default, shown as out of stock on request | Pass |
| 12 | Never returns inactive products | Not in search or detail, even when asking for sold-out items | Pass |
| 13 | Caps results at the limit | Default 6, custom limit respected | Pass |
| 14 | Returns cards without private pricing or stock counts | No minimum price, no stock numbers in buyer data | Pass |
| 15 | Only searches the given merchant's catalogue | Merchant isolation | Pass |
| 16 | Parses query strings and tool input in major units | "200" means $200.00; limit capped at 20 | Pass |
| 17 | Rejects bad input with readable messages | Bad price, limit, currency or over-long text | Pass |
| 18 | Returns a buyer view of one product | Attributes with labels, per-variant availability and low stock, images | Pass |
| 19 | Finds any SKU the catalogue accepts | SKUs with `.` or `_` resolve (regression test) | Pass |
| 20 | Returns null for an unknown or malformed SKU | Not found, no path tricks | Pass |
| 21 | Searches over HTTP | `GET /api/shops/{shop}/products` returns JSON, `no-store` | Pass |
| 22 | Explains a bad query | 400 with the field named | Pass |
| 23 | Returns product detail and 404s for unknown products or shops | Detail route and not-found handling | Pass |

Live HTTP check against the production build: search, size and colour
filter, 400 on a bad price, 404 on an unknown product and shop, no
`minPrice` in responses, `no-store` and `nosniff` headers.

Mutation checks: ignoring stock for size filters, dropping the sold-out
filter, and ignoring colour each turned the suite red.
