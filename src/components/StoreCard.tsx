import { discountPercent, formatDelivery, formatPrice, formatReviews } from "@/lib/format";
import { buildGoHref } from "@/lib/links";
import { getStore } from "@/lib/stores";
import type { StoreOffer } from "@/lib/types";

interface StoreCardProps {
  offer: StoreOffer;
  /** Product name, used as the search term on the destination store. */
  query: string;
  productId: string;
  /** True for the cheapest in-stock offer — the only card painted green. */
  isCheapest: boolean;
}

/**
 * One store's column in the comparison. Rendered for all four stores on every
 * product: a store that does not carry the item shows "غير متوفر" rather than
 * disappearing, so the shopper can see the gap is real and not missing data.
 */
export function StoreCard({ offer, query, productId, isCheapest }: StoreCardProps) {
  const store = getStore(offer.storeId);

  if (!offer.available) {
    return (
      <div className="flex h-full flex-col rounded-2xl border border-dashed bg-[var(--surface-muted)] p-3.5 opacity-80">
        <StoreBadge name={store.nameAr} color={store.color} onColor={store.onColor} initials={store.initials} muted />
        {/* No price means "we have not fetched one", not "the store lacks it".
            Saying the latter would be an invented fact of a different kind. */}
        <div className="flex flex-1 flex-col items-center justify-center py-4 text-center">
          <span className="text-sm font-semibold text-muted">لا يوجد سعر</span>
          <span className="mt-1 text-xs text-muted">لم يتم جلب السعر بعد</span>
        </div>
        <a
          href={buildGoHref({ storeId: offer.storeId, query, productId })}
          target="_blank"
          rel="nofollow sponsored noopener"
          className="mt-3 block rounded-xl border px-3 py-2 text-center text-xs font-bold transition hover:bg-[var(--surface-raised)]"
        >
          افتح في {store.nameAr}
        </a>
      </div>
    );
  }

  const discount = discountPercent(offer.price, offer.wasPrice);

  return (
    <div
      className={`flex h-full flex-col rounded-2xl border p-3.5 transition ${
        isCheapest
          ? "border-deal-500 bg-deal-50 ring-2 ring-deal-500/25 dark:bg-deal-800/15"
          : "surface hover:border-brand-300"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <StoreBadge name={store.nameAr} color={store.color} onColor={store.onColor} initials={store.initials} />
        {isCheapest && (
          <span className="shrink-0 rounded-full bg-deal-600 px-2 py-0.5 text-[11px] font-bold text-white">
            السعر الأرخص
          </span>
        )}
      </div>

      <div className="mt-3 flex items-baseline gap-1.5">
        <span
          className={`ltr-nums text-xl font-extrabold tabular-nums ${
            isCheapest ? "text-deal-700 dark:text-deal-300" : ""
          }`}
        >
          {formatPrice(offer.price)}
        </span>
        <span className="text-xs font-semibold text-muted">ر.س</span>
      </div>

      {offer.wasPrice && (
        <div className="mt-0.5 flex items-center gap-2">
          <span className="ltr-nums text-xs text-muted line-through tabular-nums">
            {formatPrice(offer.wasPrice)}
          </span>
          {discount !== null && (
            <span className="rounded bg-rose-100 px-1.5 py-0.5 text-[11px] font-bold text-rose-700 dark:bg-rose-500/15 dark:text-rose-300">
              خصم {discount}%
            </span>
          )}
        </div>
      )}

      {/* Only rows we actually know. Shipping, delivery time and ratings are not
          on a store's search page, so they are omitted rather than filled with a
          plausible guess — the same rule that removed generated prices. */}
      <dl className="mt-3 space-y-1 text-xs text-muted">
        {offer.shipping > 0 && (
          <div className="flex items-center justify-between gap-2">
            <dt>التوصيل</dt>
            <dd className="ltr-nums">{formatPrice(offer.shipping)} ر.س</dd>
          </div>
        )}
        {offer.deliveryDays > 0 && (
          <div className="flex items-center justify-between gap-2">
            <dt>المدة</dt>
            <dd>{formatDelivery(offer.deliveryDays)}</dd>
          </div>
        )}
        {offer.reviewCount > 0 && (
          <div className="flex items-center justify-between gap-2">
            <dt>التقييم</dt>
            <dd className="flex items-center gap-1">
              <span aria-hidden>★</span>
              <span className="ltr-nums tabular-nums">{offer.rating.toFixed(1)}</span>
              <span className="text-[11px]">({formatReviews(offer.reviewCount)})</span>
            </dd>
          </div>
        )}
      </dl>

      {offer.exactVariant === false && (
        <p className="mt-2 rounded-lg bg-amber-100 px-2 py-1 text-center text-[11px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
          نسخة مختلفة عن المطلوبة
        </p>
      )}

      {!offer.inStock && (
        <p className="mt-2 rounded-lg bg-amber-100 px-2 py-1 text-center text-[11px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300">
          نفدت الكمية حالياً
        </p>
      )}

      <a
        href={buildGoHref({ storeId: offer.storeId, query, productId })}
        target="_blank"
        rel="nofollow sponsored noopener"
        className={`mt-3 block rounded-xl px-3 py-2.5 text-center text-sm font-bold transition ${
          isCheapest
            ? "bg-deal-600 text-white hover:bg-deal-700"
            : "bg-brand-600 text-white hover:bg-brand-700"
        }`}
      >
        اشتر من {store.nameAr}
      </a>
    </div>
  );
}

function StoreBadge({
  name,
  color,
  onColor,
  initials,
  muted,
}: {
  name: string;
  color: string;
  onColor: string;
  initials: string;
  muted?: boolean;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span
        aria-hidden
        className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-[10px] font-bold uppercase"
        style={{
          backgroundColor: muted ? "var(--surface-raised)" : color,
          color: muted ? "var(--text-muted)" : onColor,
          border: muted ? "1px solid var(--border)" : undefined,
        }}
      >
        {initials}
      </span>
      <span className="truncate text-sm font-bold">{name}</span>
    </div>
  );
}
