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
/**
 * Whether an offer may take part in the cheapest comparison.
 *
 * **A smaller device is not a cheaper offer for the queried device.** Amazon
 * answered a 256GB query with `iPhone 16 (128 GB)` at 3,020, correctly labelled
 * as a different variant — and then took «السعر الأرخص» from Jarir's genuine
 * 256GB at 3,599. The badge was ranking two different products against each
 * other, so the headline number on the page was for something the shopper had
 * not asked for. Same argument for a refurbished unit: a real price, for a
 * different thing.
 *
 * Such rows are still **displayed** — they are real prices and a shopper may
 * well want the cheaper capacity. They are only barred from the comparison, and
 * from the saving delta, which must be computed over the same set as the badge
 * or it quotes a difference between incomparable rows.
 *
 * Shared by the server grid (`withOffers`) and the live grid (`PriceSection`)
 * deliberately: two copies of this rule is how the two grids would disagree
 * about which card is green.
 */
export function isComparableOffer(offer: {
  inStock?: boolean;
  exactVariant?: boolean;
  condition?: "refurbished";
  confidence?: "high" | "medium" | "low";
}): boolean {
  return (
    offer.inStock !== false &&
    offer.exactVariant !== false &&
    offer.condition === undefined &&
    /**
     * Only a `high`-confidence row may take the badge or enter the delta.
     *
     * Same argument as the variant rule above, one field over: «السعر الأرخص» is
     * a claim that this is the cheapest price *for this product*, and a row we
     * have labelled «تطابق محتمل» has not established that it is this product.
     * A `medium` row is still displayed — it is a real price and probably the
     * right one — it simply cannot be the headline.
     *
     * `undefined` counts as high so nothing regresses for an offer built before
     * the field existed; `cachedOffers` recomputes it for cached entries, so in
     * practice only a freshly built offer can reach here without one.
     */
    (offer.confidence ?? "high") === "high"
  );
}

/**
 * Whether a price may be shown at all.
 *
 * `low` confidence means the listing never confirmed the product line, so the
 * number cannot be attributed to what the shopper asked for. The card renders
 * «لم نتمكن من تأكيد المنتج» and a link to the store's own search instead —
 * withholding beats guessing, and offering the search keeps the shopper moving.
 */
export function isShowableOffer(offer: { confidence?: "high" | "medium" | "low" }): boolean {
  return (offer.confidence ?? "high") !== "low";
}

export function withOffers(product: Product, offers: StoreOffer[] = emptyOffers()): ProductWithOffers {
  /**
   * Note the order: comparability is decided **before** any price ranking runs.
   * A variant row can therefore never be the minimum, the maximum, or a member
   * of the set a plausibility check would be applied to — it is not in the set
   * at all. With no exact-spec offer anywhere, `bestOffer` is null and the UI
   * shows no badge, which is the correct answer when there is nothing valid to
   * compare.
   */
  const buyable = offers.filter(
    (offer): offer is AvailableOffer => offer.available && isComparableOffer(offer),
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
