import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { DbHandle } from "@/lib/db/client";
import { merchants, products, searchSynonyms } from "@/lib/db/schema";
import { seedDemo } from "@/lib/demo/seed";
import { createTestDb } from "@/test/db";
import {
  DEFAULT_SYNONYMS,
  deleteSynonym,
  getProduct,
  listProducts,
  listSynonyms,
  parseProductSearch,
  PimError,
  RankingCache,
  RERANK_POOL,
  saveSynonym,
  searchProducts,
  seedDefaultSynonyms,
  smartSearch,
  type ProductSearch,
  type RerankRequest,
  type RerankResult,
  type SearchReranker,
} from "./index";

let handle: DbHandle;
let merchantId: string;
let cache: RankingCache;

beforeAll(async () => {
  handle = await createTestDb();
  merchantId = (await seedDemo(handle.db)).merchantId;
});
afterAll(async () => handle.close());
beforeEach(() => {
  cache = new RankingCache();
});

/** A fake Claude: records each request and answers with whatever the test gives it. */
function fakeReranker(answer: (req: RerankRequest) => RerankResult | Promise<RerankResult>) {
  const calls: RerankRequest[] = [];
  const reranker: SearchReranker = {
    async rerank(req) {
      calls.push(req);
      return answer(req);
    },
  };
  return { reranker, calls };
}

const skus = (cards: { sku: string }[]) => cards.map((c) => c.sku);
const smart = (search: ProductSearch, reranker: SearchReranker | null = null) => smartSearch(handle.db, merchantId, search, { reranker, cache });

/** Wedding outfits up to $150: seven candidates in the seeded catalogue, more than the limit of 3. */
const BUDGET_WEDDING: ProductSearch = { q: "wedding", maxPriceMinor: 15000, currency: "USD", limit: 3 };

