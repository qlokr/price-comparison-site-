import "server-only";

import { scoreMatch, trustsBrandField } from "./priceFetcher";
import { readManyPrices } from "./priceCache";
import { skuFor } from "../data/store-skus";
import { STORE_IDS } from "../stores";
import type { CacheLookup } from "./priceCache";
import type { Product, StoreOffer } from "../types";

/**
 * Turns cached scraped prices into store offers, for server rendering.
 *
 * Reads the price cache **only** — never the network. A results page shows 20
 * products; fetching all four stores for each would be 80 outbound requests per
 * page view, which is exactly the abuse the rate limiter exists to prevent. So
 * the page shows what has already been fetched, and anything else stays empty
 * until someone asks for that specific product.
 *
 * Stale entries are included on purpose. A price from this morning is real and
 * useful; the UI labels its age rather than hiding it.
 *
 * ## One round trip, capped
 *
 * This used to read the in-process L1 synchronously, on the theory that a free
 * read beats a 292ms one. That was wrong in production: on Vercel almost every
 * request is a fresh process, so L1 was empty and the read returned null for
 * **35 of 36 cells** on a page whose prices were all sitting in Redis. The
 * page was free precisely because it found nothing.
 *
 * So the whole page is now read in a single pipelined `MGET`, and the wait is
 * capped by `CACHE_READ_BUDGET_MS`. Past the cap the page renders without
 * prices and the progressive `/api/prices` stream fills them in — cache latency
 * can slow the prices down, never the page.
 */

/**
 * How long a render will wait for the cache before giving up on it.
 *
 * **1000ms, and that is a symptom, not a preference.** The configured Upstash
 * instance is not co-located with this deployment: a steady-state `MGET` of a
 * full page is ~290ms, and the first few calls in a fresh process run
 * 863ms → 446ms before settling. A 400ms budget looked right against the
 * steady state and expired on every cold process — the exact case it mattered.
 *
 * This costs nothing at the top of the page: the shell renders at ~83ms either
 * way, because the read happens inside the results `<Suspense>` boundary. It
 * only decides whether prices arrive in the streamed HTML or a moment later
 * from `/api/prices`.
 *
 * The real fix is a Redis in the deployment's own region, where this is ~10ms
 * and the budget stops mattering. Lower it back toward 400ms after moving.
 */
function readBudgetMs(): number {
  const parsed = Number(process.env.CACHE_READ_BUDGET_MS ?? 1000);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1000;
}

function toOffer(product: Product, storeId: (typeof STORE_IDS)[number], hit: CacheLookup | null): StoreOffer {
  const offer = hit?.entry.offer;
  // A cache entry with no offer means the store was asked and had nothing;
  // no entry at all means nobody has looked yet.
  if (!offer) return { storeId, available: false, checked: hit != null };

  return {
    storeId,
    available: true,
    price: offer.price,
    // Drives the strike-through and the discount badge in `StoreCard`.
    wasPrice: offer.wasPrice,
    // Shipping is not on a search-results page, and inventing it would put a
    // fabricated number back into a total. Zero here means "not known", and
    // `total` is the price alone.
    shipping: 0,
    total: offer.price,
    inStock: offer.inStock,
    // Delivery time, rating and review count are not scraped. They were
    // generated before and are now simply absent — the UI omits those rows
    // rather than showing a plausible-looking guess.
    deliveryDays: 0,
    rating: 0,
    reviewCount: 0,
    // A mapped SKU is authoritative: it came from a human-verified URL,
    // whereas a scraped one was parsed off whatever the search matched.
    externalId: skuFor(product.id, storeId) ?? offer.externalId,
    // Carried, not re-fetched: this is the same cache entry the price came
    // from. It was being dropped here while every fetcher populated it — see
    // the field's note in `types.ts`.
    imageUrl: offer.imageUrl,
    exactVariant: offer.exactVariant,
    // What differs, not merely that something does.
    variantCapacity: offer.variantCapacity,
    condition: offer.condition,
    /**
     * Recomputed from the stored title when the entry predates the field.
     *
     * The alternative — treating an absent value as `"high"` — would let every
     * entry already in Redis keep the badge for up to `PRICE_CACHE_TTL_HOURS`,
     * so a confidence rule would take half a day to mean anything. This is a
     * pure function over two strings the page has already loaded, no extra cache
     * read, and it makes a rule change visible on the next render.
     */
    confidence:
      offer.confidence ??
      scoreMatch(product.name, offer.name, { baseModel: product.baseModel, statedBrand: trustsBrandField(offer.storeId) ? offer.brand : undefined }).confidence,
    /**
     * The age, carried from the entry this function already read.
     *
     * `hit.entry.fetchedAt` was sitting right here and being discarded, so the
     * server grid could not render an age and the shopper had to click to get
     * one. No second cache read — this is the same lookup.
     */
    fetchedAt: hit.entry.fetchedAt,
    stale: hit.stale,
  };
}

/** Four unavailable offers — the shape a cache miss or a timed-out read gives. */
function emptyFor(): StoreOffer[] {
  return STORE_IDS.map<StoreOffer>((storeId) => ({ storeId, available: false }));
}

/**
 * Offers for many products, in **one** cache round trip.
 *
 * Keyed by product id rather than returned positionally so a caller cannot
 * quietly pair the wrong offers with the wrong product.
 */
export async function cachedOffersForMany(
  products: Product[],
  /**
   * Overrides `CACHE_READ_BUDGET_MS` for callers whose latency is not the
   * page's.
   *
   * The default budget protects the *shell*: past it a results page renders
   * without prices and `/api/prices` streams them in, so the cost of waiting is
   * paid by the visitor looking at a blank grid. The home strip has no such
   * fallback — it renders only products that already have a price, so a read
   * that runs out of budget does not make the strip late, it makes the strip
   * **disappear**. It is also inside a `<Suspense>` boundary behind a skeleton
   * of exactly its own size, so being late costs nothing measurable and being
   * absent costs the whole section.
   */
  budgetMs = readBudgetMs(),
): Promise<Map<string, StoreOffer[]>> {
  const result = new Map<string, StoreOffer[]>();
  if (products.length === 0) return result;

  // Flat list of every cell on the page, in a stable order we can unpack.
  const pairs = products.flatMap((product) =>
    STORE_IDS.map((storeId) => ({ storeId, query: product.name })),
  );

  /**
   * `Promise.race` against the budget. The read is not cancelled — there is
   * nothing to cancel a REST call with here, and letting it finish still warms
   * L1 for the next render in this process.
   */
  const lookups = await Promise.race([
    readManyPrices(pairs),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), budgetMs)),
  ]);

  if (!lookups) {
    console.warn(
      `[cache] page read exceeded ${budgetMs}ms — rendering without prices, stream will fill`,
    );
    for (const product of products) result.set(product.id, emptyFor());
    return result;
  }

  products.forEach((product, productIndex) => {
    const base = productIndex * STORE_IDS.length;
    result.set(
      product.id,
      STORE_IDS.map((storeId, storeIndex) => toOffer(product, storeId, lookups[base + storeIndex])),
    );
  });

  return result;
}

/** Single-product convenience — still one round trip, of four keys. */
export async function cachedOffersFor(product: Product): Promise<StoreOffer[]> {
  const byId = await cachedOffersForMany([product]);
  return byId.get(product.id) ?? emptyFor();
}
