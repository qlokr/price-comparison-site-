import Link from "next/link";

import { buildGoHref } from "@/lib/links";
import { STORE_LIST } from "@/lib/stores";
import { recentChips } from "@/lib/searchLog";

/**
 * Shown only when there is no real history yet.
 *
 * The real list is `recentChips()` — products other people just searched and
 * found, so every chip is known to lead somewhere. These guesses are not.
 */
const FALLBACK_IDEAS = ["ايفون 16", "لابتوب العاب", "سماعة بلوتوث", "شاشة 27 بوصة", "بلايستيشن 5", "كرت شاشة"];

export async function EmptyState({ query }: { query: string }) {
  const recent = await recentChips(6);
  const ideas = recent.length > 0 ? recent : FALLBACK_IDEAS;
  return (
    <div className="rounded-3xl border surface px-6 py-12 text-center">
      <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-brand-50 text-brand-600 dark:bg-ink-800 dark:text-brand-300">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-7 w-7" aria-hidden>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.2-3.2M8.5 11h5" strokeLinecap="round" />
        </svg>
      </div>

      <h2 className="mt-4 text-lg font-bold">لا توجد نتائج مطابقة</h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted">
        جرّب كلمة أقصر، أو اسم الماركة وحده.
      </p>

      {/*
        The next action, not an apology.

        A dead end that only says "nothing found" makes the shopper's next move
        their problem. The stores themselves are the obvious place to look for a
        product this catalogue does not carry, and the search term is already in
        hand — so the four buttons below are the same outbound links the product
        cards use, pointed at each store's own search.
      */}
      <div className="mt-6">
        <p className="text-xs font-bold text-muted">ابحث عن «<bdi>{query}</bdi>» في المتاجر:</p>
        <ul className="mt-2 flex flex-wrap justify-center gap-2">
          {STORE_LIST.map((store) => (
            <li key={store.id}>
              <a
                href={buildGoHref({ storeId: store.id, query })}
                target="_blank"
                rel="nofollow sponsored noopener"
                className="flex min-h-11 items-center gap-2 rounded-xl border px-4 text-sm font-bold transition hover:border-brand-400 hover:bg-brand-50 dark:hover:bg-ink-800"
              >
                <span
                  aria-hidden
                  className="grid h-5 w-5 shrink-0 place-items-center rounded text-[9px] font-bold uppercase"
                  style={{ backgroundColor: store.color, color: store.onColor }}
                >
                  {store.initials}
                </span>
                {store.nameAr}
              </a>
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-6">
        <p className="text-xs font-bold text-muted">أو ابحث عن:</p>
        <ul className="mt-2 flex flex-wrap justify-center gap-2">
          {ideas.map((idea) => (
            <li key={idea}>
              <Link
                href={`/results/${encodeURIComponent(idea)}`}
                className="flex min-h-9 items-center rounded-full border px-3.5 text-sm font-medium transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-ink-800"
              >
                {idea}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
