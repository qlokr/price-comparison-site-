import Link from "next/link";
import { Suspense } from "react";

import { ChipRow } from "@/components/ChipRow";
import { RecentSearches } from "@/components/RecentSearches";
import { SearchBar } from "@/components/SearchBar";
import { getTrending } from "@/lib/data-source";
import { formatPrice, productImage } from "@/lib/format";
import { CATEGORY_LABELS, FEATURED_CATEGORIES } from "@/lib/products";
import { trendingChips } from "@/lib/searchLog";

export default function HomePage() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:py-14">
      {/* ------------------------------------------------------------ hero
          The search field **is** the product, so it is the largest element on
          the page and everything else recedes to support it.

          What used to be here — a centred headline, a subtitle, chips and a
          stat row — is the default answer to "design a hero" and earned none of
          its space. The stat row in particular («617+ منتج» plus four store
          chips) stated numbers a shopper cannot verify and cannot act on. Their
          own last searches can be acted on, so those take the position.

          Start-aligned rather than centred: the page is RTL, the eye starts at
          the top right, and a centred column makes the field's start edge move
          with the length of the heading above it. */}
      <section className="mx-auto max-w-3xl">
        <h1 className="text-xl font-extrabold leading-tight sm:text-2xl">
          قارن الأسعار قبل الشراء
        </h1>

        <div className="mt-4">
          <SearchBar size="hero" autoFocus />
        </div>

        <p className="mt-3 text-xs text-muted sm:text-sm">
          سعر المنتج في أمازون وجرير ونون وإكسترا وعلي إكسبريس، في صفحة واحدة.
        </p>

        {/* Streamed: the strip reads the trending counters, and the search
            field must paint without waiting on them. `null` rather than a
            skeleton because the strip is optional decoration — reserving space
            for something that may legitimately never arrive is what creates a
            gap on a page that has nothing to put in it. */}
        <Suspense fallback={null}>
          <PopularStrip />
        </Suspense>

        <RecentSearches />
      </section>

      {/* ------------------------------------------------------ categories */}
      <section className="mt-12">
        <h2 className="text-lg font-bold">الفئات</h2>
        <ul className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
          {FEATURED_CATEGORIES.map((category) => {
            const label = CATEGORY_LABELS[category];
            return (
              <li key={category}>
                <Link
                  href={`/results/${encodeURIComponent(label.ar)}?category=${category}`}
                  className="flex items-center gap-3 rounded-2xl border surface p-3.5 transition hover:border-brand-400 hover:shadow-sm"
                >
                  <span
                    className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-[var(--surface-muted)] text-lg"
                    aria-hidden
                  >
                    {label.icon}
                  </span>
                  <span className="truncate text-sm font-bold">{label.ar}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      {/* -------------------------------------------------------- trending */}
      <section className="mt-12">
        <h2 className="text-lg font-bold">منتجات رائجة</h2>
        <Suspense fallback={<TrendingSkeleton />}>
          <Trending />
        </Suspense>
      </section>

      {/* The three-step "how it works" panel that stood here is gone. A search
          field, a result and a price grid do not need to be explained; the
          panel restated the interface directly under it, which is the shape of
          copy a site writes before it trusts its own product. */}
    </div>
  );
}

/**
 * «الأكثر بحثاً» — real counts once there are enough of them.
 *
 * Renders nothing at all rather than an empty container, so the hero keeps its
 * shape when the strip has nothing to say.
 */
async function PopularStrip() {
  const chips = await trendingChips(10);
  if (chips.length === 0) return null;

  return (
    <div className="mt-5">
      <h2 className="text-xs font-bold text-muted">الأكثر بحثاً</h2>
      <div className="mt-2">
        <ChipRow
          label="الأكثر بحثاً"
          items={chips.map(({ term }) => ({
            term,
            href: `/results/${encodeURIComponent(term)}`,
          }))}
        />
      </div>
    </div>
  );
}

async function Trending() {
  const items = await getTrending(8);

  return (
    <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {items.map(({ product, bestOffer, maxSaving }) => (
        <li key={product.id}>
          <Link
            href={`/results/${encodeURIComponent(product.name)}`}
            className="flex h-full flex-col rounded-2xl border surface p-3.5 transition hover:border-brand-400 hover:shadow-sm"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- locally generated SVG data URI */}
            <img
              src={productImage(product.id, product.brand, product.category)}
              alt=""
              width={56}
              height={56}
              loading="lazy"
              className="h-14 w-14 rounded-xl"
            />
            <span className="mt-2.5 text-[11px] text-muted">{product.type}</span>
            <span className="clamp-2 mt-0.5 text-sm font-bold leading-snug">
              <bdi>{product.name}</bdi>
            </span>

            <span className="mt-auto block pt-3">
              {bestOffer ? (
                <>
                  <span className="block text-[11px] text-muted">يبدأ من</span>
                  <span className="ltr-nums block text-base font-extrabold tabular-nums text-deal-700 dark:text-deal-300">
                    {formatPrice(bestOffer.total)}{" "}
                    <span className="text-xs font-semibold text-muted">ر.س</span>
                  </span>
                  {maxSaving > 0 && (
                    <span className="ltr-nums mt-1 inline-block rounded-full bg-deal-100 px-2 py-0.5 text-[11px] font-bold text-deal-800 dark:bg-deal-800/25 dark:text-deal-200">
                      وفّر {formatPrice(maxSaving)} ر.س
                    </span>
                  )}
                </>
              ) : (
                // No fetched price. "غير متوفر" would claim the stores don't
                // stock it, which we do not know.
                <span className="text-xs font-semibold text-muted">السعر غير متاح</span>
              )}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * The trending grid's placeholder, sized to the card it is replaced by.
 *
 * Measured before this: the skeleton was **158px** and the real card **230px**,
 * so every row of the grid jumped 72px when the data arrived — the whole of the
 * home page's layout shift. The boxes below mirror the real card's structure
 * (thumbnail, type, two clamped title lines, then the price block pinned to the
 * bottom) rather than approximating the total with a min-height, so the two
 * stay matched when the card changes.
 */
function TrendingSkeleton() {
  return (
    <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {Array.from({ length: 8 }).map((_, index) => (
        <li key={index} className="flex h-full flex-col rounded-2xl border surface p-3.5">
          <div className="skeleton h-14 w-14 rounded-xl" />
          <div className="skeleton mt-2.5 h-3 w-16 rounded-full" />
          <div className="skeleton mt-1.5 h-4 w-full rounded-full" />
          <div className="skeleton mt-1.5 h-4 w-2/3 rounded-full" />
          <div className="mt-auto pt-3">
            <div className="skeleton h-3 w-12 rounded-full" />
            <div className="skeleton mt-1.5 h-6 w-24 rounded-full" />
            <div className="skeleton mt-1.5 h-5 w-28 rounded-full" />
          </div>
        </li>
      ))}
    </ul>
  );
}
