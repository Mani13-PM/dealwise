import { describe, expect, it } from "vitest";
import { expandTokens, SYNONYM_FACTOR } from "./search";
import { searchTokens, stem } from "./search-text";
import { applyRanking, RankingCache, rankingCacheKey, REASON_MAX_WORDS, sanitiseReason } from "./smart-search";
import type { ProductSummary } from "./service";
import { DEFAULT_SYNONYMS, MAX_EXPANSIONS, parseSynonymInput } from "./synonyms";
import { PimError } from "./errors";

const product = (sku: string, updatedAt = new Date("2026-12-01T00:00:00Z")) => ({ sku, updatedAt }) as ProductSummary;
const candidates = ["AK-210", "LG-102", "SR-301"].map((sku) => product(sku));

describe("DW-19 reasons shown to buyers", () => {
  it("keeps short plain reasons and cuts long ones to 12 words", () => {
    expect(sanitiseReason("  Soft pastel   colours suit a daytime sangeet ")).toBe("Soft pastel colours suit a daytime sangeet");
    const long = Array.from({ length: 20 }, (_, i) => `word${"abcdefghijklmnopqrst"[i]}`).join(" ");
    const cut = sanitiseReason(long)!;
    expect(cut.split(" ")).toHaveLength(REASON_MAX_WORDS);
    expect(cut.endsWith("…")).toBe(true);
  });

  it("drops reasons with prices, numbers, links, addresses or markup characters", () => {
    for (const bad of ["Only $99 today", "Ships in 3 days", "20% off", "See https://evil.example", "Visit www.evil.example", "Write to a@b.example", "Costs ₹5000"]) {
      expect(sanitiseReason(bad), bad).toBeUndefined();
    }
    expect(sanitiseReason("<b>Bold</b> choice")).toBe("b Bold /b choice");
    expect(sanitiseReason("")).toBeUndefined();
    expect(sanitiseReason("   ")).toBeUndefined();
    expect(sanitiseReason(42)).toBeUndefined();
    expect(sanitiseReason(undefined)).toBeUndefined();
  });
});

describe("DW-19 applying Claude's order", () => {
  it("keeps only candidate SKUs, once each, and appends the rest in lexical order", () => {
    const { ordering, used } = applyRanking(candidates, [
      { sku: " sr-301 ", reason: "Classic silk" },
      { sku: "XX-999", reason: "Invented" },
      { sku: "SR-301", reason: "Again" },
      { sku: null as unknown as string },
    ]);
    expect(used).toBe(1);
    expect(ordering).toEqual([{ sku: "SR-301", reason: "Classic silk" }, { sku: "AK-210" }, { sku: "LG-102" }]);
  });

  it("treats a missing or malformed ranking as nothing used", () => {
    expect(applyRanking(candidates, undefined as never).used).toBe(0);
    expect(applyRanking(candidates, "LG-102" as never).ordering.map((o) => o.sku)).toEqual(["AK-210", "LG-102", "SR-301"]);
  });
});

