import { formatPrice } from "@/lib/format";
import { getStore } from "@/lib/stores";
import type { StoreId } from "@/lib/types";

/**
 * The gap between the four numbers, as a shape rather than a sentence.
 *
 * «فرق حتى 151.00 ر.س» is accurate and tells a shopper nothing about *where*
 * the difference sits: three stores clustered with one outlier and four stores
 * evenly spread produce the same sentence and call for completely different
 * decisions. Each comparable offer gets a dot on a cheapest→dearest track, so
 * "they are all much the same" and "one of these is far cheaper" are
 * distinguishable at a glance, which is the whole job of the page.
 *
 * Rendered only for two or more comparable offers — a single dot is not a
 * spread, and a track with nothing to compare against is decoration.
 *
 * Shared by the cached grid and the live grid on purpose. Two implementations
 * of the same summary is how the two ended up disagreeing about which card is
 * green.
 *
 * RTL: the track is laid out with logical properties, so the cheapest end sits
 * on the right in Arabic without a second stylesheet. The prices themselves stay
 * in `.ltr-nums`, which is what keeps `2,148.00 ر.س` from reordering.
 */
/**
 * Height of the whole block, reserved whether or not there is a spread to draw.
 *
 * Stores answer one at a time, so the comparable set grows 0 → 1 → 2 → 3 while
 * the shopper is looking at the page. A component that returns `null` below two
 * offers and appears at two pushes every card down the moment the second store
 * replies — a layout shift caused by exactly the event the page exists for.
 * Measured: 0.008 → 0.091 CLS on the results page before this constant existed.
 */
const RESERVED = "h-12";

export function PriceSpread({
  offers,
}: {
  offers: Array<{ storeId: StoreId; total: number }>;
}) {
  const prices = offers.map((offer) => offer.total);
  const min = Math.min(...prices);
  const max = Math.max(...prices);

  // Fewer than two offers is nothing to compare; every store at the same price
  // is a real answer with no spread to draw, and dividing by zero would stack
  // every dot at the start. Both keep the box, and draw nothing in it.
  if (offers.length < 2 || max - min < 0.01) return <div className={RESERVED} aria-hidden />;

  return (
    <div className={RESERVED}>
      <div className="relative h-8" aria-hidden>
        <div className="absolute inset-x-0 top-3.5 h-1 rounded-full bg-[var(--surface-muted)]" />
        {offers.map((offer) => {
          const store = getStore(offer.storeId);
          const at = ((offer.total - min) / (max - min)) * 100;
          const cheapest = offer.total === min;
          return (
            <span
              key={offer.storeId}
              className="absolute top-2.5 grid h-3 w-3 -translate-x-1/2 place-items-center rounded-full ring-2 ring-[var(--surface-raised)] rtl:translate-x-1/2"
              style={{
                insetInlineStart: `${at}%`,
                backgroundColor: cheapest ? "var(--color-deal-600)" : store.color,
              }}
              title={`${store.nameAr}: ${formatPrice(offer.total)} ر.س`}
            />
          );
        })}
      </div>
      {/*
        The two ends, labelled. A track with no numbers on it asks the shopper to
        estimate, which is the thing the site exists to save them from.
      */}
      <div className="flex items-center justify-between text-[11px] text-muted">
        <span className="ltr-nums tabular-nums font-bold text-deal-700 dark:text-deal-300">
          {formatPrice(min)}
        </span>
        <span className="ltr-nums tabular-nums">{formatPrice(max)}</span>
      </div>
    </div>
  );
}
