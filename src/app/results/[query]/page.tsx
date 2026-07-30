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
import { isCategory } from "@/lib/products";
import type { SearchFilters } from "@/lib/types";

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

export async function generateMetadata({ params }: ResultsPageProps): Promise<Metadata> {
  const query = decodeURIComponent((await params).query).trim();
  return {
    title: query ? `${query} — مقارنة الأسعار` : "نتائج البحث",
    description: query
      ? `سعر ${query} في أمازون السعودية وجرير ونون وإكسترا وعلي إكسبريس، جنباً إلى جنب.`
      : undefined,
    robots: { index: false }, // search result pages should not be indexed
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
        <Results query={query} filters={filters} page={page} />
      </Suspense>
    </div>
  );
}

async function Results({
  query,
  filters,
  page,
}: {
  query: string;
  filters: SearchFilters;
  page: number;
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

  // Counted only once the search is known to have resolved, and only as the id
  // of the product it resolved to — see `searchLog.ts` for what is not stored.
  // Fire-and-forget: never awaited, so a counter cannot slow or fail a render.
  logSearch(result.items[0].product.id);

  const lastPage = Math.max(1, Math.ceil(result.total / PAGE_SIZE));

  return (
    <div className="mt-5 grid gap-5 lg:grid-cols-[260px_1fr]">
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
