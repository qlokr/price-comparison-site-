import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AiProductPrices } from "@/components/AiProductPrices";
import { EXAMPLE_QUERIES } from "./examples";
import {
  MAX_EPHEMERAL_PRODUCTS,
  nlSearchEnabled,
  parseNaturalQuery,
  type ParseOutcome,
} from "@/lib/ai/nlSearch";

/**
 * The AI search page — a separate path, not a mode of the existing one.
 *
 * `/` and `/results/[query]` and every component they use are untouched by this
 * feature. Nothing rendered here can appear there: an ephemeral product has no
 * catalogue id, is never written to `PRODUCTS`, and only this page knows how to
 * render one.
 *
 * 404s with `NL_SEARCH_ENABLED` unset, so the default install has no AI surface
 * at all.
 *
 * Two layouts, not one. **Before a search** the input is centred with examples
 * under it, because a bare field at the top of an empty page tells a first-time
 * visitor nothing about what to type — and this input takes a *description*,
 * which is the opposite of what every other search box on the site wants.
 * **After** one, the field shrinks to a header and the results own the page.
 */

export const metadata: Metadata = {
  title: "البحث بالذكاء الاصطناعي",
  robots: { index: false },
};

export const dynamic = "force-dynamic";

/** Every failure the parse can produce, and what the shopper is told. */
const FAILURE_TEXT: Record<Exclude<ParseOutcome, { ok: true }>["reason"], string> = {
  disabled: "هذه الميزة غير مُفعّلة.",
  "no-key": "خدمة الذكاء الاصطناعي غير مهيّأة.",
  timeout: "لم تستجب خدمة الذكاء الاصطناعي. حاول مرة أخرى.",
  "bad-json": "تعذّر فهم نتيجة الذكاء الاصطناعي. حاول صياغة الطلب بشكل مختلف.",
  empty: "لم نجد منتجات تطابق وصفك. جرّب وصفاً أوضح.",
  http: "تعذّر الوصول إلى خدمة الذكاء الاصطناعي. حاول مرة أخرى.",
  /**
   * The model answered, and every answer was the query restated with a brand
   * on the front. Naming that plainly is the honest outcome: the alternative
   * is three cards of invented products carrying real store prices.
   */
  "too-generic":
    "وصفك عام جداً لتسمية منتجات بعينها. أضف اسم الطراز أو الفئة، أو استخدم البحث العادي.",
};

function SearchForm({ query, large }: { query: string; large?: boolean }) {
  return (
    <form action="/ai-search" method="get" className={large ? "mt-6 flex gap-2" : "mt-5 flex gap-2"}>
      <input
        type="search"
        name="q"
        defaultValue={query}
        maxLength={200}
        autoFocus
        placeholder="صف المنتج الذي تبحث عنه…"
        className={`min-w-0 flex-1 rounded-2xl border bg-[var(--surface-raised)] outline-none focus:border-brand-500 ${
          large ? "px-5 py-4 text-base" : "px-4 py-3 text-sm"
        }`}
      />
      <button
        type="submit"
        className={`shrink-0 rounded-2xl bg-brand-600 font-bold text-white transition hover:bg-brand-700 ${
          large ? "px-6 py-4 text-base" : "px-5 py-3 text-sm"
        }`}
      >
        ابحث
      </button>
    </form>
  );
}

export default async function AiSearchPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!nlSearchEnabled()) notFound();

  const params = await searchParams;
  const raw = params.q;
  const query = ((Array.isArray(raw) ? raw[0] : raw) ?? "").trim().slice(0, 200);

  // Every failure resolves to a message *before* anything renders, so there is
  // no half-drawn page: either the products list or one plain sentence.
  const outcome = query ? await parseNaturalQuery(query) : null;

  if (!query) {
    return (
      <div className="mx-auto flex w-full max-w-2xl flex-col justify-center px-4 py-16 sm:min-h-[70vh] sm:py-20">
        <h1 className="text-center text-2xl font-extrabold leading-tight sm:text-3xl">
          البحث بالذكاء الاصطناعي
        </h1>
        {/* The one line that has to land: this box takes a description, the
            other one takes a name. */}
        <p className="mt-3 text-center text-sm leading-relaxed text-muted">
          البحث العادي يبحث باسم المنتج. هنا تصف ما تريد بكلماتك، فيقترح الذكاء الاصطناعي أسماء
          منتجات حقيقية، ونجلب أسعارها المباشرة من المتاجر.
        </p>

        <SearchForm query="" large />

        <p className="mt-8 text-center text-xs font-bold text-muted">جرّب أحد هذه الأوصاف</p>
        <ul className="mt-3 flex flex-wrap justify-center gap-2">
          {EXAMPLE_QUERIES.map((example) => (
            <li key={example}>
              {/* A plain link, so an example is tappable with no client JS and
                  lands on exactly the URL the form would have produced. */}
              <Link
                href={`/ai-search?q=${encodeURIComponent(example)}`}
                className="inline-block rounded-full border bg-[var(--surface-muted)] px-3.5 py-2 text-xs transition hover:border-brand-500 hover:text-brand-600"
              >
                {example}
              </Link>
            </li>
          ))}
        </ul>

        <p className="mt-10 text-center text-[11px] text-muted">
          الأسماء مولّدة بالذكاء الاصطناعي؛ الأسعار حقيقية ومن المتاجر نفسها. حد أقصى{" "}
          {MAX_EPHEMERAL_PRODUCTS} منتجات لكل بحث.{" "}
          <Link href="/" className="underline">
            العودة إلى البحث العادي
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:py-14">
      <h1 className="text-xl font-extrabold leading-tight sm:text-2xl">
        البحث بالذكاء الاصطناعي
      </h1>

      <SearchForm query={query} />

      <p className="mt-3 text-[11px] text-muted">
        <Link href="/" className="underline">
          العودة إلى البحث العادي
        </Link>
      </p>

      {outcome && !outcome.ok && (
        <div className="mt-8 rounded-2xl border bg-[var(--surface-muted)] p-4">
          <p className="text-sm">{FAILURE_TEXT[outcome.reason]}</p>
          {/* A dead end needs an exit. `too-generic` is the one failure the
              shopper can act on, and the action is a different search. */}
          {outcome.reason === "too-generic" && (
            <>
              <p className="mt-3 text-xs font-bold text-muted">أوصاف تعمل جيداً</p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {EXAMPLE_QUERIES.slice(0, 3).map((example) => (
                  <li key={example}>
                    <Link
                      href={`/ai-search?q=${encodeURIComponent(example)}`}
                      className="inline-block rounded-full border bg-[var(--surface-raised)] px-3 py-1.5 text-xs transition hover:border-brand-500 hover:text-brand-600"
                    >
                      {example}
                    </Link>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-xs">
                <Link
                  href={`/results/${encodeURIComponent(query)}`}
                  className="font-bold text-brand-600 underline"
                >
                  ابحث عن «{query}» في البحث العادي
                </Link>
              </p>
            </>
          )}
        </div>
      )}

      {outcome?.ok && (
        <section className="mt-8 space-y-5">
          <p className="rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
            هذه الأسماء اقترحها الذكاء الاصطناعي بناءً على وصفك، وقد لا تكون دقيقة. الأسعار
            المعروضة حقيقية ومأخوذة من المتاجر.
          </p>

          <AiProductPrices products={outcome.products} />

          <p className="text-[11px] text-muted">
            حد أقصى {MAX_EPHEMERAL_PRODUCTS} منتجات لكل بحث، لتقليل عدد الطلبات على المتاجر.
          </p>
        </section>
      )}
    </div>
  );
}
