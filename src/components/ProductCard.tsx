import { PriceSection } from "./PriceSection";
import { enabledScrapeStores } from "@/lib/scrape/storeSelectors";
import { productImage } from "@/lib/format";
import { CATEGORY_LABELS } from "@/lib/products";
import type { ProductWithOffers, Specs } from "@/lib/types";

/** Arabic labels for the spec rows, in the order they should be shown. */
const SPEC_LABELS: Array<[keyof Specs, string]> = [
  ["cpu", "المعالج"],
  ["gpu", "كرت الشاشة"],
  ["ram", "الذاكرة"],
  ["storage", "التخزين"],
  ["display", "الشاشة"],
  ["camera", "الكاميرا"],
  ["battery", "البطارية"],
  ["connectivity", "المنافذ والاتصال"],
  ["extra", "مميزات"],
];

/**
 * How many results fetch prices on their own.
 *
 * One, by default. A four-result page used to auto-fetch all four, and each
 * `/api/prices` call fans out to four stores — sixteen store requests for a
 * page where the shopper is reading the first row. Everything below the cap
 * keeps the «اعرض الأسعار المباشرة» button it already had.
 *
 * Viewport-triggered fetching was the alternative and is not enough on its
 * own: on a short page every card is already in the viewport, so it bounds
 * nothing. The cap is what actually reduces store load, and it does so most on
 * exactly the two stores currently blocking us.
 *
 * Server-rendered cached prices are unaffected — they cost no request and
 * render for every row regardless of position.
 */
const EAGER_PRICE_RESULTS = Number(process.env.NEXT_PUBLIC_EAGER_PRICE_RESULTS ?? 1) || 1;

export function ProductCard({ item, index = 0 }: { item: ProductWithOffers; index?: number }) {
  const { product } = item;
  const category = CATEGORY_LABELS[product.category];
  const specs = SPEC_LABELS.filter(([key]) => product.specs[key]);

  return (
    <article className="overflow-hidden rounded-3xl border surface shadow-sm">
      <div className="flex flex-col gap-4 p-4 sm:flex-row sm:p-5">
        {/* eslint-disable-next-line @next/next/no-img-element -- locally generated SVG data URI */}
        <img
          src={productImage(product.id, product.brand, product.category)}
          alt={product.name}
          width={96}
          height={96}
          loading="lazy"
          className="h-20 w-20 shrink-0 self-start rounded-2xl sm:h-24 sm:w-24"
        />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="rounded-full bg-brand-50 px-2 py-0.5 font-bold text-brand-700 dark:bg-brand-900/40 dark:text-brand-200">
              {product.type}
            </span>
            <span className="text-muted">
              {category.icon} {category.ar}
            </span>
            <span className="text-muted">·</span>
            <span className="font-semibold text-muted">{product.brand}</span>
          </div>

          {/* Product names stay in English — that is how they are printed on the box and
              how the stores list them. `<bdi>` isolates the Latin run so quotes and model
              numbers order correctly inside the RTL page, without pulling the heading
              over to the left edge. Arabic search still works: `nameAr` stays indexed. */}
          <h2 className="mt-1.5 text-base font-bold leading-snug sm:text-lg">
            <bdi>{product.name}</bdi>
          </h2>

          {specs.length > 0 && (
            <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
              {specs.slice(0, 6).map(([key, label]) => (
                <div key={key} className="flex gap-1.5">
                  <dt className="shrink-0 text-muted">{label}:</dt>
                  <dd className="ltr-nums min-w-0 truncate font-medium" title={product.specs[key]}>
                    {product.specs[key]}
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      </div>

      <div className="border-t bg-[var(--surface-muted)]/60 p-4 sm:p-5">
        {/* Auto-fetch only when a store is actually enabled; otherwise every
            card would poll an endpoint that can only answer "disabled". */}
        <PriceSection
          item={item}
          autoFetch={enabledScrapeStores().length > 0 && index < EAGER_PRICE_RESULTS}
        />
      </div>
    </article>
  );
}
