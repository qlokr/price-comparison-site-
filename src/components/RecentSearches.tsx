"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { readRecentSearches, resultsHref } from "./SearchBar";

/**
 * What this person searched for last, above the popular terms.
 *
 * Replaces the hero's stat row («617+ منتج» plus four store chips), which
 * stated numbers a shopper cannot check and does not act on. A previous search
 * is the one link on the page they are most likely to want, and it costs a
 * `localStorage` read.
 *
 * Renders **nothing** until after mount, and nothing at all on a first visit.
 * The server has no way to know this list, so rendering it during SSR would be a
 * hydration mismatch; an empty hero on a first visit is also the honest state —
 * there is no history to show and inventing placeholder chips would be the stat
 * row again in a different costume.
 */
export function RecentSearches() {
  const [terms, setTerms] = useState<string[]>([]);

  useEffect(() => {
    setTerms(readRecentSearches());
  }, []);

  if (terms.length === 0) return null;

  return (
    <div className="settle mt-5">
      <h2 className="text-xs font-bold text-muted">آخر عمليات البحث</h2>
      <ul className="mt-2 flex flex-wrap gap-2">
        {terms.map((term) => (
          <li key={term}>
            <Link
              href={resultsHref(term)}
              className="flex min-h-9 items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 px-3.5 text-sm font-semibold text-brand-800 transition hover:border-brand-400 dark:border-ink-700 dark:bg-ink-800 dark:text-brand-200"
            >
              <ClockIcon />
              <bdi>{term}</bdi>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ClockIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      className="h-3.5 w-3.5 shrink-0 opacity-70"
      aria-hidden
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
