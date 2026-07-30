import { DiscountCodeNotice } from "./DiscountCodeNotice";
import { PriceBlock } from "./PriceBlock";
import { formatDelivery, formatPrice, formatRelativeTime, formatReviews } from "@/lib/format";
import { isComparableOffer, isShowableOffer } from "@/lib/pricing";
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
  /** Cheapest comparable total on this product, for the per-card delta. */
  cheapestTotal?: number;
  /**
   * Relative times are rendered only after mount: the server and the browser
   * compute «منذ 21 ساعة» against different clocks, and the mismatch is a
   * hydration error. Passed down rather than re-derived so one `useEffect` in
   * `PriceSection` governs both grids.
   */
  mounted?: boolean;
}

/**
 * The notes under a price: what is different about this row, and whether it is
 * in stock.
 *
 * Shared by `StoreCard` (cached grid) and `LiveStoreCard` (live grid) because
 * the two rendering the same offer differently is defect 4 in another costume.
 *
 * The variant note **names the attribute**. «نسخة مختلفة عن المطلوبة» told a
 * shopper that something differed without saying what, so a 128GB unit read
 * like a colour choice while it quietly held the cheapest badge.
 */
export function OfferNotes({
  exactVariant,
  variantCapacity,
  condition,
  inStock,
  confidence,
}: {
  exactVariant?: boolean;
  variantCapacity?: string;
  condition?: "refurbished";
  inStock?: boolean;
  confidence?: "high" | "medium" | "low";
}) {
  const note = "mt-2 rounded-lg bg-amber-100 px-2 py-1 text-center text-[11px] font-semibold text-amber-800 dark:bg-amber-500/15 dark:text-amber-300";

  return (
    <>
      {/* The store's title left one identity field unstated — most often the
          brand, which amazon puts in a separate field. The price is real and
          probably right, so it is shown; it just cannot be the headline. */}
      {confidence === "medium" && <p className={note}>تطابق محتمل</p>}
      {condition === "refurbished" && (
        <p className={note}>مجدد — ليس جهازاً جديداً</p>
      )}
      {exactVariant === false && (
        <p className={note}>
          {variantCapacity ? `سعة مختلفة: ` : "نسخة مختلفة عن المطلوبة"}
          {variantCapacity && <span className="ltr-nums">{variantCapacity}</span>}
        </p>
      )}
      {inStock === false && <p className={note}>نفدت الكمية حالياً</p>}
    </>
  );
}

/**
 * A price we found but cannot attribute, and the reason it is not a blank cell.
 *
 * «لم نتمكن من تأكيد المنتج» and «غير متوفر» are different facts and must not
 * look alike: one says the store has nothing, the other says the store has
 * something we are not confident is the right thing. A shopper should never have
 * to wonder whether we looked. So this card states that we did, withholds the
 * number, and hands over the store's **own search** for the product — the one
 * action that resolves the doubt.
 *
 * The link deliberately omits `productId`, so `/go/<store>` resolves to a search
 * rather than to a product page we are not sure about.
 */
export function UnconfirmedCard({
  storeId,
  query,
}: {
  storeId: StoreOffer["storeId"];
  query: string;
}) {
  const store = getStore(storeId);
  return (
    <div className="flex h-full flex-col rounded-2xl border border-amber-300/70 bg-amber-50/60 p-3.5 dark:border-amber-500/30 dark:bg-amber-500/10">
      <StoreBadge name={store.nameAr} color={store.color} onColor={store.onColor} initials={store.initials} />
      <div className="flex flex-1 flex-col items-center justify-center py-4 text-center">
        <span className="text-sm font-semibold text-amber-800 dark:text-amber-300">
          لم نتمكن من تأكيد المنتج
        </span>
        <span className="mt-1 text-xs text-muted">النتيجة لا تطابق المواصفات بثقة كافية</span>
      </div>
      <a
        href={buildGoHref({ storeId, query })}
        target="_blank"
        rel="nofollow sponsored noopener"
        className="mt-3 flex min-h-11 items-center justify-center rounded-xl border border-amber-400/70 px-3 py-2.5 text-center text-xs font-bold transition hover:bg-amber-100/70 dark:hover:bg-amber-500/20"
      >
        ابحث في {store.nameAr}
      </a>
    </div>
  );
}

/**
 * One store's column in the comparison. Rendered for all four stores on every
 * product: a store that does not carry the item shows "غير متوفر" rather than
 * disappearing, so the shopper can see the gap is real and not missing data.
 */
export function StoreCard({ offer, query, productId, isCheapest, cheapestTotal, mounted }: StoreCardProps) {
  const store = getStore(offer.storeId);

  if (offer.available && !isShowableOffer(offer)) {
    return <UnconfirmedCard storeId={offer.storeId} query={query} />;
  }

  if (!offer.available) {
    return (
      <div className="flex h-full flex-col rounded-2xl border border-dashed bg-[var(--surface-muted)] p-3.5">
        <StoreBadge name={store.nameAr} color={store.color} onColor={store.onColor} initials={store.initials} muted />
        {/* Two different facts, and saying the wrong one costs trust either
            way: "not fetched yet" on a store that genuinely does not stock the
            product reads as our failure, and "not carried" on a store nobody
            has asked would be an invented fact. `checked` is the cache telling
            us which it is. */}
        <div className="flex flex-1 flex-col items-center justify-center py-4 text-center">
          <span className="text-sm font-semibold text-muted">لا يوجد سعر</span>
          <span className="mt-1 text-xs text-muted">
            {offer.checked ? "غير متوفر في هذا المتجر" : "لم يتم جلب السعر بعد"}
          </span>
        </div>
        <a
          href={buildGoHref({ storeId: offer.storeId, query, productId })}
          target="_blank"
          rel="nofollow sponsored noopener"
          className="mt-3 flex min-h-11 items-center justify-center rounded-xl border px-3 py-2 text-center text-xs font-bold transition hover:bg-[var(--surface-raised)]"
        >
          افتح في {store.nameAr}
        </a>
      </div>
    );
  }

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
          /* `badge-pop` and not a transition: during streaming the cheapest
             genuinely moves between cards as stores answer, and a badge that
             teleports silently is the one moment worth noticing. */
          <span className="badge-pop shrink-0 rounded-full bg-deal-700 px-2 py-0.5 text-[11px] font-bold text-white">
            السعر الأرخص
          </span>
        )}
      </div>

      <DiscountCodeNotice storeId={offer.storeId} />

      <PriceBlock
        price={offer.price}
        wasPrice={offer.wasPrice}
        isCheapest={isCheapest}
        cheapestTotal={cheapestTotal}
        comparable={isComparableOffer(offer)}
      />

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

      {mounted && offer.fetchedAt !== undefined && (
        <p className="mt-2 text-[11px] text-muted">
          {offer.stale ? "سعر مخزّن · " : ""}
          {formatRelativeTime(offer.fetchedAt)}
        </p>
      )}

      <OfferNotes
        exactVariant={offer.exactVariant}
        variantCapacity={offer.variantCapacity}
        condition={offer.condition}
        inStock={offer.inStock}
        confidence={offer.confidence}
      />

      <a
        href={buildGoHref({ storeId: offer.storeId, query, productId })}
        target="_blank"
        rel="nofollow sponsored noopener"
        className={`mt-3 flex min-h-11 items-center justify-center rounded-xl px-3 py-2.5 text-center text-sm font-bold transition ${
          isCheapest
            ? "bg-deal-700 text-white hover:bg-deal-800"
            : "bg-brand-700 text-white hover:bg-brand-800"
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
