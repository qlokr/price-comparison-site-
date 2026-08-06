import { popularityRank, withOffers } from "../pricing";
import { PRODUCTS, PRODUCTS_BY_ID } from "../products";
import { cachedOffersFor, cachedOffersForMany } from "../scrape/cachedOffers";
import { applyFilters, runSearch, suggest } from "../search";
import { trendingCandidates } from "../searchLog";
import type { Product, ProductDataSource, ProductWithOffers, SearchOptions } from "../types";

/**
 * Catalogue-backed data source.
 *
 * The catalogue supplies **products** — names, specs, brands, the things that
 * make search work. It no longer supplies prices: those come from
 * `src/lib/scrape/` and only exist for products a store was actually asked
 * about. Everything else renders as an empty price cell.
 *
 * `isMock` is false because nothing here is pretend any more. A product with no
 * price shows no price, which is a true statement about what we know.
 */
/**
 * How long the strip will wait on the price cache. Deliberately longer than the
 * page's `CACHE_READ_BUDGET_MS`.
 *
 * Measured cause: the pool is ~48 products, so ~240 keys in one `MGET`, and the
 * configured Upstash is not co-located with the app — the first calls in a
 * fresh process run 863ms → 446ms before settling. Against the 1000ms page
 * budget that read intermittently expired, every offer came back unavailable,
 * no product qualified and **the entire trending section vanished**. It is in a
 * `<Suspense>` boundary behind a same-size skeleton, so the only thing this
 * buys back is a few hundred milliseconds of streaming, and the only thing it
 * costs is that the section is occasionally a moment late instead of missing.
 *
 * Like the page budget, this is a symptom of Redis living in another region and
 * should come back down once it does not.
 */
const TRENDING_READ_BUDGET_MS = 3000;

/**
 * The rescue pool is the **whole catalogue**, and the size is the point.
 *
 * A bounded sample was the first attempt and its own test killed it: with 120
 * products of 681, a priced product outside both the curated pool and the
 * sample still rendered an empty strip — which is the defect, not a fix for
 * it. "Never empty" cannot be promised by a rule that only looks at a fifth of
 * the shelf.
 *
 * It costs one `MGET` of ~2,000 keys, about a second against the current
 * out-of-region Upstash, and it runs **only when the strip would otherwise
 * render nothing**. The section sits behind a `<Suspense>` boundary with a
 * same-size skeleton, so the cost is a moment of skeleton on the rare cold
 * path, against a permanently missing section.
 */
const RESCUE_POOL_SIZE = Number.POSITIVE_INFINITY;

export class MockProductDataSource implements ProductDataSource {
  readonly isMock = false;

  /**
   * Attaches real cached prices to a page of products in **one** cache read.
   *
   * Batched rather than per-product: `cachedOffersFor` in a `.map()` would be
   * one round trip per product, which against a remote cache is the difference
   * between 292ms and 23 seconds for a full page.
   */
  private async withRealPrices(products: Product[]) {
    const offers = await cachedOffersForMany(products);
    return products.map((product) => withOffers(product, offers.get(product.id)));
  }

  async search({ query, limit = 24, offset = 0, ...filters }: SearchOptions) {
    const { matches, brandFacets, categoryFacets, priceBounds } = runSearch(query, filters);
    const filtered = applyFilters(matches, filters);

    return {
      items: await this.withRealPrices(filtered.slice(offset, offset + limit)),
      total: filtered.length,
      brandFacets,
      categoryFacets,
      priceBounds,
    };
  }

  async getById(productId: string) {
    const product = PRODUCTS_BY_ID.get(productId);
    return product ? withOffers(product, await cachedOffersFor(product)) : null;
  }

  /**
   * The home strip: products people actually searched, **that have a price**.
   *
   * Both halves of that are new. The old list was the top `limit` products by
   * `popularityRank` — a hash, so neither trending nor priced, and on the real
   * cache three of eight cards read «السعر غير متاح». A trending section whose
   * cards cannot show a price is worse than a shorter one, so the filter is
   * `bestOffer != null`: exactly the test the card renders on, which means a
   * card can no longer qualify here and come out empty there.
   *
   * **Fewer cards rather than padding.** The pool is walked in rank order and
   * stops at `limit`; if only four products are priced, four cards ship.
   *
   * One `cachedOffersForMany` over a bounded pool, so this is one round trip —
   * the per-product read this file's own comment warns about would be ~120
   * sequential lookups.
   */
  async trending(limit: number) {
    const pool = await trendingCandidates(Math.max(limit * 4, 24));
    const priced = await this.pricedFrom(pool, limit);
    if (priced.length > 0) return priced;

    /**
     * The rescue pool, and the reason the strip could render empty at all.
     *
     * Two requirements pull against each other: *only* show products with a
     * usable price, and *never* render an empty strip. The curated fallback
     * satisfies neither on its own — it is a fixed list of products, and
     * whether any of them is priced is not something the list can control. The
     * home page went to a bare heading with nothing under it because all 24
     * pooled products had no cached price; measured at the time, the price
     * cache held **0 of 2,043** cells.
     *
     * So when the ranked and curated pools yield nothing, this asks a wider
     * bounded slice of the catalogue instead. That makes the guarantee
     * honest and precise: **the strip is empty only if nothing in the whole
     * sampled slice has a price**, rather than whenever the eight curated
     * queries happen to be cold.
     *
     * Ordered by `popularityRank` — the existing stable hash — so which cards
     * appear is deterministic rather than a different set on every instance.
     * See `RESCUE_POOL_SIZE` for why it reads the whole catalogue and what
     * that costs.
     */
    const rescue = [...PRODUCTS]
      .sort((a, b) => popularityRank(a) - popularityRank(b))
      .slice(0, RESCUE_POOL_SIZE);
    return this.pricedFrom(rescue, limit);
  }

  /** Products from `pool` that have a usable price, in pool order, capped. */
  private async pricedFrom(pool: Product[], limit: number) {
    if (pool.length === 0) return [];
    const offers = await cachedOffersForMany(pool, TRENDING_READ_BUDGET_MS);
    const priced: ProductWithOffers[] = [];
    for (const product of pool) {
      if (priced.length >= limit) break;
      const item = withOffers(product, offers.get(product.id));
      if (item.bestOffer) priced.push(item);
    }
    return priced;
  }

  async suggestions(query: string, limit: number) {
    return suggest(query, limit);
  }
}
