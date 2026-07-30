"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * One row of chips that scrolls sideways instead of wrapping.
 *
 * Native scrolling only — `overflow-x: auto` plus CSS scroll-snap. No carousel
 * library, no transform driven from JS, no autoplay, no cloned items. The
 * browser already does momentum, rubber-banding, trackpad gestures, shift-wheel
 * and keyboard scrolling correctly on every platform, and every one of those is
 * a bug in a hand-rolled carousel.
 *
 * The only thing JS is used for is knowing whether an arrow has anywhere to go,
 * which is not expressible in CSS. Nothing here is required for the row to
 * work: with JS off it is still a scrollable row, just without the two buttons.
 *
 * ## RTL
 *
 * The part most likely to be wrong, so it is derived rather than assumed.
 * `scrollLeft` in an RTL container starts at **0 at the right edge** and goes
 * **negative** as content moves toward the end, which is why position is read
 * through `Math.abs()` and why the scroll step is negated for RTL. Reading the
 * computed `direction` rather than hardcoding it means the row is still correct
 * if it is ever dropped into an LTR subtree.
 *
 * "Start" is the right edge here, so the first chip sits where the eye begins
 * and «التالي» moves leftward — the same direction the text runs.
 */
export interface Chip {
  term: string;
  href: string;
}

export function ChipRow({
  items,
  label,
  icon,
}: {
  items: Chip[];
  /** Names the row for assistive tech; the visible heading is the caller's. */
  label: string;
  icon?: React.ReactNode;
}) {
  const ref = useRef<HTMLUListElement>(null);
  // Both true until measured: an arrow must never appear before we know it has
  // somewhere to go, and a row that does not overflow keeps both hidden.
  const [atStart, setAtStart] = useState(true);
  const [atEnd, setAtEnd] = useState(true);

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const pos = Math.abs(el.scrollLeft);
    // 1px of slack: fractional layout means pos rarely lands exactly on 0/max.
    setAtStart(pos <= 1);
    setAtEnd(pos >= max - 1);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    // `ResizeObserver` covers the case a plain resize listener misses: the row
    // reflowing because a font loaded or a sibling changed height.
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure, items.length]);

  const nudge = (toward: "start" | "end") => {
    const el = ref.current;
    if (!el) return;
    const rtl = getComputedStyle(el).direction === "rtl";
    // 80% of a viewport keeps a chip of context visible across the jump.
    const step = el.clientWidth * 0.8 * (toward === "end" ? 1 : -1) * (rtl ? -1 : 1);
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: step, behavior: reduced ? "auto" : "smooth" });
  };

  if (items.length === 0) return null;

  return (
    <div className="relative">
      <ul
        ref={ref}
        onScroll={measure}
        aria-label={label}
        // `chip-row` owns the edge fade and the snap behaviour, both of which
        // need direction-aware CSS that utilities cannot express.
        // `overscroll-x-contain` stops a horizontal overscroll turning into a
        // browser back-navigation, without touching vertical scroll — the row
        // must never trap the page.
        className={`chip-row no-scrollbar flex gap-2 overflow-x-auto overscroll-x-contain py-0.5 ${
          atStart ? "" : "chip-row-fade-start"
        } ${atEnd ? "" : "chip-row-fade-end"}`}
        data-at-start={atStart}
        data-at-end={atEnd}
      >
        {items.map((chip) => (
          <li key={chip.term} className="snap-start">
            <Link
              href={chip.href}
              className="flex min-h-9 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 text-sm font-medium text-[var(--text)] transition-colors hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700 active:bg-brand-100 dark:hover:bg-ink-800 dark:active:bg-ink-700"
            >
              {icon}
              <bdi>{chip.term}</bdi>
            </Link>
          </li>
        ))}
      </ul>

      {/* Pointer-coarse devices scroll with a thumb and do not need these, so
          they are desktop-only. Hidden entirely — not merely dimmed — when
          there is nothing that way, so a disabled control never takes a tab
          stop or invites a click that does nothing. */}
      {!atStart && <Arrow toward="start" onClick={() => nudge("start")} />}
      {!atEnd && <Arrow toward="end" onClick={() => nudge("end")} />}
    </div>
  );
}

function Arrow({ toward, onClick }: { toward: "start" | "end"; onClick: () => void }) {
  const start = toward === "start";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={start ? "السابق" : "التالي"}
      className={`absolute top-1/2 hidden -translate-y-1/2 place-items-center rounded-full border bg-[var(--surface-raised)] text-muted shadow-sm transition-colors hover:border-brand-400 hover:text-brand-700 md:grid ${
        start ? "start-0" : "end-0"
      } h-7 w-7`}
    >
      {/* The chevron points the way the button moves, which is the opposite
          way in each direction — so the flip is a `rtl:`/`ltr:` variant rather
          than a hardcoded rotation. Base art points right: correct for an LTR
          "end" and an RTL "start", flipped for the other two. */}
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.5}
        className={`h-3.5 w-3.5 ${start ? "ltr:rotate-180" : "rtl:rotate-180"}`}
        aria-hidden
      >
        <path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}
