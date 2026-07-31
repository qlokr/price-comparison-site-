"use client";

import { useEffect, useState } from "react";

import { ChipRow } from "./ChipRow";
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
/**
 * The cap, and why it is small.
 *
 * `ChipRow` already drops whatever does not fit, so this is not what stops the
 * row overflowing — it stops the row being *built* from twelve entries when a
 * desktop viewport can show all twelve. Six recent searches is a useful memory;
 * twelve is a history page, and a wall of chips under the search field competes
 * with the field itself.
 */
const MAX_CHIPS = 6;

export function RecentSearches() {
  const [terms, setTerms] = useState<string[]>([]);

  useEffect(() => {
    setTerms(readRecentSearches());
  }, []);

  if (terms.length === 0) return null;

  return (
    <div className="settle mt-5">
      {/* The clock moved here from every chip. Repeated once per chip it was
          pure repetition — the heading already says these are recent searches,
          so the icon restated it five more times and spent ~20px of each chip's
          width doing it, on the row whose whole problem was width. Once, beside
          the label, it marks the section and costs the chips nothing. */}
      <h2 className="flex items-center gap-1.5 text-xs font-bold text-muted">
        <ClockIcon />
        آخر عمليات البحث
      </h2>
      <div className="mt-2">
        <ChipRow
          label="آخر عمليات البحث"
          items={terms
            .slice(0, MAX_CHIPS)
            .map((term) => ({ term, href: resultsHref(term) }))}
        />
      </div>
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
