import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { CategoryIcon } from "@/components/CategoryIcon";
import { RecentSearches } from "@/components/RecentSearches";
import { SearchBar } from "@/components/SearchBar";
import { TrendingStrip } from "@/components/TrendingStrip";
import { getTrending } from "@/lib/data-source";
import { formatPrice } from "@/lib/format";
import { CATEGORY_LABELS, FEATURED_CATEGORIES, categoryUrl } from "@/lib/products";

/**
 * Canonical is set here, not in the layout.
 *
 * Metadata is shallow-merged down the tree, so `alternates.canonical` on the
 * root layout would be inherited by every page that does not override it — and
 * the pages most likely to forget are the result URLs, which would then all
 * declare themselves to be the home page. One line per page, deliberately.
 */
export const metadata: Metadata = { alternates: { canonical: "/" } };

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
        {/* The heading is the page's strongest ranking signal and it was
            spending it on four words. «أفضل سعر» is added because it is the
            other phrase a shopper types for this exact intent — not padding:
            the badge on every result says which offer is the best price, so
            the heading is describing what the page does. */}
        <h1 className="text-xl font-extrabold leading-tight sm:text-2xl">
          قارن الأسعار واعثر على أفضل سعر قبل الشراء
        </h1>

        <div className="mt-4">
          <SearchBar size="hero" autoFocus />
        </div>

        <p className="mt-3 text-xs text-muted sm:text-sm">
          سعر المنتج في أمازون السعودية وجرير ونون وإكسترا وعلي إكسبريس في صفحة واحدة — أرخص
          سعر متاح والعروض والتخفيضات، بالريال السعودي.
        </p>

        {/* The one entry point to the AI path, and the only thing this feature
            adds to an existing file. `NL_SEARCH_ENABLED` unset renders null —
            no element, no gap — and /ai-search 404s, so the default install is
            unchanged. */}
        {process.env.NL_SEARCH_ENABLED === "1" && (
          <Link
            href="/ai-search"
            className="mt-4 inline-flex items-center gap-2 rounded-full border border-brand-300 px-4 py-2 text-xs font-bold text-brand-700 transition hover:bg-brand-50 dark:border-brand-700 dark:text-brand-300 dark:hover:bg-ink-800"
          >
            ابحث بالذكاء الاصطناعي
            
          </Link>
        )}

        <RecentSearches />
      </section>

      {/* ------------------------------------------------------ categories
          One uniform grid of twelve tiles.

          What this replaces is the four-big/eight-small split, which claimed a
          priority the data does not support — `FEATURED_CATEGORIES` is an
          editing order, not a measured one — and cost a second `<ul>`, a second
          icon size and a second label weight to say it. Every tile is now the
          same object, so the only thing a shopper reads is the label.

          It is still not a product card: no border, no raised surface, an inset
          fill instead. The icon sits in its own chip that fills with brand on
          hover, which is the one moment the row needs to acknowledge a pointer —
          the old version could only tint an entire cell.

          Icon beside the label, not above it: the labels are Arabic noun
          phrases of very different lengths («سماعات وصوتيات» against «فأرة»),
          and stacked centred they wrap into a ragged two-line block. */}
      <section className="mt-12">
        <h2 className="text-lg font-bold">الفئات</h2>

        <ul className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          {FEATURED_CATEGORIES.map((category) => (
            <li key={category} className="grid">
              <Link
                href={categoryHref(category)}
                className="group flex items-center gap-3 rounded-xl bg-[var(--surface-muted)] p-2.5 transition-colors hover:bg-brand-50 dark:hover:bg-ink-800"
              >
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-[var(--surface-raised)] text-brand-600 transition-colors group-hover:bg-brand-600 group-hover:text-white dark:text-brand-300 dark:group-hover:bg-brand-600 dark:group-hover:text-white">
                  <CategoryIcon category={category} className="h-5 w-5" />
                </span>
                <span className="truncate text-[13px] font-bold">
                  {CATEGORY_LABELS[category].ar}
                </span>
              </Link>
            </li>
          ))}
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

// Was a fourth hand-built copy of this string. It is now `categoryUrl`, shared
// with `sitemap.ts` and with the canonical/indexability pair on the results
// page — those two must agree exactly, and a tile linking somewhere slightly
// different is how they stop agreeing.
const categoryHref = categoryUrl;

/** How many cards the strip aims for. It ships fewer rather than padding. */
const STRIP_LENGTH = 12;

/**
 * The strip's data.
 *
 * `getTrending` now returns **only** products a store has a usable price for,
 * so there is no «السعر غير متاح» branch left to render — a card without a
 * price cannot reach here. If four products qualify, four cards ship; the
 * section renders nothing at all rather than an empty rail.
 *
 * Formatting happens on this side of the boundary. `TrendingStrip` is a client
 * component and would otherwise need `formatPrice`, the offer types and the
 * comparability rules shipped to the browser to render one number.
 */
async function Trending() {
  const items = await getTrending(STRIP_LENGTH);
  if (items.length === 0) return null;

  return (
    <TrendingStrip
      items={items.map(({ product, bestOffer, maxSaving }) => ({
        id: product.id,
        name: product.name,
        type: product.type,
        brand: product.brand,
        href: `/results/${encodeURIComponent(product.name)}`,
        price: formatPrice(bestOffer!.total),
        saving: maxSaving > 0 ? formatPrice(maxSaving) : "",
      }))}
    />
  );
}

/**
 * The strip's placeholder, sized to the card it is replaced by.
 *
 * Same rule as the grid skeleton this replaces: mirror the real card's box
 * rather than approximate it. The card is a hard `h-[11.5rem] w-[15rem]`, so
 * the skeleton states the same two numbers and the swap cannot shift anything —
 * which is also why the strip does not need to be measured for CLS separately
 * from the page.
 */
function TrendingSkeleton() {
  return (
    <ul className="no-scrollbar mt-4 flex gap-3 overflow-x-hidden pb-2" aria-hidden>
      {Array.from({ length: STRIP_LENGTH }).map((_, index) => (
        <li
          key={index}
          className="flex h-[11.5rem] w-[15rem] shrink-0 flex-col rounded-2xl border surface p-4"
        >
          <div className="flex items-center gap-2">
            <div className="skeleton h-6 w-6 rounded-md" />
            <div className="skeleton h-3 w-16 rounded-full" />
          </div>
          <div className="skeleton mt-2 h-4 w-full rounded-full" />
          <div className="skeleton mt-1 h-4 w-2/3 rounded-full" />
          <div className="skeleton mt-2 h-3 w-20 rounded-full" />
          <div className="mt-auto">
            <div className="skeleton h-7 w-32 rounded-lg" />
            <div className="skeleton mt-2 h-[1.35rem] w-24 rounded-full" />
          </div>
        </li>
      ))}
    </ul>
  );
}
