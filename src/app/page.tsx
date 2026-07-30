import Link from "next/link";
import { Suspense } from "react";

import { MockDataNotice } from "@/components/MockDataNotice";
import { RecentSearches } from "@/components/RecentSearches";
import { SearchBar } from "@/components/SearchBar";
import { getTrending } from "@/lib/data-source";
import { formatPrice, productImage } from "@/lib/format";
import { CATEGORY_LABELS, FEATURED_CATEGORIES } from "@/lib/products";

const POPULAR_TERMS = [
  "ايفون 16",
  "جالكسي اس 25",
  "ماك بوك اير",
  "بلايستيشن 5",
  "لابتوب العاب",
  "ايربودز",
  "شاشة 27 بوصة",
  "كرت شاشة",
];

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
          قارن السعر قبل ما تشتري
        </h1>

        <div className="mt-4">
          <SearchBar size="hero" autoFocus />
        </div>

        <p className="mt-3 text-xs text-muted sm:text-sm">
          سعر المنتج في أمازون وجرير ونون وعلي إكسبريس، في صفحة واحدة.
        </p>

        <RecentSearches />

        <div className="mt-5">
          <h2 className="text-xs font-bold text-muted">الأكثر بحثاً</h2>
          <ul className="mt-2 flex flex-wrap gap-2">
            {POPULAR_TERMS.map((term) => (
              <li key={term}>
                <Link
                  href={`/results/${encodeURIComponent(term)}`}
                  className="flex min-h-9 items-center rounded-full border px-3.5 text-sm transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-ink-800"
                >
                  <bdi>{term}</bdi>
                </Link>
              </li>
            ))}
          </ul>
        </div>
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
        <div className="mt-3">
          <MockDataNotice />
        </div>
        <Suspense fallback={<TrendingSkeleton />}>
          <Trending />
        </Suspense>
      </section>

      {/* ---------------------------------------------------- how it works */}
      <section className="mt-12 rounded-3xl border surface p-6">
        <h2 className="text-lg font-bold">كيف يعمل الموقع؟</h2>
        <ol className="mt-4 grid gap-4 sm:grid-cols-3">
          {[
            { n: "١", t: "اكتب اسم المنتج", b: "بالعربي أو بالإنجليزي — نتعرف على الاسمين." },
            { n: "٢", t: "شاهد المتاجر الأربعة", b: "سعر كل متجر مع التوصيل، والأرخص عليه علامة خضراء." },
            { n: "٣", t: "اشترِ من الأوفر", b: "زر الشراء ينقلك مباشرة إلى صفحة المنتج في المتجر." },
          ].map((step) => (
            <li key={step.n} className="rounded-2xl bg-[var(--surface-muted)] p-4">
              <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-700 font-bold text-white">
                {step.n}
              </span>
              <h3 className="mt-3 text-sm font-bold">{step.t}</h3>
              <p className="mt-1 text-xs text-muted">{step.b}</p>
            </li>
          ))}
        </ol>
      </section>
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

function TrendingSkeleton() {
  return (
    <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {Array.from({ length: 8 }).map((_, index) => (
        <li key={index} className="space-y-2 rounded-2xl border surface p-3.5">
          <div className="skeleton h-14 w-14 rounded-xl" />
          <div className="skeleton h-3 w-16 rounded-full" />
          <div className="skeleton h-4 w-full rounded-full" />
          <div className="skeleton h-5 w-24 rounded-full" />
        </li>
      ))}
    </ul>
  );
}
