"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef } from "react";

/**
 * The trending strip: a row of cards that drifts sideways on its own.
 *
 * Native `overflow-x-auto` plus a `requestAnimationFrame` loop that adds a
 * fraction of a pixel to `scrollLeft`. No carousel, no library — momentum,
 * trackpad gestures, RTL and keyboard scrolling stay the browser's.
 *
 * ~18px/s is a drift rather than a slideshow: a card takes roughly fifteen
 * seconds to cross, so nothing jumps and a shopper who looks away does not
 * lose their place. It reverses at the end rather than wrapping — cloning the
 * cards would duplicate every one in the accessibility tree for a purely
 * visual effect, and jumping back is exactly what this avoids.
 *
 * ## Scroll-snap is off, permanently
 *
 * Snap made the row feel latched: a drag would let go and be pulled onto the
 * next card rather than stopping where the hand stopped. That is the right
 * behaviour for a paged carousel and the wrong one for a row you skim — here
 * the cards are a continuous strip, not slides, so the browser's ordinary
 * free scrolling is what it should feel like. It also removes the fight with
 * the drift loop, which snap used to win by pulling every 0.3px back to the
 * first snap point.
 *
 * ## Every way it stops
 *
 *  • hover — pointerenter/pointerleave
 *  • focus — focusin/focusout, so tabbing into a card holds the row still
 *  • touch — touchstart pauses, touchend resumes
 *  • hidden tab — visibilitychange; 60fps in a background tab is wasted battery
 *  • the user scrolled — wheel, touchmove, keydown or a scrollbar drag, and it
 *    stays paused until they have been idle for RESUME_DELAY_MS
 *
 * Deliberately not implemented by diffing scroll positions: the loop writes
 * `scrollLeft` itself, so every frame emits a `scroll` event indistinguishable
 * from a user's. Input events are the only signal that is not self-inflicted.
 *
 * `prefers-reduced-motion: reduce` skips the loop entirely — a plain scrollable
 * row for that user, not a slower one. The scrollbar still works.
 */

/** Pixels per second. Slow enough to read a card that is moving. */
const DRIFT_SPEED = 18;

/**
 * How long the row stays still after the user drives it themselves.
 *
 * Long enough that letting go of the scrollbar does not immediately hand the
 * row back to the animation, short enough that a strip left alone starts
 * showing what is off-screen again rather than sitting dead for the visit.
 */
const RESUME_DELAY_MS = 2500;

/** Never let the thumb shrink to something that cannot be grabbed. */
const MIN_THUMB_PX = 36;

export interface TrendingCard {
  id: string;
  name: string;
  type: string;
  brand: string;
  href: string;
  /** Formatted, because the server already has the formatter and the locale. */
  price: string;
  /** Formatted spread across the comparable stores; empty when there is none. */
  saving: string;
}

