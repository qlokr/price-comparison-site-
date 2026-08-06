"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";

/**
 * The trending strip: a row of cards that drifts sideways on its own.
 *
 * ## Native scrolling, driven one pixel at a time
 *
 * There is no carousel here and no library. The row is an ordinary
 * `overflow-x-auto` element with scroll-snap under it, and "auto-motion" is a
 * `requestAnimationFrame` loop adding a fraction of a pixel to `scrollLeft`.
 * That distinction is what makes every requirement below cheap: momentum,
 * trackpad gestures, shift-wheel, keyboard scrolling, RTL and the scrollbar are
 * the browser's, and stopping the drift is one boolean. A transform-based
 * carousel would have to reimplement all of it, and would fight the user's
 * finger rather than yield to it.
 *
 * ~18px/s is a drift rather than a slideshow: a card takes roughly fifteen
 * seconds to cross, so nothing ever jumps between positions and a shopper who
 * looks away for a second does not lose their place.
 *
 * ## It reverses at the end; it does not wrap
 *
 * The two ways to loop are cloning the cards or jumping back to the start. The
 * first duplicates every card in the accessibility tree for a purely visual
 * effect, and the second is exactly the jump this is meant not to do. Reversing
 * is continuous, needs no extra DOM, and reads as the row settling back.
 *
 * ## Every way it stops
 *
 * Pausing while someone reads is the failure mode of every auto-carousel, so
 * the pauses are not one handler with special cases but five separate reasons,
 * each on the event that actually means it:
 *
 *  • **hover** — `pointerenter`/`pointerleave`, resumes on leave.
 *  • **focus** — `focusin`/`focusout`, so tabbing into a card holds the row
 *    still while it is being read by keyboard or screen reader.
 *  • **touch** — `touchstart` pauses, `touchend` resumes. A tap that turns out
 *    to be a tap should not cost the drift.
 *  • **hidden tab** — `visibilitychange`. A background tab animating
 *    `scrollLeft` at 60fps is battery spent on a page nobody is looking at.
 *  • **the user scrolled** — permanent, see below.
 *
 * `wheel`, `touchmove` and `keydown` are the three inputs that unambiguously
 * mean "I am driving this now", and any of them stops the motion **for the
 * session**, not merely until the pointer leaves. Someone who has taken control
 * of a row and then watches it start creeping again has been overruled by their
 * own page. The flag is module-scope rather than component state on purpose: in
 * the App Router this module outlives client navigation, so the decision holds
 * across pages the way "for that session" implies, and it survives the strip
 * unmounting and remounting.
 *
 * Deliberately **not** implemented by diffing scroll positions to detect a
 * "foreign" scroll. The loop writes `scrollLeft` itself, so every frame emits a
 * `scroll` event that is indistinguishable from a user's; input events are the
 * only signal that is not self-inflicted.
 *
 * ## RTL
 *
 * `scrollLeft` in an RTL container is **0 at the right edge and goes negative**
 * toward the end. So the loop keeps its own non-negative `position` and applies
 * the sign at the end, and `direction` is read from the computed style rather
 * than assumed — the same derivation `ChipRow` uses. Getting this wrong is
 * silent: the row simply never moves, because it is already pinned at 0.
 *
 * `prefers-reduced-motion: reduce` returns before the loop is ever started, so
 * this is a plain scrollable row for that user — not a slower one.
 */

/**
 * Set once the user scrolls the strip themselves, and never cleared.
 *
 * Module scope, not `useState`: see the note above on what "for that session"
 * has to survive.
 */
let userTookOver = false;