describe("DW-19 smart search: ticket tests (fake AI)", () => {
  it("1. drops invented, sold-out and over-budget SKUs from Claude's order; the hard filters hold", async () => {
    const all = await listProducts(handle.db, merchantId);
    const soldOut = all.find((p) => p.availability === "out_of_stock")!;
    const overBudget = all.find((p) => p.price > 15000 && p.availability !== "out_of_stock")!;
    const lexical = await smart({ ...BUDGET_WEDDING, limit: RERANK_POOL });
    expect(lexical.products.length).toBeGreaterThan(BUDGET_WEDDING.limit!);
    const [a, b] = lexical.products.slice(-2).map((p) => p.sku);

    const { reranker, calls } = fakeReranker(() => ({
      ranking: [
        { sku: "XX-999", reason: "Invented" },
        { sku: soldOut.sku, reason: "Sold out" },
        { sku: overBudget.sku, reason: "Too dear" },
        { sku: b.toLowerCase(), reason: "Light and easy to wear all evening" },
        { sku: b, reason: "Repeated" },
        { sku: a, reason: "Costs $99, a steal" },
      ],
    }));
    const result = await smart(BUDGET_WEDDING, reranker);

    expect(result.reranked).toBe(true);
    expect(skus(result.products)).toEqual([b, a, lexical.products[0].sku]);
    expect(result.products[0].reason).toBe("Light and easy to wear all evening");
    expect(result.products[1].reason).toBeUndefined(); // a reason with a price is dropped
    expect(result.products[2].reason).toBeUndefined();
    for (const p of result.products) {
      expect(p.price).toBeLessThanOrEqual(15000);
      expect(p.availability).not.toBe("out_of_stock");
    }
    // Claude saw only the filtered candidates, as public summaries.
    expect(calls).toHaveLength(1);
    expect(calls[0].query).toBe("wedding");
    expect(skus(calls[0].candidates).sort()).toEqual(skus(lexical.products).sort());
    expect(Object.keys(calls[0].candidates[0]).sort()).toEqual(["category", "colours", "name", "occasions", "price", "searchDescription", "sku"]);
  });

  it("2. a timeout returns the lexical order within 3 seconds", async () => {
    let aborted = false;
    const { reranker } = fakeReranker(
      ({ signal }) =>
        new Promise<RerankResult>(() => {
          signal.addEventListener("abort", () => (aborted = true));
        }),
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const started = performance.now();
    const result = await smart(BUDGET_WEDDING, reranker);
    const elapsed = performance.now() - started;
    warn.mockRestore();

    expect(elapsed).toBeLessThan(3000);
    expect(result.reranked).toBe(false);
    expect(skus(result.products)).toEqual(skus(await searchProducts(handle.db, merchantId, BUDGET_WEDDING)));
    expect(aborted).toBe(true);
    // The buyer's words are never logged.
    expect(JSON.stringify(warn.mock.calls)).not.toContain("wedding");
  });

  it("3. synonyms: \"lengha for sangeet\" finds lehengas tagged festive, after those tagged sangeet", async () => {
    const results = await smart({ q: "lengha for sangeet", limit: 8 });
    const lehengas = results.products.filter((p) => p.category === "Lehenga").map((p) => p.sku);
    expect(lehengas.slice(0, 5)).toEqual(["LG-102", "LG-145", "LG-130", "LG-150", "LG-135"]);
    const festive = await getProduct(handle.db, merchantId, "LG-150");
    expect(festive!.style).toBe("Festive");
    expect(festive!.occasions).not.toContain("Sangeet");

    // Without the seller's search word, "sangeet" doesn't reach the festive lehengas.
    expect(skus((await smart({ q: "sangeet", category: "Lehenga" })).products)).toEqual(["LG-102", "LG-145", "LG-130", "LG-150", "LG-135"]);
    const [sangeet] = await handle.db.select().from(searchSynonyms).where(eq(searchSynonyms.term, "sangeet"));
    await deleteSynonym(handle.db, merchantId, sangeet.id);
    try {
      expect(skus((await smart({ q: "sangeet", category: "Lehenga" })).products)).toEqual(["LG-102", "LG-145", "LG-130"]);
    } finally {
      await saveSynonym(handle.db, merchantId, { term: "sangeet", expandsTo: sangeet.expandsTo });
    }
  });

  it("4. without an AI key the results are lexical and the same every run", async () => {
    const first = await smart(BUDGET_WEDDING);
    const second = await smart(BUDGET_WEDDING);
    expect(first.reranked).toBe(false);
    expect(first).toEqual(second);
    expect(skus(first.products)).toEqual(skus(await searchProducts(handle.db, merchantId, BUDGET_WEDDING)));
    expect(first.products.every((p) => !("reason" in p))).toBe(true);
  });

  it("5. the same search twice makes one AI call; a product edit or another query asks again", async () => {
    const { reranker, calls } = fakeReranker((req) => ({ ranking: [...req.candidates].reverse().map((c) => ({ sku: c.sku, reason: "Fits the occasion" })) }));
    const first = await smart(BUDGET_WEDDING, reranker);
    const again = await smart({ ...BUDGET_WEDDING, q: "  WEDDING " }, reranker);
    expect(calls).toHaveLength(1);
    expect(again).toEqual(first);
    expect(again.reranked).toBe(true);

    await smart({ ...BUDGET_WEDDING, q: "wedding dupatta" }, reranker);
    expect(calls).toHaveLength(2);

    // Any edit to a candidate changes the key, so stale orderings aren't reused.
    const top = first.products[0].sku;
    await handle.db.update(products).set({ updatedAt: new Date(Date.now() + 60_000) }).where(eq(products.sku, top));
    await smart(BUDGET_WEDDING, reranker);
    expect(calls).toHaveLength(3);
  });
});

describe("DW-19 smart search: when Claude isn't asked or isn't useful", () => {
  it("doesn't call Claude without query words, or when the candidates fit within the limit", async () => {
    const { reranker, calls } = fakeReranker(() => ({ ranking: [] }));
    await smart({ category: "Saree", limit: 2 }, reranker);
    await smart({ q: "for the", limit: 2 }, reranker);
    const few = await smart({ q: "wedding", maxPriceMinor: 15000, currency: "USD", limit: 10 }, reranker);
    expect(few.reranked).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it("falls back to lexical order when Claude fails, and doesn't cache the failure", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const failing = fakeReranker(() => {
      throw new Error("overloaded");
    });
    const result = await smart(BUDGET_WEDDING, failing.reranker);
    warn.mockRestore();
    expect(result.reranked).toBe(false);
    expect(skus(result.products)).toEqual(skus(await searchProducts(handle.db, merchantId, BUDGET_WEDDING)));
    expect(cache.size).toBe(0);
  });

  it("keeps lexical order when Claude returns nothing usable, and asks again next time", async () => {
    const { reranker, calls } = fakeReranker(() => ({ ranking: [{ sku: "ZZ-001" }, { sku: 42 as unknown as string }] }));
    const result = await smart(BUDGET_WEDDING, reranker);
    expect(result.reranked).toBe(false);
    await smart(BUDGET_WEDDING, reranker);
    expect(calls).toHaveLength(2);
    expect(cache.size).toBe(0);

    const garbage = fakeReranker(() => ({}) as RerankResult);
    expect((await smart(BUDGET_WEDDING, garbage.reranker)).reranked).toBe(false);
  });

  it("offers nothing outside the countries served, without asking Claude", async () => {
    const { reranker, calls } = fakeReranker(() => ({ ranking: [] }));
    const nowhere = await smart({ ...BUDGET_WEDDING, destination: "IN" }, reranker);
    expect(nowhere).toEqual({ products: [], delivers: false, reranked: false });
    expect(calls).toHaveLength(0);

    const uk = await smart({ ...parseProductSearch({ q: "wedding", destination: " gb " }, "USD") });
    expect(uk.delivers).toBe(true);
    expect(uk.products.length).toBeGreaterThan(0);
    expect(await searchProducts(handle.db, merchantId, { q: "wedding", destination: "IN" })).toEqual([]);
    expect(() => parseProductSearch({ destination: "USA" }, "USD")).toThrow(PimError);
  });

  it("follows the seller's countries served", async () => {
    const [shop] = await handle.db.select().from(merchants).where(eq(merchants.id, merchantId));
    await handle.db.update(merchants).set({ countriesServed: [...shop.countriesServed, "IN"] }).where(eq(merchants.id, merchantId));
    try {
      expect((await smart({ q: "wedding", destination: "IN" })).delivers).toBe(true);
    } finally {
      await handle.db.update(merchants).set({ countriesServed: shop.countriesServed }).where(eq(merchants.id, merchantId));
    }
  });
});

describe("DW-19 lexical scoring", () => {
  it("finds a word that only the search description has", async () => {
    const product = (await getProduct(handle.db, merchantId, "KS-425"))!;
    await handle.db.update(products).set({ searchDescription: `${product.searchDescription} zardozi zebrastripe` }).where(eq(products.id, product.id));
    try {
      expect(skus(await searchProducts(handle.db, merchantId, { q: "zebrastripe" }))).toEqual(["KS-425"]);
    } finally {
      await handle.db.update(products).set({ searchDescription: product.searchDescription }).where(eq(products.id, product.id));
    }
  });

  it("matches a multi-word expansion as a phrase: \"ethnic\" finds kurta sets and anarkalis", async () => {
    const found = await searchProducts(handle.db, merchantId, { q: "ethnic", limit: 20 });
    // Category matches (weight 3 × 0.9) outrank products that only say "ethnic" in their search description.
    expect(new Set(found.slice(0, 10).map((p) => p.category))).toEqual(new Set(["Kurta Set", "Anarkali"]));
    const kurtaSets = (await searchProducts(handle.db, merchantId, { category: "Kurta Set", limit: 20 })).map((p) => p.sku);
    expect(skus(found)).toEqual(expect.arrayContaining(kurtaSets));
  });

  it("finds sarees for \"saari\" only through the search word", async () => {
    const found = await searchProducts(handle.db, merchantId, { q: "saari", limit: 20 });
    const sarees = (await searchProducts(handle.db, merchantId, { category: "Saree", limit: 20 })).map((p) => p.sku);
    expect(skus(found).slice(0, sarees.length).sort()).toEqual([...sarees].sort());

    const [saari] = await handle.db.select().from(searchSynonyms).where(eq(searchSynonyms.term, "saari"));
    await deleteSynonym(handle.db, merchantId, saari.id);
    try {
      expect(await searchProducts(handle.db, merchantId, { q: "saari", limit: 20 })).toEqual([]);
    } finally {
      await saveSynonym(handle.db, merchantId, { term: "saari", expandsTo: saari.expandsTo });
    }
  });

  it("never matches on the colour bonus alone", async () => {
    expect(await searchProducts(handle.db, merchantId, { q: "tuxedo", colour: "pink" })).toEqual([]);
  });
});

describe("DW-19 search words", () => {
  it("seeds the defaults once and keeps the seller's own changes on re-seeding", async () => {
    const rows = await listSynonyms(handle.db, merchantId);
    expect(rows.map((r) => r.term).sort()).toEqual(DEFAULT_SYNONYMS.map((s) => s.term).sort());

    await saveSynonym(handle.db, merchantId, { term: "Shaadi", expandsTo: "wedding, bridal" });
    expect(await seedDefaultSynonyms(handle.db, merchantId)).toBe(0);
    await seedDemo(handle.db);
    const shaadi = (await listSynonyms(handle.db, merchantId)).find((r) => r.term === "shaadi");
    expect(shaadi?.expandsTo).toEqual(["wedding", "bridal"]);
    await saveSynonym(handle.db, merchantId, { term: "shaadi", expandsTo: ["wedding"] });
  });

  it("adds, replaces and removes a word, normalising what the seller typed", async () => {
    const saved = await saveSynonym(handle.db, merchantId, { term: "  Ghararas ", expandsTo: ["Sharara Set", " sharara set ", "", "gharara"] });
    expect(saved).toMatchObject({ term: "sharara", expandsTo: ["sharara set"] });
    const replaced = await saveSynonym(handle.db, merchantId, { term: "sharara", expandsTo: "palazzo set" });
    expect(replaced.id).toBe(saved.id);
    expect(replaced.expandsTo).toEqual(["palazzo set"]);
    expect(await deleteSynonym(handle.db, merchantId, saved.id)).toBe(true);
    expect(await deleteSynonym(handle.db, merchantId, saved.id)).toBe(false);
    expect(await deleteSynonym(handle.db, merchantId, "not-a-uuid")).toBe(false);
  });

  it("never touches another shop's words", async () => {
    const [other] = await handle.db.insert(merchants).values({ slug: "other-shop", name: "Other Shop", country: "US", contactEmail: "hi@other.example" }).returning();
    const theirs = await saveSynonym(handle.db, other.id, { term: "saari", expandsTo: "sari dress" });
    expect(await deleteSynonym(handle.db, merchantId, theirs.id)).toBe(false);
    expect((await listSynonyms(handle.db, merchantId)).find((r) => r.term === "saari")?.expandsTo).toEqual(["saree"]);
    expect(await listSynonyms(handle.db, other.id)).toHaveLength(1);
  });

  it("refuses words the database would refuse", async () => {
    await expect(saveSynonym(handle.db, merchantId, { term: "two words", expandsTo: "x y" })).rejects.toBeInstanceOf(PimError);
    await expect(saveSynonym(handle.db, merchantId, { term: "a", expandsTo: "saree" })).rejects.toBeInstanceOf(PimError);
  });
});
