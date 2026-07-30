"use client";

import { DiscountCodeNotice } from "./DiscountCodeNotice";
import { PriceBlock } from "./PriceBlock";
import { OfferNotes, UnconfirmedCard } from "./StoreCard";
import { isComparableOffer, isShowableOffer } from "@/lib/pricing";
import { formatRelativeTime } from "@/lib/format";
import { buildGoHref } from "@/lib/links";
import { getStore } from "@/lib/stores";
import type { StoreId } from "@/lib/types";
import type { FetchFailureReason } from "@/lib/scrape/types";

export interface LiveOfferView {
  storeId: StoreId;
  price: number;
  /**
   * The store's own pre-discount price, when it publishes one.
   *
   * Was carried all the way from the scraper to `/api/prices` and then dropped
   * here: the live grid declared only `{name, price, inStock, exactVariant}`, so
   * the same Amazon offer showed «خصم 21%» with a struck 3,799 on the cached
   * grid and a bare price on the live one. Same number, two shapes, which reads
   * as unreliable even when the number is right.
   */
  wasPrice?: number;
  inStock: boolean;
  /** The store's own title for what it matched — lets the shopper sanity-check. */
  name: string;
  ageMs: number;
  stale: boolean;
  /** False when the store listed a different configuration of the same model. */
  exactVariant: boolean;
  /** The capacity the listing states, when `exactVariant` is false. */
  variantCapacity?: string;
  /** `"refurbished"` for a graded unit; absent means new. */
  condition?: "refurbished";
  /**
   * How firmly the store's title confirmed the product. Declared here because
   * the last field the live grid failed to declare (`wasPrice`) died silently at
   * this type boundary and the two grids rendered the same offer two ways.
   */
  confidence?: "high" | "medium" | "low";
}

export interface LiveStoreCardProps {
  storeId: StoreId;
  offer: LiveOfferView | null;
  /** Why there is no price, when there isn't one. */
  reason?: FetchFailureReason;
  productId: string;
  query: string;
  isCheapest: boolean;
  /** Cheapest comparable total on this product, for the per-card delta. */
  cheapestTotal?: number;
  mounted: boolean;
}

/**
 * Arabic explanation per failure reason — never a bare blank cell.
 *
 * Exhaustive over `FetchFailureReason` on purpose: as a loose
 * `Record<string, string>` it silently rendered nothing for `blocked`, and
 * every new reason would have joined it quietly. Now `tsc` catches the miss.
 */
const REASON_TEXT: Record<FetchFailureReason, string> = {
  disabled: "غير مُفعّل",
  "robots-disallowed": "المتجر يمنع الجلب الآلي",
  backoff: "تعذّر الاتصال — سيُعاد المحاولة",
  blocked: "المتجر حجب الطلب الآلي",
  "http-error": "المتجر لم يستجب",
  timeout: "انتهت المهلة",
  "network-error": "تعذّر الاتصال",
  "no-match": "لم يُعثر على المنتج",
  "load-shed": "ازدحام مؤقت — يُعرض آخر سعر محفوظ",
  "parse-error": "تعذّر قراءة السعر",
  // Reached only if a cancelled request is somehow still on screen — the card
  // that asked for it has normally unmounted by then. Worded as a retryable
  // pause rather than a fault, because nothing failed.
  cancelled: "تم إيقاف الطلب",
  // AliExpress is filled by a background lane, minutes apart — never while the
  // shopper waits. The wording promises a later answer rather than this one.
  "lane-queued": "جارٍ التحقق من علي إكسبريس",
  "lane-unavailable": "غير متوفر حالياً",
};

/**
 * One store's column backed by a **real** scraped price.
 *
 * Shows deliberately less than `StoreCard`. A scrape yields a price, a title
 * and stock — nothing else. The seeded card's delivery estimate, rating and
 * review count are generated numbers, so carrying them over would dress a real
 * price in invented supporting detail. That is why the live grid replaces the
 * seeded one outright rather than filling gaps in it.
 */
export function LiveStoreCard({
  storeId,
  offer,
  reason,
  productId,
  query,
  isCheapest,
  cheapestTotal,
  mounted,
}: LiveStoreCardProps) {
  const store = getStore(storeId);

  // Same rule as the server grid, from the same predicate: a price we cannot
  // attribute to the product is withheld, and the card says we looked.
  if (offer && !isShowableOffer(offer)) {
    return <UnconfirmedCard storeId={storeId} query={query} />;
  }

  const badge = (
    <div className="flex min-w-0 items-center gap-2">
      <span
        aria-hidden
        className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-[10px] font-bold uppercase"
        style={{ backgroundColor: store.color, color: store.onColor }}
      >
        {store.initials}
      </span>
      <span className="truncate text-sm font-bold">{store.nameAr}</span>
    </div>
  );

  if (!offer) {
    return (
      <div className="flex h-full flex-col rounded-2xl border border-dashed bg-[var(--surface-muted)] p-3.5">
        {badge}
        <div className="flex flex-1 flex-col items-center justify-center py-4 text-center">
          <span className="text-sm font-semibold text-muted">لا يتوفر سعر</span>
          <span className="mt-1 text-xs text-muted">
            {(reason && REASON_TEXT[reason]) ?? "غير متاح"}
          </span>
        </div>
        <a
          href={buildGoHref({ storeId, query, productId })}
          target="_blank"
          rel="nofollow sponsored noopener"
          className="mt-3 flex min-h-11 items-center justify-center rounded-xl border px-3 py-2 text-center text-xs font-bold transition hover:bg-[var(--surface-raised)]"
        >
          ابحث في {store.nameAr}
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
        {badge}
        {isCheapest && (
          <span className="badge-pop shrink-0 rounded-full bg-deal-700 px-2 py-0.5 text-[11px] font-bold text-white">
            السعر الأرخص
          </span>
        )}
      </div>

      <DiscountCodeNotice storeId={storeId} />

      <PriceBlock
        price={offer.price}
        wasPrice={offer.wasPrice}
        isCheapest={isCheapest}
        cheapestTotal={cheapestTotal}
        comparable={isComparableOffer(offer)}
      />


      {/* The store's own title. Scraping matches by name, so showing what was
          matched is how a shopper catches a wrong variant before paying. */}
      <p className="mt-2 line-clamp-2 text-[11px] leading-snug text-muted" title={offer.name}>
        {offer.name}
      </p>

      {mounted && (
        <p className="mt-2 text-[11px] text-muted">
          {offer.stale ? "سعر مخزّن · " : ""}
          {formatRelativeTime(Date.now() - offer.ageMs)}
        </p>
      )}

      <OfferNotes
        confidence={offer.confidence}
        exactVariant={offer.exactVariant}
        variantCapacity={offer.variantCapacity}
        condition={offer.condition}
        inStock={offer.inStock}
      />

      <a
        href={buildGoHref({ storeId, query, productId })}
        target="_blank"
        rel="nofollow sponsored noopener"
        className={`mt-auto flex min-h-11 items-center justify-center rounded-xl px-3 py-2.5 text-center text-sm font-bold transition ${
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
