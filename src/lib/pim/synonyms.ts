import { and, asc, eq } from "drizzle-orm";
import { searchSynonyms, type SearchSynonym } from "@/lib/db/schema";
import { PimError } from "./errors";
import { normalise, stem, words } from "./search-text";
import type { Executor } from "./service";

/**
 * The seller's search words (DW-19): a buyer's word on the left also finds
 * products described with the words on the right. Applied one level deep;
 * an expansion is never expanded again.
 */

export const MAX_EXPANSIONS = 8;
export const MAX_EXPANSION_LENGTH = 40;

/**
 * Seeded for every demo shop; the seller can change or remove them. Spellings
 * such as lengha, lehnga, sari and kurti are built in (search-text.ts).
 */
export const DEFAULT_SYNONYMS: { term: string; expandsTo: string[] }[] = [
  { term: "saari", expandsTo: ["saree"] },
  { term: "ethnic", expandsTo: ["kurta set", "anarkali"] },
  { term: "sangeet", expandsTo: ["festive"] },
  { term: "shaadi", expandsTo: ["wedding"] },
  { term: "dulhan", expandsTo: ["bridal"] },
  { term: "sagai", expandsTo: ["engagement"] },
  { term: "mehndi", expandsTo: ["mehendi"] },
  { term: "chunni", expandsTo: ["dupatta"] },
  { term: "odhni", expandsTo: ["dupatta"] },
  { term: "shrug", expandsTo: ["jacket"] },
];

export interface SynonymInput {
  term: string;
  /** Phrases, as a list or one comma-separated string. */
  expandsTo: string[] | string;
}

/** Validates and normalises a search word. Throws PimError("validation") with every problem. */
export function parseSynonymInput(input: SynonymInput): { term: string; expandsTo: string[] } {
  const errors: string[] = [];
  const termWords = words(input.term ?? "");
  if (termWords.length !== 1) errors.push("Buyer's word: enter one word, such as saari");
  const term = termWords[0] ?? "";
  if (termWords.length === 1 && !/^[a-z0-9]{2,30}$/.test(term)) errors.push("Buyer's word: use 2 to 30 letters or digits");

  const raw = Array.isArray(input.expandsTo) ? input.expandsTo : String(input.expandsTo ?? "").split(",");
  const expandsTo: string[] = [];
  for (const phrase of raw) {
    const clean = normalise(phrase);
    if (!clean) continue;
    if (clean.length > MAX_EXPANSION_LENGTH) {
      errors.push(`Also finds: "${phrase.trim().slice(0, MAX_EXPANSION_LENGTH)}…" is longer than ${MAX_EXPANSION_LENGTH} characters`);
      continue;
    }
    if (clean.split(" ").map(stem).join(" ") === term) continue;
    if (!expandsTo.includes(clean)) expandsTo.push(clean);
  }
  if (expandsTo.length === 0) errors.push("Also finds: enter at least one word or phrase other than the buyer's word");
  if (expandsTo.length > MAX_EXPANSIONS) errors.push(`Also finds: at most ${MAX_EXPANSIONS} phrases`);

  if (errors.length) throw new PimError("validation", errors);
  return { term, expandsTo };
}

export async function listSynonyms(db: Executor, merchantId: string): Promise<SearchSynonym[]> {
  return db.select().from(searchSynonyms).where(eq(searchSynonyms.merchantId, merchantId)).orderBy(asc(searchSynonyms.term));
}

/** Adds a search word, or replaces what an existing one expands to. */
export async function saveSynonym(db: Executor, merchantId: string, input: SynonymInput): Promise<SearchSynonym> {
  const { term, expandsTo } = parseSynonymInput(input);
  const [row] = await db
    .insert(searchSynonyms)
    .values({ merchantId, term, expandsTo })
    .onConflictDoUpdate({ target: [searchSynonyms.merchantId, searchSynonyms.term], set: { expandsTo, updatedAt: new Date() } })
    .returning();
  return row;
}

/** Removes one of this merchant's search words. Returns false when there was none. */
export async function deleteSynonym(db: Executor, merchantId: string, id: string): Promise<boolean> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return false;
  const rows = await db.delete(searchSynonyms).where(and(eq(searchSynonyms.merchantId, merchantId), eq(searchSynonyms.id, id))).returning({ id: searchSynonyms.id });
  return rows.length > 0;
}

/** Adds the default search words the shop doesn't have yet; never overwrites the seller's. */
export async function seedDefaultSynonyms(db: Executor, merchantId: string): Promise<number> {
  const values = DEFAULT_SYNONYMS.map((s) => ({ merchantId, ...parseSynonymInput(s) }));
  const rows = await db.insert(searchSynonyms).values(values).onConflictDoNothing().returning({ id: searchSynonyms.id });
  return rows.length;
}

/** Each term's expansions as word lists, ready for matching: "kurta sets" → ["kurta", "set"]. */
export type SynonymMap = Map<string, string[][]>;

export async function loadSynonymMap(db: Executor, merchantId: string): Promise<SynonymMap> {
  const rows = await db.select({ term: searchSynonyms.term, expandsTo: searchSynonyms.expandsTo }).from(searchSynonyms).where(eq(searchSynonyms.merchantId, merchantId));
  return new Map(rows.map((r) => [r.term, r.expandsTo.map(words).filter((w) => w.length > 0)]));
}