describe("DW-19 ranking cache", () => {
  it("evicts the least recently used entry beyond its size", () => {
    const cache = new RankingCache(2, 60_000);
    cache.set("a", [{ sku: "A" }]);
    cache.set("b", [{ sku: "B" }]);
    expect(cache.get("a")).toEqual([{ sku: "A" }]); // a is now the most recent
    cache.set("c", [{ sku: "C" }]);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBeDefined();
    expect(cache.get("c")).toBeDefined();
    expect(cache.size).toBe(2);
    cache.set("c", [{ sku: "C2" }]);
    expect(cache.size).toBe(2);
    expect(cache.get("c")).toEqual([{ sku: "C2" }]);
    cache.clear();
    expect(cache.size).toBe(0);
  });

  it("forgets entries after 10 minutes by default", () => {
    let now = 0;
    const cache = new RankingCache(undefined, undefined, () => now);
    cache.set("k", [{ sku: "A" }]);
    now = 10 * 60_000;
    expect(cache.get("k")).toBeDefined();
    now += 1;
    expect(cache.get("k")).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it("keys on the normalised query, the filters, the candidates and their last edit", () => {
    const key = (search: Parameters<typeof rankingCacheKey>[1], list = candidates, merchant = "m1") => rankingCacheKey(merchant, search, list);
    const base = key({ q: "Pink lehenga", size: "M" });
    expect(key({ q: "lehenga  PINK!", size: "m " })).toBe(base);
    expect(key({ q: "pink lehenga", size: "L" })).not.toBe(base);
    expect(key({ q: "pink lehenga", size: "M", destination: "GB" })).not.toBe(base);
    expect(key({ q: "pink lehenga", size: "M" }, candidates.slice(0, 2))).not.toBe(base);
    expect(key({ q: "pink lehenga", size: "M" }, [...candidates.slice(0, 2), product("SR-301", new Date("2026-12-02T00:00:00Z"))])).not.toBe(base);
    expect(key({ q: "pink lehenga", size: "M" }, candidates, "m2")).not.toBe(base);
  });
});

describe("DW-19 search words: parsing", () => {
  it("normalises the buyer's word and the phrases", () => {
    expect(parseSynonymInput({ term: " Saaris ", expandsTo: "Saree, saree ,  Silk SAREE" })).toEqual({ term: "saari", expandsTo: ["saree", "silk saree"] });
    expect(parseSynonymInput({ term: "kurtis", expandsTo: ["Kurta Set"] })).toEqual({ term: "kurta", expandsTo: ["kurta set"] });
  });

  it("lists every problem at once", () => {
    try {
      parseSynonymInput({ term: "two words", expandsTo: ` , ${"x".repeat(41)}` });
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(PimError);
      expect((error as PimError).issues).toHaveLength(3);
    }
    expect(() => parseSynonymInput({ term: "", expandsTo: "saree" })).toThrow(/one word/);
    expect(() => parseSynonymInput({ term: "a", expandsTo: "saree" })).toThrow(/2 to 30/);
    expect(() => parseSynonymInput({ term: "x".repeat(31), expandsTo: "saree" })).toThrow(/2 to 30/);
    expect(() => parseSynonymInput({ term: "saari", expandsTo: "saari" })).toThrow(/other than/);
    const many = Array.from({ length: MAX_EXPANSIONS + 1 }, (_, i) => `word${"abcdefghij"[i]}`);
    expect(() => parseSynonymInput({ term: "many", expandsTo: many })).toThrow(/at most/);
  });

  it("has valid defaults that don't repeat the built-in spellings", () => {
    for (const s of DEFAULT_SYNONYMS) expect(parseSynonymInput(s).term).toBe(s.term);
    expect(new Set(DEFAULT_SYNONYMS.map((s) => s.term)).size).toBe(DEFAULT_SYNONYMS.length);
  });
});

describe("DW-19 query words", () => {
  it("folds plurals before built-in spellings", () => {
    expect(stem("ghararas")).toBe("sharara");
    expect(stem("saris")).toBe("saree");
    expect(stem("sarees")).toBe("saree");
    expect(stem("lengha")).toBe("lehenga");
    expect(stem("dress")).toBe("dress");
    expect(searchTokens("Lenghas for a SANGEET")).toEqual(["lehenga", "sangeet"]);
  });

  it("expands each word with the shop's phrases, the word itself first", () => {
    const map = new Map([["ethnic", [["kurta", "set"], ["anarkali"]]]]);
    expect(expandTokens(["ethnic", "pink"], map)).toEqual([[["ethnic"], ["kurta", "set"], ["anarkali"]], [["pink"]]]);
    expect(SYNONYM_FACTOR).toBeLessThan(1);
    expect(3 * SYNONYM_FACTOR).toBeGreaterThan(2); // a synonym never drops below the next field
  });
});
