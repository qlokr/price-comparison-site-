import "server-only";

import { cached, forget } from "./cache";
import { MockProductDataSource } from "./sources/mock-source";
import type {
  ProductDataSource,
  ProductWithOffers,
  SearchOptions,
  SearchResult,
} from "./types";

/**
 * Single place that decides where prices come from.
 *
 * To go live: implement `ProductDataSource` (e.g. `DatabaseProductDataSource`
 * reading an `offers` table refreshed by a background job) and return it here
 * when `DATA_SOURCE=database`. Nothing else in the app needs to change.
 */
let instance: ProductDataSource | null = null;

export function getDataSource(): ProductDataSource {
  if (instance) return instance;

  switch (process.env.DATA_SOURCE) {
    case "database":
      // TODO: return new DatabaseProductDataSource();
      console.warn("[data-source] DATA_SOURCE=database is not implemented yet; using seeded data.");
      instance = new MockProductDataSource();
      break;
    default:
      instance = new MockProductDataSource();
  }

  return instance;
}

/**
 * Whether prices come from a stand-in source.
 *
 * Now always false: there is no seeded-price source left to distinguish from a
 * real one. Prices are either scraped or absent, so the old "أسعار تجريبية"
 * banner has been replaced by a notice that explains *empty* cells instead.
 * Kept because `ProductDataSource` still carries the flag and a future source
 * (a staging fixture, a partner feed under test) may legitimately set it.
 */
export function isMockDataSource(): boolean {
  return getDataSource().isMock;
}

/** Cached search entry point used by pages and API routes. */
export async function searchProducts(options: SearchOptions): Promise<SearchResult> {
  const source = getDataSource();
  const startedAt = Date.now();
  const query = options.query.trim();
  const { limit = 24, offset = 0, category, brands, minPrice, maxPrice } = options;

  const key = [
    "search",
    query.toLowerCase(),
    category ?? "all",
    (brands ?? []).join("|") || "all",
    minPrice ?? "-",
    maxPrice ?? "-",
    limit,
    offset,
  ].join(":");

  const result = await cached(key, () =>
    source.search({ query, limit, offset, category, brands, minPrice, maxPrice }),
  );

  return {
    query,
    ...result,
    tookMs: Date.now() - startedAt,
    isMockData: source.isMock,
  };
}

export async function getTrending(limit = 8): Promise<ProductWithOffers[]> {
  const key = `trending:${limit}`;
  const items = await cached(key, () => getDataSource().trending(limit));

  /**
   * An empty strip is not cached.
   *
   * `trending()` returns only products with a usable price, so `[]` means
   * either the catalogue genuinely has none warmed yet or — far more often —
   * one price-cache read ran out of budget. The two are indistinguishable here,
   * and memoising the second for `SEARCH_CACHE_TTL_SECONDS` turns a 300ms blip
   * into five minutes with no trending section at all, for every visitor served
   * by that instance. Retrying costs one cache read; keeping it costs the
   * section.
   */
  if (items.length === 0) forget(key);
  return items;
}

export async function getProduct(productId: string): Promise<ProductWithOffers | null> {
  return cached(`product:${productId}`, () => getDataSource().getById(productId));
}

export async function getSuggestions(query: string, limit = 6): Promise<string[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  return cached(`suggest:${trimmed.toLowerCase()}:${limit}`, () =>
    getDataSource().suggestions(trimmed, limit),
  );
}
