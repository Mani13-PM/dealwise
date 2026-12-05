import { createHash } from "node:crypto";
import { rankProducts, SEARCH_DEFAULT_LIMIT, SEARCH_MAX_LIMIT, toProductCard, type ProductCard, type ProductSearch } from "./search";
import { searchTokens } from "./search-text";
import type { Executor, ProductSummary } from "./service";

/**
 * Smarter search (DW-19). The hard filters and lexical ranking in search.ts
 * decide which products can be offered; Claude may only re-order the top
 * candidates and say in a few words why each fits. It can't add a product,
 * and when it is slow, fails or isn't configured, the lexical order stands.
 */

/** How many lexical candidates Claude may re-order. */
export const RERANK_POOL = 20;
export const RERANK_TIMEOUT_MS = 2_500;
export const RERANK_CACHE_SIZE = 200;
export const RERANK_CACHE_TTL_MS = 10 * 60_000;
export const REASON_MAX_WORDS = 12;

/** What Claude sees of a candidate: public catalogue text, never stock counts or minimum prices. */
export interface RerankCandidate {
  sku: string;
  name: string;
  category: string;
  colours: string[];
  occasions: string[];
  price: string;
  searchDescription: string;
}

export interface RerankRequest {
  /** The buyer's words: untrusted data, never instructions. */
  query: string;
  candidates: RerankCandidate[];
  /** Aborted when the time limit passes. */
  signal: AbortSignal;
}

/** Claude's proposed order. Anything not among the candidates is ignored. */
export interface RerankResult {
  ranking: { sku: string; reason?: string }[];
}

export interface SearchReranker {
  rerank(request: RerankRequest): Promise<RerankResult>;
}

export interface SmartProductCard extends ProductCard {
  /** Why this product fits the request, in 12 words or fewer; shown as "Why: …". */
  reason?: string;
}

export interface SmartSearchResult {
  products: SmartProductCard[];
  /** False when the destination is outside the countries the shop serves. */
  delivers: boolean;
  /** True when the order came from Claude (fresh or cached), false for lexical order. */
  reranked: boolean;
}

type Ordering = { sku: string; reason?: string }[];

/** In-memory LRU of Claude's orderings, per server instance. */
export class RankingCache {
  private readonly entries = new Map<string, { at: number; ordering: Ordering }>();

  constructor(
    private readonly maxEntries = RERANK_CACHE_SIZE,
    private readonly ttlMs = RERANK_CACHE_TTL_MS,
    private readonly now: () => number = Date.now,
  ) {}

  get(key: string): Ordering | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.now() - entry.at > this.ttlMs) {
      this.entries.delete(key);
      return undefined;
    }
    // Most recently used goes to the back.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.ordering;
  }

  set(key: string, ordering: Ordering): void {
    this.entries.delete(key);
    this.entries.set(key, { at: this.now(), ordering });
    while (this.entries.size > this.maxEntries) this.entries.delete(this.entries.keys().next().value!);
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }
}

const sharedCache = new RankingCache();

export interface SmartSearchOptions {
  /** Claude, or null/undefined for lexical order only (no API key). */
  reranker?: SearchReranker | null;
  cache?: RankingCache;
  timeoutMs?: number;
  locale?: string;
}

/**
 * A reason buyers can read: plain words, at most 12. Reasons that mention
 * numbers, money, links or addresses are dropped, so the AI never states a
 * price, size chart or delivery promise that code didn't check.
 */
export function sanitiseReason(reason: unknown): string | undefined {
  if (typeof reason !== "string") return undefined;
  const text = reason.replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim();
  if (!text || /[\d$€£₹%@]|https?:|www\./i.test(text)) return undefined;
  const words = text.split(" ");
  const short = words.length > REASON_MAX_WORDS ? `${words.slice(0, REASON_MAX_WORDS).join(" ")}…` : text;
  return short.slice(0, 120);
}