export function TrendingStrip({ items }: { items: TrendingCard[] }) {
  const ref = useRef<HTMLUListElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);

  /**
   * The effect must re-run when the cards themselves change, not merely when
   * how many of them there are changes. Prices arrive asynchronously, so a
   * pool can be replaced wholesale at the same length — and keying on
   * `items.length` would keep a loop pointed at a row it no longer knows.
   */
  const itemsKey = useMemo(() => items.map((item) => item.id).join("|"), [items]);

  useEffect(() => {
    const el = ref.current;
    const track = trackRef.current;
    const thumb = thumbRef.current;
    if (!el || !track || !thumb) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    /**
     * Off for good, not merely while drifting. See the note above: snapping
     * belongs to a paged carousel, and this row is a strip you skim.
     */
    el.style.scrollSnapType = "none";

    /**
     * Which way `scrollLeft` runs, measured rather than assumed, and measured
     * *after* snap is off.
     *
     * Two conventions are live for an RTL scroller: 0 at the right edge going
     * negative, or a plain `[0, max]` range. Guessing is silently wrong in the
     * worst way — the row simply never moves. Run above the snap line, the snap
     * engine pulls the probe pixel back to 0 and the probe concludes the
     * opposite of the truth.
     */
    el.scrollLeft = -1;
    const sign = el.scrollLeft < 0 ? -1 : 1;
    el.scrollLeft = 0;

    let frame = 0;
    let lastTime = 0;
    let direction = 1;
    let position = Math.abs(el.scrollLeft);
    let hovering = false;
    let focused = false;
    let touching = false;
    let dragging = false;

    /**
     * When the drift may start again, as a `performance.now()` timestamp.
     *
     * A timestamp rather than a boolean, and scoped to this mount rather than
     * to the module. The previous version set a module-scope flag that was
     * never cleared, so one wheel tick anywhere in the session — including on
     * a page visited earlier — stopped the drift until a hard reload, and the
     * row looked permanently broken because it was.
     */
    let resumeAt = 0;
    /** Set while paused, so the loop re-reads the row before it moves it. */
    let needsSync = false;

    const maxScroll = () => el.scrollWidth - el.clientWidth;

    /** The user is driving. Hold still, then pick up from wherever they left it. */
    const userDrove = () => {
      resumeAt = performance.now() + RESUME_DELAY_MS;
      needsSync = true;
    };

    /**
     * The thumb is written imperatively rather than through state: the loop
     * moves the row every frame, and 60 re-renders a second to reposition one
     * div is a cost with nothing to show for it.
     */
    const paintThumb = () => {
      const max = maxScroll();
      if (max <= 1) {
        track.dataset.visible = "false";
        return;
      }
      track.dataset.visible = "true";

      const trackWidth = track.clientWidth;
      const thumbWidth = Math.max(MIN_THUMB_PX, (el.clientWidth / el.scrollWidth) * trackWidth);
      const progress = Math.min(1, Math.abs(el.scrollLeft) / max);

      thumb.style.width = `${thumbWidth}px`;
      // `insetInlineStart` puts 0 at the right edge under RTL, which is where
      // progress 0 sits in both scrollLeft conventions.
      thumb.style.insetInlineStart = `${progress * (trackWidth - thumbWidth)}px`;
      thumb.setAttribute("aria-valuenow", String(Math.round(progress * 100)));
    };

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);

      /**
       * Clamped to 100ms. `requestAnimationFrame` does not fire in a hidden
       * tab, so the first frame after one is restored carries the whole absence
       * as `delta` — without the clamp the row lurches several cards at the one
       * moment it must not.
       */
      const delta = lastTime ? Math.min(now - lastTime, 100) : 0;
      lastTime = now;

      if (hovering || focused || touching || dragging || document.hidden) return;
      if (now < resumeAt) return;

      // Resuming after the user moved it: continue from where the row actually
      // sits, not from the loop's stale idea of it.
      if (needsSync) {
        position = Math.abs(el.scrollLeft);
        needsSync = false;
      }

      /**
       * A row that already fits does not drift, and that is deliberate. Motion
       * exists to reveal cards that are off-screen; when every card is visible
       * there is nothing to reveal, so drifting would slide a click target out
       * from under the pointer.
       *
       * Measured against the real pool: `clientWidth` caps at 1120 (the page
       * has a max-width wrapper), so the threshold is `252n - 12 > 1120` — five
       * cards on desktop. Mobile overflows from two cards up and always drifts.
       */
      const max = maxScroll();
      if (max <= 1) return;

      position += ((DRIFT_SPEED * delta) / 1000) * direction;
      if (position >= max) {
        position = max;
        direction = -1;
      } else if (position <= 0) {
        position = 0;
        direction = 1;
      }
      el.scrollLeft = position * sign;
    };

    /** Re-read after any scroll we did not cause. */
    const syncPosition = () => {
      position = Math.abs(el.scrollLeft);
    };

    const enter = () => {
      hovering = true;
    };
    const leave = () => {
      hovering = false;
      syncPosition();
    };
    const focusIn = () => {
      focused = true;
      syncPosition();
    };
    const focusOut = () => {
      focused = false;
      syncPosition();
    };
    const touchStart = () => {
      touching = true;
    };
    const touchEnd = () => {
      touching = false;
      syncPosition();
    };
    const onScroll = () => {
      paintThumb();
    };

    // ---- the scrollbar ----

    /** Where the pointer sits along the track, as 0..1 from the start edge. */
    const progressFromPointer = (clientX: number) => {
      const rect = track.getBoundingClientRect();
      const rtl = getComputedStyle(el).direction === "rtl";
      const x = clientX - rect.left;
      const fromStart = rtl ? rect.width - x : x;
      const thumbWidth = thumb.getBoundingClientRect().width;
      const travel = rect.width - thumbWidth;
      if (travel <= 0) return 0;
      return Math.min(1, Math.max(0, (fromStart - thumbWidth / 2) / travel));
    };

    const scrollToProgress = (progress: number) => {
      position = progress * maxScroll();
      el.scrollLeft = position * sign;
      paintThumb();
    };

    const dragMove = (event: PointerEvent) => {
      if (!dragging) return;
      scrollToProgress(progressFromPointer(event.clientX));
    };

    const dragEnd = (event: PointerEvent) => {
      if (!dragging) return;
      dragging = false;
      thumb.releasePointerCapture?.(event.pointerId);
      userDrove();
    };

    const dragStart = (event: PointerEvent) => {
      dragging = true;
      thumb.setPointerCapture?.(event.pointerId);
      scrollToProgress(progressFromPointer(event.clientX));
      event.preventDefault();
    };

    /** Clicking the empty part of the track jumps there. */
    const trackClick = (event: PointerEvent) => {
      if (event.target === thumb) return;
      scrollToProgress(progressFromPointer(event.clientX));
      userDrove();
    };

    const thumbKeys = (event: KeyboardEvent) => {
      const step = el.clientWidth * (event.key === "PageDown" || event.key === "PageUp" ? 0.9 : 0.25);
      const rtl = getComputedStyle(el).direction === "rtl";
      let delta = 0;
      if (event.key === "ArrowRight") delta = rtl ? -step : step;
      else if (event.key === "ArrowLeft") delta = rtl ? step : -step;
      else if (event.key === "PageDown") delta = step;
      else if (event.key === "PageUp") delta = -step;
      else if (event.key === "Home") delta = -maxScroll();
      else if (event.key === "End") delta = maxScroll();
      else return;

      event.preventDefault();
      position = Math.min(maxScroll(), Math.max(0, position + delta));
      el.scrollLeft = position * sign;
      paintThumb();
      userDrove();
    };

    el.addEventListener("pointerenter", enter);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("focusin", focusIn);
    el.addEventListener("focusout", focusOut);
    el.addEventListener("touchstart", touchStart, { passive: true });
    el.addEventListener("touchend", touchEnd, { passive: true });
    el.addEventListener("touchcancel", touchEnd, { passive: true });
    el.addEventListener("wheel", userDrove, { passive: true });
    el.addEventListener("touchmove", userDrove, { passive: true });
    el.addEventListener("keydown", userDrove);
    el.addEventListener("scroll", onScroll, { passive: true });

    thumb.addEventListener("pointerdown", dragStart);
    thumb.addEventListener("pointermove", dragMove);
    thumb.addEventListener("pointerup", dragEnd);
    thumb.addEventListener("pointercancel", dragEnd);
    thumb.addEventListener("keydown", thumbKeys);
    track.addEventListener("pointerdown", trackClick);

    /** The row's width changes with the viewport and with the cards. */
    const observer = new ResizeObserver(paintThumb);
    observer.observe(el);
    observer.observe(track);

    paintThumb();
    if (!reduced) frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      el.style.scrollSnapType = "";
      el.removeEventListener("pointerenter", enter);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("focusin", focusIn);
      el.removeEventListener("focusout", focusOut);
      el.removeEventListener("touchstart", touchStart);
      el.removeEventListener("touchend", touchEnd);
      el.removeEventListener("touchcancel", touchEnd);
      el.removeEventListener("wheel", userDrove);
      el.removeEventListener("touchmove", userDrove);
      el.removeEventListener("keydown", userDrove);
      el.removeEventListener("scroll", onScroll);
      thumb.removeEventListener("pointerdown", dragStart);
      thumb.removeEventListener("pointermove", dragMove);
      thumb.removeEventListener("pointerup", dragEnd);
      thumb.removeEventListener("pointercancel", dragEnd);
      thumb.removeEventListener("keydown", thumbKeys);
      track.removeEventListener("pointerdown", trackClick);
    };
  }, [itemsKey]);

  if (items.length === 0) return null;

  return (
    <div>
      <ul
        ref={ref}
        id="trending-strip"
        /**
         * `tabIndex={0}` because this is a scrollable region: without it the
         * arrow keys scroll the page rather than the row. The cards inside are
         * links and focusable on their own, so this only adds the container
         * stop that makes arrow-key scrolling reachable — and the global
         * `:focus-visible` rule gives it a ring.
         */
        tabIndex={0}
        aria-label="منتجات رائجة"
        className="trending-strip no-scrollbar mt-4 flex gap-3 overflow-x-auto overscroll-x-contain pb-2"
      >
        {items.map((item) => (
          <li key={item.id}>
            <Link
              href={item.href}
              /**
               * A fixed width **and** a fixed height. The row is in motion, so a
               * card 8px shorter than its neighbour reads as the strip rippling
               * rather than as a shorter product name.
               */
              className="flex h-[11.5rem] w-[15rem] flex-col rounded-2xl border surface p-4 transition-colors hover:border-brand-400 hover:bg-brand-50/50 dark:hover:bg-ink-800/60"
            >
              <span className="flex items-center gap-2">
                <span
                  aria-hidden
                  className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-[var(--surface-muted)] text-[10px] font-bold uppercase text-muted"
                >
                  {item.brand.slice(0, 1)}
                </span>
                <span className="truncate text-[11px] font-semibold uppercase tracking-wide text-muted">
                  {item.brand}
                </span>
              </span>

              <span className="clamp-2 mt-2 h-[2.35rem] text-[13px] font-semibold leading-snug">
                <bdi>{item.name}</bdi>
              </span>
              <span className="mt-1 block truncate text-[11px] text-muted">{item.type}</span>

              <span className="mt-auto block">
                {/* Source order is reading order: «يبدأ من» is a preposition
                    governing the number, so in RTL it sits to its right. It
                    still loses the size argument — 10px against 26px means the
                    number is what the eye lands on. */}
                <span className="flex items-baseline gap-1.5">
                  <span className="text-[10px] text-muted">يبدأ من</span>
                  <span className="ltr-nums text-[1.6rem] font-extrabold leading-none tabular-nums text-deal-700 dark:text-deal-300">
                    {item.price}
                  </span>
                  <span className="text-xs font-bold text-deal-700 dark:text-deal-300">ر.س</span>
                </span>

                {/* Not green: that is reserved for cheapest-offer semantics, the
                    price above already is that offer, and two green elements in
                    one card dilute both. The row is always laid out, empty or
                    not — otherwise a card with no spread sits its price ~22px
                    lower and a row in motion turns that into prices bobbing. */}
                <span className="mt-2 block h-[1.35rem]">
                  {item.saving && (
                    <span className="ltr-nums inline-block rounded-full border px-2 py-0.5 text-[10px] font-semibold text-muted">
                      فرق {item.saving} ر.س
                    </span>
                  )}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>

      {/*
        The visible scrollbar. The row is `no-scrollbar`, so without this there
        is no affordance at all — nothing tells a user the row can be moved by
        hand, and on a trackpad-less desktop there is no way to do it.

        `data-visible` rather than conditional rendering: the effect owns the
        geometry and toggling an attribute avoids a re-render on every resize.
      */}
      <div
        ref={trackRef}
        data-visible="false"
        className="relative mx-auto mt-1 h-1.5 w-full max-w-[16rem] cursor-pointer rounded-full bg-[var(--surface-muted)] data-[visible=false]:invisible"
      >
        <div
          ref={thumbRef}
          role="scrollbar"
          aria-controls="trending-strip"
          aria-orientation="horizontal"
          aria-label="تمرير المنتجات الرائجة"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={0}
          tabIndex={0}
          className="absolute top-0 h-full cursor-grab touch-none rounded-full bg-[var(--text-muted)] opacity-40 transition-opacity hover:opacity-70 focus-visible:opacity-100 active:cursor-grabbing"
        />
      </div>
    </div>
  );
}