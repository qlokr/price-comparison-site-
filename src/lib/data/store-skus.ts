import type { StoreId } from "../types";
import { DISCOVERED_SKUS, type DiscoveredEntry } from "./discovered-skus";

/**
 * Known store-side SKUs, keyed by catalogue product id.
 *
 * **This is the highest-value data in the project.** A SKU turns two guesses
 * into facts:
 *
 *  1. **Prices become exact.** Without one, we search the store by name and
 *     hope the top result is the right product — the source of every wrong
 *     variant, accessory mismatch and empty cell so far. With one, we fetch
 *     `/dp/<ASIN>` directly: the right product, its real price, its real stock.
 *  2. **Deep links start working.** `buildAffiliateUrl()` prefers the product
 *     template over the search template when an id is present, so shoppers land
 *     on the product page instead of a search results page.
 *
 * ## Adding entries
 *
 * Paste the ASIN from any Amazon product URL — `amazon.sa/dp/B0DXR4ZKFS?...`
 * gives `B0DXR4ZKFS`. The tracking parameters (`tag`, `linkId`, `linkCode`,
 * `ref_`) are **not** stored here: the affiliate tag is applied at redirect time
 * from `AMAZON_AFFILIATE_TAG`, so it stays in one place and out of the repo.
 *
 * Only ever paste an id from a real URL. A fabricated ASIN sends shoppers to a
 * hard 404 — `undefined` correctly degrades to a working store search instead.
 */
export type StoreSkuMap = Partial<Record<StoreId, string>>;

export const STORE_SKUS: Record<string, StoreSkuMap> = {
  // Verified 2026-07-25: "جوال ابل ايفون 16e (128 جيجابايت)، أسود" — SAR 2,109.95.
  "iphone-16e-128": { amazon: "B0DXR4ZKFS" },

  // Jarir ids are the URL **slug**, not the numeric SKU — products live at
  // `/apple-iphone-16-smartphones-642516.html`, and `/642516.html` is not a
  // page. A SKU is what switches Jarir to its product page, which is the only
  // place it publishes `regular_price` next to `final_price` (i.e. discounts).
  "iphone-16-128": { jarir: "apple-iphone-16-smartphones-642516" },
};

/**
 * SKUs found by `npm run discover:skus`, which searches each store once per
 * product and writes down what it matched.
 *
 * Kept in a separate generated file so a machine-guessed id is never confused
 * with a hand-verified one, and so regenerating it never touches curated data.
 * Each entry carries the store's own product title, which is what makes a wrong
 * guess reviewable rather than invisible.
 */

const discovered = DISCOVERED_SKUS;

/**
 * The store's own id for a product, when we know it.
 *
 * A hand-entered SKU always wins: it came from a human opening the page, while
 * a discovered one came from the same search heuristic that gets variants wrong.
 */
export function skuFor(productId: string, storeId: StoreId): string | undefined {
  return STORE_SKUS[productId]?.[storeId] ?? discovered[productId]?.[storeId]?.sku;
}

/** What a discovered SKU matched, for review tooling. */
export function discoveredMatch(productId: string, storeId: StoreId): DiscoveredEntry | undefined {
  return discovered[productId]?.[storeId];
}

/** How many products have a SKU for a given store — used by the coverage script. */
export function skuCount(storeId: StoreId): number {
  return Object.values(STORE_SKUS).filter((entry) => entry[storeId]).length;
}
