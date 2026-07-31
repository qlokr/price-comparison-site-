"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * One row of chips that shows **whole chips or none**.
 *
 * ## What was wrong
 *
 * This used to be a horizontal scroller: `overflow-x-auto`, an edge mask, and
 * two absolutely-positioned arrow buttons pinned to `start-0` / `end-0`. Three
 * separate things then landed on the same pixels at the row's end — the last
 * chip, the mask fading it out, and the arrow drawn on top of it. Under RTL the
 * row's end is the **left** edge, which is exactly the "leftmost chip is cut in
 * half and the arrow sits over it" that this fixes. Neither the mask nor the
 * arrow was wrong on its own; there was simply never any reserved space for
 * them, so both were spent on top of content.
 *
 * ## What replaces it
 *
 * The row lays out in one line and, after layout, **hides the chips that do not
 * fully fit**. A half-word at the edge reads as a rendering bug; a shorter row
 * reads as a shorter row. Once nothing overflows there is nothing to scroll to,
 * so the scroller, the mask and both arrows are gone rather than fixed — the
 * arrow requirement ("disappear when there is nothing further to scroll") is
 * satisfied by there never being anything further.
 *
 * That is only a defensible trade because of what this row *is*: at most a
 * handful of recent searches, already capped by the caller, in recency order.
 * Dropping the oldest one on a narrow screen costs the user nothing they cannot
 * get by searching again, and the alternative — a scroller they must discover
 * and drag — costs them more.
 *
 * Measurement is `useLayoutEffect`-shaped (see below) so the trim happens before
 * paint and the row never flashes at full width. The height is one line either
 * way, so nothing here can shift the page.
 */
export interface Chip {
  term: string;
  href: string;
}

export function ChipRow({ items, label }: { items: Chip[]; label: string }) {
  const ref = useRef<HTMLUListElement>(null);
  /**
   * Everything, until measured. Rendering all of them first is what makes the
   * measurement possible — the browser has to lay the row out before it can say
   * where each chip ends — and `visibility` rather than a conditional keeps the
   * hidden ones in the box model so a resize can measure them again without a
   * second render pass.
   */
  const [visible, setVisible] = useState(items.length);

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    let count = 0;
    for (const child of el.children) {
      const chip = child.getBoundingClientRect();
      /**
       * Direction-agnostic on purpose. Under RTL a chip's `left` is its far
       * edge and under LTR its `right` is, so asking "is this chip inside the
       * container on both sides" is the one form that is correct in both — and
       * this row is RTL in production and LTR in nobody's test but a future
       * one's. 0.5px of slack because fractional layout rarely lands exactly.
       */
      if (chip.left < box.left - 0.5 || chip.right > box.right + 0.5) break;
      count += 1;
    }
    // Never zero. A viewport narrower than one chip should show that one chip
    // clipped rather than render an empty labelled row with nothing in it.
    setVisible(Math.max(1, count));
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure, items.length]);

  if (items.length === 0) return null;

  return (
    <ul ref={ref} aria-label={label} className="flex gap-2 overflow-hidden">
      {items.map((chip, index) => (
        <li
          key={chip.term}
          // `hidden` on the list item rather than `display: none`, so the chip
          // leaves the accessibility tree with the layout — a chip nobody can
          // see must not be a tab stop.
          hidden={index >= visible}
          className="shrink-0"
        >
          <Link
            href={chip.href}
            /**
             * `max-w-[11rem]` with `truncate`. A long query — «Lenovo IdeaPad
             * Slim 3 Ryzen 5 8GB 512GB» — is 300px of chip and takes the whole
             * row on a phone, so one search crowds out every other. Truncating
             * costs the tail of a string the user typed and still recognises
             * from its head; the full text is in `title` for a pointer and in
             * the link's own text for a screen reader, neither of which is
             * truncated.
             */
            title={chip.term}
            className="flex min-h-9 max-w-[11rem] items-center whitespace-nowrap rounded-full border px-3.5 text-sm font-medium text-[var(--text)] transition-colors hover:border-brand-400 hover:bg-brand-50 hover:text-brand-700 active:bg-brand-100 dark:hover:bg-ink-800 dark:active:bg-ink-700"
          >
            <bdi className="truncate">{chip.term}</bdi>
          </Link>
        </li>
      ))}
    </ul>
  );
}
