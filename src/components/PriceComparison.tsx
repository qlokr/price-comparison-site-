import { PriceSpread } from "./PriceSpread";
import { StoreCard } from "./StoreCard";
import { formatPrice } from "@/lib/format";
import { isComparableOffer } from "@/lib/pricing";
import { getStore, STORE_IDS } from "@/lib/stores";
import type { AvailableOffer, ProductWithOffers } from "@/lib/types";

/**
 * The four-store comparison strip. Always four cards, in a fixed order, so the
 * same store sits in the same place on every product.
 */
export function PriceComparison({
  item,
  mounted,
}: {
  item: ProductWithOffers;
  /** Gates relative times until after hydration — see `StoreCard`. */
  mounted?: boolean;
}) {
  const { product, offers, bestOffer, maxSaving, availableCount } = item;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
        {bestOffer ? (
          <>
            <span className="font-semibold text-deal-700 dark:text-deal-300">
              الأرخص: {getStore(bestOffer.storeId).nameAr} بسعر{" "}
              <span className="ltr-nums tabular-nums">{formatPrice(bestOffer.total)} ر.س</span>
            </span>
            {maxSaving > 0 && (
              <span className="rounded-full bg-deal-100 px-2 py-0.5 font-bold text-deal-800 dark:bg-deal-800/25 dark:text-deal-200">
                فرق حتى <span className="ltr-nums tabular-nums">{formatPrice(maxSaving)}</span> ر.س
              </span>
            )}
            {/* The denominator is derived, not typed: it read a literal "4" and
                went stale the moment a fifth store was added. */}
            <span className="text-muted">
              أسعار مباشرة من <span className="ltr-nums">{availableCount}</span> من{" "}
              <span className="ltr-nums">{STORE_IDS.length}</span> متاجر
            </span>
          </>
        ) : (
          <span className="font-semibold text-muted">لم يتم جلب الأسعار بعد</span>
        )}
      </div>

      {/*
        The delta as a shape, not only a sentence. Three stores clustered with
        one outlier and four evenly spread produce the same «فرق حتى …» and call
        for different decisions.
      */}
      <PriceSpread
        offers={offers
          .filter((offer): offer is AvailableOffer => offer.available && isComparableOffer(offer))
          .map((offer) => ({ storeId: offer.storeId, total: offer.total }))}
      />

      {/*
        Four across is right on a desktop and wrong on a phone, where 2×2 makes
        the cheapest offer one tile of four and leaves the shopper comparing the
        numbers themselves — which is the work this page exists to do.

        On a narrow screen the cheapest card goes **full width and first**, so
        the answer is the first thing in the viewport and the other three sit
        directly under it, scannable without scrolling further. Ordering is CSS
        only (`order` + `col-span`): the same `StoreCard` renders in both
        layouts, because a second mobile-specific card is exactly how two
        renderings of one offer start disagreeing.
      */}
      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-5">
        {offers.map((offer) => {
          const isCheapest = bestOffer?.storeId === offer.storeId;
          return (
            <div
              key={offer.storeId}
              className={isCheapest ? "order-first col-span-2 lg:order-none lg:col-span-1" : ""}
            >
              <StoreCard
                offer={offer}
                query={product.name}
                productId={product.id}
                isCheapest={isCheapest}
                cheapestTotal={bestOffer?.total}
                mounted={mounted}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
