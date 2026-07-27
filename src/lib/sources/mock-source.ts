import { popularityRank, withOffers } from "../pricing";
import { PRODUCTS, PRODUCTS_BY_ID } from "../products";
import { cachedOffersFor, cachedOffersForMany } from "../scrape/cachedOffers";
import { applyFilters, runSearch, suggest } from "../search";
import type { Product, ProductDataSource, SearchOptions } from "../types";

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

  async trending(limit: number) {
    const top = [...PRODUCTS]
      .filter((product) => product.family === "device")
      .sort((a, b) => popularityRank(a) - popularityRank(b))
      .slice(0, limit);
    return this.withRealPrices(top);
  }

  async suggestions(query: string, limit: number) {
    return suggest(query, limit);
  }
}
