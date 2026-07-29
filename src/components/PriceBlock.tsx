import { discountPercent, formatPrice } from "@/lib/format";

/**
 * The price, and what it costs you to pick this store instead of the cheapest.
 *
 * Extracted for the same reason `OfferNotes` was: `StoreCard` and
 * `LiveStoreCard` held two copies of this markup, under a comment asking the
 * next person to keep them identical. A comment is not a mechanism — one offer
 * rendering two ways reads as an unreliable price even when the number is right.
 *
 * **The delta is the point.** The page already knows the spread (`maxSaving` is
 * computed and shown once, at the top), but each card made the shopper do the
 * subtraction themselves across four columns. «+٣٥٠ ر.س عن الأرخص» is the
 * comparison the page exists to make, stated where the decision happens.
 */
export function PriceBlock({
  price,
  wasPrice,
  isCheapest,
  cheapestTotal,
  comparable,
}: {
  price: number;
  wasPrice?: number;
  isCheapest: boolean;
  /** The cheapest comparable total on this product, when there is one. */
  cheapestTotal?: number;
  /**
   * Whether this offer is in the comparison at all — `isComparableOffer`, from
   * the caller so the rule stays in one place. A different capacity or a
   * refurbished unit is a real price for a *different thing*, so quoting its
   * distance from the cheapest would compare two products, which is exactly
   * what bars it from the badge and the saving figure.
   */
  comparable: boolean;
}) {
  const discount = discountPercent(price, wasPrice);
  const delta =
    !isCheapest && comparable && cheapestTotal !== undefined
      ? Math.round((price - cheapestTotal) * 100) / 100
      : 0;

  return (
    <>
      <div className="mt-3 flex items-baseline gap-1.5">
        <span
          className={`ltr-nums text-2xl font-bold tabular-nums tracking-tight ${
            isCheapest ? "text-deal-700 dark:text-deal-300" : ""
          }`}
        >
          {formatPrice(price)}
        </span>
        <span className="text-xs font-medium text-muted">ر.س</span>
      </div>

      {wasPrice && (
        <div className="mt-1 flex items-center gap-2">
          <span className="ltr-nums text-xs text-muted line-through tabular-nums">
            {formatPrice(wasPrice)}
          </span>
          {discount !== null && (
            <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[11px] font-bold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
              خصم {discount}%
            </span>
          )}
        </div>
      )}

      {/* Only ever a positive number: this card is not the cheapest, so it is
          dearer by definition. Muted, because it is the reason *not* to pick
          this row and should not compete with the price itself. */}
      {delta > 0 && (
        <p className="mt-1 text-[11px] font-medium text-muted">
          <span className="ltr-nums tabular-nums">+{formatPrice(delta)}</span> ر.س عن الأرخص
        </p>
      )}
    </>
  );
}
