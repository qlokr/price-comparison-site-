import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { EmptyState } from "@/components/EmptyState";
import { logSearch } from "@/lib/searchLog";
import { FilterPanel } from "@/components/FilterPanel";
import { PriceFreshnessNotice } from "@/components/PriceFreshnessNotice";
import { enabledScrapeStores } from "@/lib/scrape/storeSelectors";
import { ProductCard } from "@/components/ProductCard";
import { ResultsSkeleton } from "@/components/ResultsSkeleton";
import { SearchBar } from "@/components/SearchBar";
import { searchProducts } from "@/lib/data-source";
import { categoryUrl, isCategory } from "@/lib/products";
// `categoryLanding` decides whether this page may be indexed. It lives in
// `lib/seo` rather than here so a test can import it without the App Router —
// it is the one branch on the site with a crawl-budget consequence, and it has
// already been wrong once. See `scripts/test-seo.ts`.
import { JsonLd } from "@/components/JsonLd";
import { categoryLanding } from "@/lib/seo";
import type { ProductWithOffers, SearchFilters } from "@/lib/types";

type RawParams = Record<string, string | string[] | undefined>;

interface ResultsPageProps {
  params: Promise<{ query: string }>;
  searchParams: Promise<RawParams>;
}

const PAGE_SIZE = 20;

