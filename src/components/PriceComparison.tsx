import { StoreCard } from "./StoreCard";
import { formatPrice } from "@/lib/format";
import { getStore } from "@/lib/stores";
import type { ProductWithOffers } from "@/lib/types";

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
            <span className="text-muted">أسعار مباشرة من {availableCount} من 4 متاجر</span>
          </>
        ) : (
          <span className="font-semibold text-muted">لم يتم جلب الأسعار بعد</span>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
        {offers.map((offer) => (
          <StoreCard
            key={offer.storeId}
            offer={offer}
            query={product.name}
            productId={product.id}
            isCheapest={bestOffer?.storeId === offer.storeId}
            cheapestTotal={bestOffer?.total}
            mounted={mounted}
          />
        ))}
      </div>
    </div>
  );
}
