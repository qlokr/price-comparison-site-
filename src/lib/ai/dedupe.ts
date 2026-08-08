/**
 * Two generated names must never show the same store row twice.
 *
 * «AOC 24" VA FHD 180Hz», «ASUS 24" IPS FHD 180Hz» and «Gigabyte 24" IPS FHD
 * 180Hz» all resolved to the *same three rows* — an EaseElectra at 389, a SHARX
 * at 662 and an unbranded monitor at 359.98 — and the page printed them as
 * three different products with one set of prices. That is incoherent whatever
 * caused it: three cards showing one product claims a comparison that does not
 * exist.
 *
 * Kept out of the component so it can be tested without a DOM — see
 * `scripts/test-aisearch.ts`. Structurally typed rather than importing the
 * component's `LiveResult`, so it reads only the three fields it needs.
 */

export interface DedupeRow {
  storeId: string;
  offer: { name: string; price: number } | null;
}

/**
 * Blank every store cell whose row an **earlier** name already claimed.
 *
 * First claim wins, and the order is the display order: the model returns
 * closest match first, so the earlier card is the better-supported name and the
 * rule is visible on screen rather than arbitrary.
 *
 * Per **store cell**, not per product. Two genuinely different products can
 * share one store's row — a store stocking only one of them answers both
 * queries with it — while differing everywhere else, and dropping a whole card
 * for that would throw away real prices. A card left with no prices at all is
 * dropped by `mergedAway` below.
 *
 * Keyed on `(store, title, price)` rather than on the title alone: one store
 * legitimately lists the same title at two prices (two sellers), and those are
 * two rows.
 */
export function dedupeRows<T extends DedupeRow>(lists: (T[] | undefined)[]): (T[] | undefined)[] {
  const claimed = new Set<string>();
  return lists.map((rows) =>
    rows?.map((row) => {
      if (!row.offer) return row;
      const key = `${row.storeId}|${row.offer.name}|${row.offer.price}`;
      if (claimed.has(key)) return { ...row, offer: null, source: "none" };
      claimed.add(key);
      return row;
    }),
  );
}

/** Did this name have prices before deduplication and none after? */
export function mergedAway(before: DedupeRow[] | undefined, after: DedupeRow[] | undefined): boolean {
  return Boolean(before?.some((r) => r.offer) && !after?.some((r) => r.offer));
}
