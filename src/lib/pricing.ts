import { STORE_IDS } from "./stores";
import type { AvailableOffer, Product, ProductWithOffers, StoreOffer } from "./types";

/**
 * Offer assembly.
 *
 * **There are no generated prices here.** This file used to synthesise four
 * plausible store offers per product by hashing the product id — useful for
 * building the UI, actively harmful once the site is in front of a shopper,
 * because an invented number is indistinguishable from a real one and does not
 * match what the store charges when you click through.
 *
 * Now a price exists only if a store was actually asked for it. When there is
 * no real price, the offer is `{ available: false }` and the UI renders an
 * empty cell. Empty is honest; a number is not.
 *
 * Live prices come from `src/lib/scrape/` and are layered on in
 * `cachedOffers.ts`, which reads the price cache without touching the network.
 */

/** Stable 32-bit hash, used only for deterministic ordering — never for prices. */
function hash(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Four unavailable offers, in `STORE_IDS` order. */
export function emptyOffers(): StoreOffer[] {
  return STORE_IDS.map<StoreOffer>((storeId) => ({ storeId, available: false }));
}

/**
 * Assembles a product with whatever offers are known.
 *
 * Callers pass real offers when they have them; the default is none, which is
 * the correct state for a product nobody has fetched a price for yet.
 */
export function withOffers(product: Product, offers: StoreOffer[] = emptyOffers()): ProductWithOffers {
  const buyable = offers.filter(
    (offer): offer is AvailableOffer => offer.available && offer.inStock,
  );
  const sorted = [...buyable].sort((a, b) => a.total - b.total);
  const bestOffer = sorted[0] ?? null;
  const maxSaving =
    sorted.length > 1
      ? Math.round((sorted[sorted.length - 1].total - sorted[0].total) * 100) / 100
      : 0;

  return {
    product,
    offers,
    bestOffer,
    maxSaving: Math.max(0, maxSaving),
    availableCount: offers.filter((offer) => offer.available).length,
  };
}

/** Stable "popularity" ordering, so the home page does not reshuffle. */
export function popularityRank(product: Product): number {
  return hash(`trend:${product.id}`);
}