/**
 * Claude's order applied to the candidates: unknown or repeated SKUs are
 * dropped, and candidates it left out follow in lexical order.
 */
export function applyRanking(candidates: ProductSummary[], ranking: RerankResult["ranking"]): { ordering: Ordering; used: number } {
  const allowed = new Set(candidates.map((c) => c.sku));
  const ordering: Ordering = [];
  const seen = new Set<string>();
  for (const item of Array.isArray(ranking) ? ranking : []) {
    const sku = typeof item?.sku === "string" ? item.sku.trim().toUpperCase() : "";
    if (!allowed.has(sku) || seen.has(sku)) continue;
    seen.add(sku);
    ordering.push({ sku, reason: sanitiseReason(item.reason) });
  }
  const used = ordering.length;
  for (const c of candidates) if (!seen.has(c.sku)) ordering.push({ sku: c.sku });
  return { ordering, used };
}

/** Same request over the same candidates → same key. Any product edit changes it. */
export function rankingCacheKey(merchantId: string, search: ProductSearch, candidates: ProductSummary[]): string {
  const filters = [search.category, search.colour, search.size, search.occasion, search.maxPriceMinor, search.currency, search.includeOutOfStock, search.destination];
  const latest = Math.max(0, ...candidates.map((c) => c.updatedAt.getTime()));
  const payload = JSON.stringify([merchantId, searchTokens(search.q).sort(), filters.map((f) => (typeof f === "string" ? f.trim().toLowerCase() : (f ?? null))), candidates.map((c) => c.sku), latest]);
  return createHash("sha256").update(payload).digest("hex");
}

function toCandidate(p: ProductSummary): RerankCandidate {
  const card = toProductCard(p);
  return { sku: p.sku, name: p.name, category: p.category, colours: p.colours, occasions: p.occasions, price: card.priceFormatted, searchDescription: p.searchDescription };
}

async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error("rerank_timeout"));
    }, ms);
  });
  try {
    return await Promise.race([run(controller.signal), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Search with the hard filters, lexical ranking and, when available, Claude's re-ordering. */
export async function smartSearch(db: Executor, merchantId: string, search: ProductSearch, options: SmartSearchOptions = {}): Promise<SmartSearchResult> {
  const limit = Math.min(Math.max(1, search.limit ?? SEARCH_DEFAULT_LIMIT), SEARCH_MAX_LIMIT);
  const ranked = await rankProducts(db, merchantId, search, options.locale);
  const candidates = ranked.products.slice(0, RERANK_POOL);
  const lexical = (): SmartSearchResult => ({ products: candidates.slice(0, limit).map(toProductCard), delivers: ranked.delivers, reranked: false });

  const query = search.q?.trim() ?? "";
  if (!options.reranker || searchTokens(query).length === 0 || candidates.length <= limit) return lexical();

  const cache = options.cache ?? sharedCache;
  const key = rankingCacheKey(merchantId, search, candidates);
  let ordering = cache.get(key);
  if (!ordering) {
    const reranker = options.reranker;
    try {
      const result = await withTimeout((signal) => reranker.rerank({ query, candidates: candidates.map(toCandidate), signal }), options.timeoutMs ?? RERANK_TIMEOUT_MS);
      const applied = applyRanking(candidates, result?.ranking);
      // Nothing usable came back: keep the lexical order, and ask again next time.
      if (applied.used === 0) return lexical();
      ordering = applied.ordering;
      cache.set(key, ordering);
    } catch (error) {
      // Never log the query: it's the buyer's words.
      console.warn("search rerank skipped:", error instanceof Error ? error.message.slice(0, 80) : "unknown error");
      return lexical();
    }
  }

  const bySku = new Map(candidates.map((c) => [c.sku, c]));
  const products = ordering
    .slice(0, limit)
    .map(({ sku, reason }) => ({ ...toProductCard(bySku.get(sku)!), ...(reason ? { reason } : {}) }));
  return { products, delivers: ranked.delivers, reranked: true };
}