/** Pixels per second. Slow enough to read a card that is moving. */
const DRIFT_SPEED = 18 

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

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    /**
     * Which way `scrollLeft` runs, **measured rather than assumed**.
     *
     * There are two live conventions for a right-to-left scroller. One puts 0
     * at the right edge and goes negative toward the end; the other keeps the
     * range at `[0, max]` with 0 still at the right edge. Both are current, and
     * an assumption picks one and is silently wrong on the other — wrong in the
     * worst way, because the failure is a row that never moves at all rather
     * than one that moves oddly, and a screenshot cannot tell those apart.
     *
     * This codebase already carried the assumption: `ChipRow` documented the
     * negative form as fact. Probed here, Chrome 3-something on Windows
     * **clamps `scrollLeft = -1` to 0** — so it is the non-negative convention,
     * and the assumption was false on the one browser it was written against.
     *
     * The probe is three lines and runs once at mount, while the row is at rest
     * at its start edge in either convention: ask for one pixel past the start
     * and see whether the browser allows it.
     */
    /**
     * Snap is suspended **while the drift is running**, and handed back the
     * moment the user takes over.
     *
     * Scroll-snap re-snaps after a programmatic scroll, and it does it for
     * `proximity` as well as `mandatory` — so every 0.3px the loop added was
     * pulled straight back to the first card's snap point and the row sat at
     * exactly 0 forever. That failure is invisible in a screenshot and reads as
     * "the animation is broken" rather than "two features are fighting", which
     * is why it took a timing harness to see at all.
     *
     * Suspending it is not a compromise on the requirement: snap exists to
     * tidy up the end of a *manual* scroll, and while the row is drifting there
     * are no manual scrolls to tidy. `stop()` restores it by clearing the
     * inline style, so the stylesheet's `proximity` takes over again for
     * exactly the interaction it was written for. Reduced motion returns above
     * this line and never suspends it at all.
     */
    el.style.scrollSnapType = "none";

    /**
     * Which way `scrollLeft` runs, **measured rather than assumed**, and
     * measured *after* snap is off.
     *
     * There are two live conventions for a right-to-left scroller: 0 at the
     * right edge going negative toward the end, or a plain `[0, max]` range.
     * An assumption picks one and is silently wrong on the other in the worst
     * possible way — the row does not move at all, which looks like a broken
     * animation rather than a sign error.
     *
     * The probe asks for one pixel past the start and sees whether the browser
     * allows it. Its position in this function is load-bearing: run above the
     * line that suspends snapping, the snap engine pulls the probe pixel back
     * to 0 and the probe concludes the opposite of the truth. That is not
     * hypothetical — it is what this code did, and the two bugs disguised each
     * other, because a row pinned at 0 by snapping and a row pinned at 0 by a
     * sign error are the same screenshot.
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

    const stop = () => {
      userTookOver = true;
      // The row is theirs now, so snapping goes back to doing its job.
      el.style.scrollSnapType = "";
    };

    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);

      /**
       * Clamped to 100ms. `requestAnimationFrame` does not fire in a hidden
       * tab, so the first frame after one is restored carries the whole
       * absence as `delta` — without the clamp the row lurches several cards
       * at the moment the user looks at it, which is the one time it must not.
       */
      const delta = lastTime ? Math.min(now - lastTime, 100) : 0;
      lastTime = now;

      if (userTookOver || hovering || focused || touching || document.hidden) return;

      /**
       * **A row that already fits does not drift, and that is deliberate.**
       *
       * Motion here exists to reveal cards that are off-screen. When every
       * card is visible there is nothing to reveal, so drifting would be
       * decoration that slides a click target out from under the pointer.
       *
       * Measured with `npm run diag:stripgeom`, against the real pool:
       *
       *   cards   390px max   1280px max   1920px max
       *       4         528            0            0   static on desktop
       *       5         780          128          128   drifts everywhere
       *       7        1284          632          632   drifts everywhere
       *
       * `clientWidth` caps at **1120** for both 1280 and 1920 — the page has a
       * max-width wrapper — so the threshold is `252n - 12 > 1120`, i.e. five
       * cards, and 1920 is not a separate case. Mobile overflows from two
       * cards up and always drifts.
       *
       * The alternative considered was duplicating the cards to force overflow.
       * Rejected: a marquee of four cards shows the same four again, so the
       * motion carries no information, and it would cost aria-hidden clones,
       * focus-order surgery and a seamless-wrap implementation — the carousel
       * complexity this component exists without. A static row on a
       * nearly-empty cache is the honest rendering of a nearly-empty cache;
       * the fix for that is warming it, not animating around it.
       */
      const max = el.scrollWidth - el.clientWidth;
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

    /**
     * Re-read after any scroll we did not cause, so resuming from a hover
     * continues from where the row actually sits rather than snapping back to
     * the loop's stale idea of it.
     */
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

    el.addEventListener("pointerenter", enter);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("focusin", focusIn);
    el.addEventListener("focusout", focusOut);
    el.addEventListener("touchstart", touchStart, { passive: true });
    el.addEventListener("touchend", touchEnd, { passive: true });
    el.addEventListener("touchcancel", touchEnd, { passive: true });
    el.addEventListener("wheel", stop, { passive: true });
    el.addEventListener("touchmove", stop, { passive: true });
    el.addEventListener("keydown", stop);

    frame = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(frame);
      el.style.scrollSnapType = "";
      el.removeEventListener("pointerenter", enter);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("focusin", focusIn);
      el.removeEventListener("focusout", focusOut);
      el.removeEventListener("touchstart", touchStart);
      el.removeEventListener("touchend", touchEnd);
      el.removeEventListener("touchcancel", touchEnd);
      el.removeEventListener("wheel", stop);
      el.removeEventListener("touchmove", stop);
      el.removeEventListener("keydown", stop);
    };
  }, [items.length]);

  if (items.length === 0) return null;

  return (
    <ul
      ref={ref}
      /**
       * `tabIndex={0}` because this is a scrollable region: without it the
       * arrow keys scroll the page rather than the row, which is half of the
       * keyboard requirement. The cards inside are links and focusable on their
       * own, so this only adds the container stop that makes arrow-key
       * scrolling reachable — and the global `:focus-visible` rule gives it a
       * ring, so the stop is never invisible.
       *
       * Scroll-snap lives in `.trending-strip` rather than in a `snap-x`
       * utility — see the note in `globals.css` and the suspension above.
       */
      tabIndex={0}
      aria-label="منتجات رائجة"
      className="trending-strip no-scrollbar mt-4 flex gap-3 overflow-x-auto overscroll-x-contain pb-2"
    >
      {items.map((item) => (
        <li key={item.id} className="snap-start">
          <Link
            href={item.href}
            /**
             * A fixed width **and** a fixed height. The row is in motion, so a
             * card that is 8px shorter than its neighbour reads as the strip
             * rippling rather than as a shorter product name — height has to be
             * a property of the card, not of its content.
             */
            className="flex h-[11.5rem] w-[15rem] flex-col rounded-2xl border surface p-4 transition-colors hover:border-brand-400 hover:bg-brand-50/50 dark:hover:bg-ink-800/60"
          >
            {/* The quiet brand mark. What was here was a gradient tile holding
                one letter — the loudest element on the card and the only one
                carrying no information. A muted initial chip plus the brand's
                actual name is the same footprint spent on something readable,
                and it costs the page eight generated SVG data URIs less. */}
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

            {/* `font-semibold` and `text-[13px]`, down from bold at 14. The name
                was competing with the price for the eye; it is the label on the
                price, not the headline. Two lines, fixed box, so the card's
                height does not depend on how long the product is called. */}
            <span className="clamp-2 mt-2 h-[2.35rem] text-[13px] font-semibold leading-snug">
              <bdi>{item.name}</bdi>
            </span>
            <span className="mt-1 block truncate text-[11px] text-muted">{item.type}</span>

            <span className="mt-auto block">
              {/* «يبدأ من» is the one that earns less space: it is a four-letter
                  qualifier on the number, so it sits inline at 10px instead of
                  owning a line of its own. The price takes what it gives up and
                  is now unambiguously the largest thing in the card. */}
              {/* Source order is reading order. «يبدأ من» is a preposition
                  governing the number, so in RTL it has to sit to its right —
                  putting the price first rendered «2,149.00 ر.س يبدأ من», which
                  is the sentence backwards. It still loses the size argument:
                  10px against 26px means the number is what the eye lands on. */}
              <span className="flex items-baseline gap-1.5">
                <span className="text-[10px] text-muted">يبدأ من</span>
                <span className="ltr-nums text-[1.6rem] font-extrabold leading-none tabular-nums text-deal-700 dark:text-deal-300">
                  {item.price}
                </span>
                <span className="text-xs font-bold text-deal-700 dark:text-deal-300">ر.س</span>
              </span>

              {/* Not green any more, and that is the documented rule rather than
                  a taste call: green is reserved for cheapest-offer semantics,
                  the price above already is that offer, and two green elements
                  in one card dilute both. The spread is a secondary fact, so it
                  gets a neutral outline and the smallest type on the card.

                  The row is always laid out, empty or not. A fixed card height
                  alone does not stop the ripple — with the price block pinned to
                  the bottom, a card with no spread would sit its price ~22px
                  lower than its neighbour's, and a row in motion turns that into
                  the prices bobbing against each other. */}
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
  );
}
