import Link from "next/link";

import type { FacetOption, SearchFilters } from "@/lib/types";

interface FilterPanelProps {
  query: string;
  filters: SearchFilters;
  brandFacets: FacetOption[];
  categoryFacets: FacetOption[];
  priceBounds: { min: number; max: number } | null;
}

/** Preset price buckets in SAR — plain links, so filtering needs no client JS. */
const PRICE_BUCKETS: Array<{ label: string; min?: number; max?: number }> = [
  { label: "أقل من 500", max: 500 },
  { label: "500 – 1,500", min: 500, max: 1500 },
  { label: "1,500 – 3,000", min: 1500, max: 3000 },
  { label: "3,000 – 6,000", min: 3000, max: 6000 },
  { label: "أكثر من 6,000", min: 6000 },
];

function hrefFor(query: string, filters: SearchFilters): string {
  const params = new URLSearchParams();
  if (filters.category) params.set("category", filters.category);
  if (filters.brands?.length) params.set("brands", filters.brands.join(","));
  if (filters.minPrice !== undefined) params.set("min", String(filters.minPrice));
  if (filters.maxPrice !== undefined) params.set("max", String(filters.maxPrice));
  const qs = params.toString();
  return `/results/${encodeURIComponent(query)}${qs ? `?${qs}` : ""}`;
}

export function FilterPanel({
  query,
  filters,
  brandFacets,
  categoryFacets,
  priceBounds,
}: FilterPanelProps) {
  const activeBrands = filters.brands ?? [];
  const hasFilters =
    Boolean(filters.category) ||
    activeBrands.length > 0 ||
    filters.minPrice !== undefined ||
    filters.maxPrice !== undefined;

  return (
    <aside className="space-y-5 rounded-2xl border surface p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold">تصفية النتائج</h2>
        {hasFilters && (
          <Link href={hrefFor(query, {})} className="text-xs font-semibold text-brand-600 hover:underline">
            مسح الكل
          </Link>
        )}
      </div>

      {categoryFacets.length > 1 && (
        <section>
          <h3 className="mb-2 text-xs font-bold text-muted">الفئات</h3>
          <ul className="space-y-1">
            {categoryFacets.slice(0, 8).map((facet) => {
              const active = filters.category === facet.value;
              return (
                <li key={facet.value}>
                  <Link
                    href={hrefFor(query, {
                      ...filters,
                      category: active ? undefined : (facet.value as SearchFilters["category"]),
                    })}
                    className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-sm transition ${
                      active
                        ? "bg-brand-700 font-bold text-white"
                        : "hover:bg-[var(--surface-muted)]"
                    }`}
                  >
                    <span className="truncate">{facet.label}</span>
                    <span className={`ltr-nums text-xs ${active ? "text-white/80" : "text-muted"}`}>
                      {facet.count}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section>
        <h3 className="mb-2 text-xs font-bold text-muted">حسب السعر</h3>
        <ul className="space-y-1">
          {PRICE_BUCKETS.filter(
            (bucket) =>
              !priceBounds ||
              ((bucket.min ?? 0) <= priceBounds.max && (bucket.max ?? Infinity) >= priceBounds.min),
          ).map((bucket) => {
            const active = filters.minPrice === bucket.min && filters.maxPrice === bucket.max;
            return (
              <li key={bucket.label}>
                <Link
                  href={hrefFor(query, {
                    ...filters,
                    minPrice: active ? undefined : bucket.min,
                    maxPrice: active ? undefined : bucket.max,
                  })}
                  className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-sm transition ${
                    active ? "bg-brand-700 font-bold text-white" : "hover:bg-[var(--surface-muted)]"
                  }`}
                >
                  <span>
                    <span className="ltr-nums">{bucket.label}</span> ر.س
                  </span>
                  {active && <span aria-hidden>×</span>}
                </Link>
              </li>
            );
          })}
        </ul>
      </section>

      {brandFacets.length > 1 && (
        <section>
          <h3 className="mb-2 text-xs font-bold text-muted">حسب الماركة</h3>
          <ul className="space-y-1">
            {brandFacets.slice(0, 12).map((facet) => {
              const active = activeBrands.includes(facet.value);
              const brands = active
                ? activeBrands.filter((brand) => brand !== facet.value)
                : [...activeBrands, facet.value];
              return (
                <li key={facet.value}>
                  <Link
                    href={hrefFor(query, { ...filters, brands })}
                    className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-sm transition ${
                      active ? "bg-brand-700 font-bold text-white" : "hover:bg-[var(--surface-muted)]"
                    }`}
                  >
                    <span className="ltr-nums truncate text-start">{facet.value}</span>
                    <span className={`ltr-nums text-xs ${active ? "text-white/80" : "text-muted"}`}>
                      {facet.count}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </aside>
  );
}
