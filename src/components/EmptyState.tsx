import Link from "next/link";

const IDEAS = ["ايفون 16", "لابتوب العاب", "سماعة بلوتوث", "شاشة 27 بوصة", "بلايستيشن 5", "كرت شاشة"];

export function EmptyState({ query }: { query: string }) {
  return (
    <div className="rounded-3xl border surface px-6 py-12 text-center">
      <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-brand-50 text-brand-600 dark:bg-ink-800 dark:text-brand-300">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} className="h-7 w-7" aria-hidden>
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.2-3.2M8.5 11h5" strokeLinecap="round" />
        </svg>
      </div>

      <h2 className="mt-4 text-lg font-bold">لم نجد نتائج تطابق بحثك</h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted">
        لا يوجد منتج باسم «{query}» في قائمتنا. جرّب كلمة أقصر، أو اكتب اسم الماركة فقط.
      </p>

      <div className="mt-6">
        <p className="text-xs font-bold text-muted">جرّب البحث عن:</p>
        <ul className="mt-2 flex flex-wrap justify-center gap-2">
          {IDEAS.map((idea) => (
            <li key={idea}>
              <Link
                href={`/results/${encodeURIComponent(idea)}`}
                className="inline-block rounded-full border px-3.5 py-1.5 text-sm font-medium transition hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-ink-800"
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