function readParam(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

function readNumber(value: string | string[] | undefined): number | undefined {
  const raw = readParam(value);
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function parseFilters(params: RawParams): SearchFilters {
  const category = readParam(params.category);
  const brands = readParam(params.brands)
    .split(",")
    .map((brand) => brand.trim())
    .filter(Boolean);

  return {
    category: isCategory(category) ? category : undefined,
    brands: brands.length > 0 ? brands : undefined,
    minPrice: readNumber(params.min),
    maxPrice: readNumber(params.max),
  };
}

export async function generateMetadata({
  params,
  searchParams,
}: ResultsPageProps): Promise<Metadata> {
  const query = decodeURIComponent((await params).query).trim();
  const rawParams = await searchParams;
  const landing = categoryLanding(query, rawParams);

  const title = query ? `${query} — مقارنة الأسعار وأفضل سعر` : "نتائج البحث";
  const description = query
    ? `قارن سعر ${query} في أمازون السعودية وجرير ونون وإكسترا وعلي إكسبريس جنباً إلى جنب، واعرف أرخص سعر والعروض المتاحة بالريال السعودي.`
    : undefined;

  return {
    title,
    description,
    openGraph: { title, description },
    robots: landing ? undefined : { index: false, follow: true },
    /**
     * Canonical only where the page is indexable, and built from
     * `CATEGORY_LABELS` rather than echoed back from the request — a canonical
     * derived from the URL that asked for it can only ever point at itself,
     * which is how the unbounded set above became self-canonicalising.
     *
     * Omitted entirely on the `noindex` pages: "do not index this, and treat it
     * as the original" is a contradictory pair of instructions, and Google's own
     * guidance is not to combine them.
     */
    alternates: landing ? { canonical: categoryUrl(landing) } : undefined,
  };
}

export default async function ResultsPage({ params, searchParams }: ResultsPageProps) {
  const query = decodeURIComponent((await params).query).trim();
  const rawParams = await searchParams;
  const filters = parseFilters(rawParams);
  const page = Math.max(1, Number(readParam(rawParams.page)) || 1);

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:py-8">
      <div className="mx-auto max-w-3xl">
        <SearchBar initialQuery={query} />
      </div>

      <div className="mt-6 flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-lg font-extrabold sm:text-xl">
          نتائج البحث عن <span className="text-brand-600">«{query}»</span>
        </h1>
        <Link href="/" className="text-xs font-semibold text-brand-600 hover:underline">
          ← الصفحة الرئيسية
        </Link>
      </div>

      {enabledScrapeStores().length > 0 && (
        <div className="mt-3">
          <PriceFreshnessNotice />
        </div>
      )}

      {/* Keyed so a new query or filter re-triggers the skeleton fallback. */}
      <Suspense
        key={`${query}:${JSON.stringify(filters)}:${page}`}
        fallback={
          <div className="mt-5">
            <ResultsSkeleton />
          </div>
        }
      >
        <Results
          query={query}
          filters={filters}
          page={page}
          indexable={categoryLanding(query, rawParams) !== null}
        />
      </Suspense>
    </div>
  );
}

async function Results({
  query,
  filters,
  page,
  indexable,
}: {
  query: string;
  filters: SearchFilters;
  page: number;
  indexable: boolean;
}) {
  const result = await searchProducts({
    query,
    ...filters,
    limit: PAGE_SIZE,
    offset: (page - 1) * PAGE_SIZE,
  });

  if (result.total === 0) {
    return (
      <div className="mt-5">
        <EmptyState query={query} />
      </div>
    );
  }

  const lastPage = Math.max(1, Math.ceil(result.total / PAGE_SIZE));

  /**
   * The query matched, but this **page** of it is empty.
   *
   * `?page=999` on a query with nine results returns `total: 9, items: []`, and
   * the line below used to read `result.items[0].product.id` straight after a
   * `total === 0` guard that cannot see this case — so the render threw
   * `Cannot read properties of undefined`. It surfaced as a 200 only because
   * `error.tsx` caught it; the shopper got a generic error page for a URL that
   * has an ordinary answer.
   *
   * `EmptyState` is the wrong answer too: it says «لا توجد نتائج مطابقة» and
   * offers to search the stores instead, which is a lie when the catalogue
   * holds `result.total` matches one page back. So this states what is actually
   * true and points at the page that has them.
   */
  if (result.items.length === 0) {
    return (
      <div className="mt-5 rounded-3xl border surface px-6 py-12 text-center">
        <h2 className="text-lg font-bold">لا توجد نتائج في هذه الصفحة</h2>
        <p className="mx-auto mt-2 max-w-md text-sm text-muted">
          هذه النتائج تنتهي عند الصفحة{" "}
          <span className="ltr-nums font-bold text-[var(--text)]">{lastPage}</span>.
        </p>
        <Link
          href={`/results/${encodeURIComponent(query)}`}
          className="mt-5 inline-block rounded-xl bg-brand-700 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-brand-800"
        >
          العودة إلى الصفحة الأولى
        </Link>
      </div>
    );
  }

  // Counted only once the search is known to have resolved, and only as the id
  // of the product it resolved to — see `searchLog.ts` for what is not stored.
  // Fire-and-forget: never awaited, so a counter cannot slow or fail a render.
  logSearch(result.items[0].product.id);

  return (
    <div className="mt-5 grid gap-5 lg:grid-cols-[260px_1fr]">
      {/* Only on the pages that are actually indexable — structured data on a
          `noindex` page is markup nobody will ever read. */}
      {indexable && <JsonLd data={listingLd(query, result.items)} />}

      {/*
        Filters **after** the results on a phone, sidebar on a desktop.

        The panel is a column of plain server-rendered links, which is why the
        page needs no client JS — but on a 390px screen it occupied the entire
        first viewport, so the first thing a shopper saw after searching was a
        list of price buckets and the comparison they came for was two thumb
        scrolls away. Ordering is CSS only; the DOM order still puts the filters
        first, which is where a keyboard user expects the page's controls, and
        the jump link below covers the distance on mobile.
      */}
      <div id="filters" className="order-last lg:order-none lg:sticky lg:top-20 lg:self-start">
        <FilterPanel
          query={query}
          filters={filters}
          brandFacets={result.brandFacets}
          categoryFacets={result.categoryFacets}
          priceBounds={result.priceBounds}
        />
      </div>

      <div className="min-w-0 space-y-4">
        <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted">
          <span>
          <span className="ltr-nums font-bold text-[var(--text)]">{result.total}</span> منتج مطابق
          {result.total > result.items.length && (
            <>
              {" "}
              · الصفحة <span className="ltr-nums">{page}</span> من{" "}
              <span className="ltr-nums">{lastPage}</span>
            </>
          )}
          </span>
          {/* Plain anchor, no JS: the filters sit below the results on mobile,
              so this is how a shopper reaches them without scrolling past every
              product. Hidden on desktop, where they are already in view. */}
          <a
            href="#filters"
            className="flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition hover:border-brand-400 hover:text-brand-700 lg:hidden dark:hover:text-brand-300"
          >
            تصفية النتائج
          </a>
        </p>

        {result.items.map((item, index) => (
          <ProductCard key={item.product.id} item={item} index={index} />
        ))}

        {lastPage > 1 && (
          <nav className="flex items-center justify-center gap-2 pt-2" aria-label="صفحات النتائج">
            <PageLink query={query} filters={filters} page={page - 1} disabled={page <= 1}>
              السابق
            </PageLink>
            <span className="ltr-nums px-3 text-sm text-muted">
              {page} / {lastPage}
            </span>
            <PageLink query={query} filters={filters} page={page + 1} disabled={page >= lastPage}>
              التالي
            </PageLink>
          </nav>
        )}
      </div>
    </div>
  );
}

/**
 * The listing, as Google reads it.
 *
 * `ItemList` of `Product`, and the two rules that keep it honest are the same
 * two `pricing.ts` enforces on the page itself:
 *
 *  • **Only products with a real `bestOffer` get an `offers` block.** A price
 *    in structured data that is not on the page is a policy violation and, more
 *    to the point, it is the invented-price failure this project deleted an
 *    entire code path to avoid. A product with no fetched price is still listed
 *    — it exists — it just states no price.
 *  • **`lowPrice` is `bestOffer.total`**, the same number the «السعر الأرخص»
 *    badge is computed from, so the markup and the badge cannot disagree.
 *    `bestOffer` is already restricted to in-stock, exact-spec, new offers by
 *    `isComparableOffer`; reproducing that filter here would be a second copy
 *    of the rule, which is the defect that split the two price grids.
 *
 * `position` is 1-based and continues across pages — but only page 1 is ever
 * indexable, so in practice it always starts at 1.
 */
function listingLd(query: string, items: ProductWithOffers[]) {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: `مقارنة أسعار ${query}`,
    numberOfItems: items.length,
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      item: {
        "@type": "Product",
        name: item.product.name,
        alternateName: item.product.nameAr,
        brand: { "@type": "Brand", name: item.product.brand },
        category: item.product.type,
        ...(item.bestOffer && {
          offers: {
            "@type": "AggregateOffer",
            priceCurrency: "SAR",
            lowPrice: item.bestOffer.total,
            offerCount: item.availableCount,
            availability: "https://schema.org/InStock",
          },
        }),
      },
    })),
  };
}

function PageLink({
  query,
  filters,
  page,
  disabled,
  children,
}: {
  query: string;
  filters: SearchFilters;
  page: number;
  disabled: boolean;
  children: React.ReactNode;
}) {
  if (disabled) {
    return (
      <span className="cursor-not-allowed rounded-xl border px-4 py-2 text-sm text-muted opacity-50">
        {children}
      </span>
    );
  }

  const params = new URLSearchParams();
  if (filters.category) params.set("category", filters.category);
  if (filters.brands?.length) params.set("brands", filters.brands.join(","));
  if (filters.minPrice !== undefined) params.set("min", String(filters.minPrice));
  if (filters.maxPrice !== undefined) params.set("max", String(filters.maxPrice));
  if (page > 1) params.set("page", String(page));
  const qs = params.toString();

  return (
    <Link
      href={`/results/${encodeURIComponent(query)}${qs ? `?${qs}` : ""}`}
      className="rounded-xl border px-4 py-2 text-sm font-semibold transition hover:border-brand-400 hover:text-brand-600"
    >
      {children}
    </Link>
  );
}
