"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { LiveStoreCard, type LiveOfferView } from "./LiveStoreCard";
import { PriceComparison } from "./PriceComparison";
import { formatPrice } from "@/lib/format";
import { PriceSpread } from "./PriceSpread";
import { isComparableOffer } from "@/lib/pricing";
import {
  beginPriceGeneration,
  cancelPriceGenerationsBefore,
  enqueuePriceFetch,
  QueueDropped,
  reportRateLimited,
} from "@/lib/priceQueue";
import { pickStorePhoto } from "@/lib/storeImageHosts";
import { getStore } from "@/lib/stores";
import { STORE_IDS } from "@/lib/stores";
import type { ProductWithOffers, StoreId } from "@/lib/types";
import type { FetchFailureReason } from "@/lib/scrape/types";

/**
 * Owns the price area of a product card, and decides which of two very
 * different things is on screen.
 *
 * Before live prices are fetched, the seeded comparison renders — those numbers
 * are hashed from the product id (`pricing.ts`) and are **not** what the store
 * charges. Once real prices arrive they **replace** that grid rather than
 * appearing beneath it. Showing both at once was the wrong call: two prices for
 * the same store, one of them fictional, is worse than either alone.
 */

interface LiveResult {
  storeId: StoreId;
  offer: {
    name: string;
    price: number;
    /** The store's own pre-discount price. Was omitted here, which is defect 4. */
    wasPrice?: number;
    /**
     * The store's product photo.
     *
     * **The server has always sent this.** `/api/prices` streams a complete
     * `StoreFetchResult`, whose `offer` is a whole `ScrapedOffer`, and
     * `imageUrl` has been on that object the entire time — it died here, at the
     * client type boundary, exactly as `wasPrice` did on the line above. The
     * fix is a field, not a request: no extra fetch, no extra store traffic.
     */
    imageUrl?: string;
    inStock: boolean;
    exactVariant: boolean;
    /** Confidence from the matcher — decides the badge and the withhold. */
    confidence?: "high" | "medium" | "low";
    variantCapacity?: string;
    condition?: "refurbished";
  } | null;
  source: "live" | "cache" | "stale-cache" | "none";
  ageMs: number;
  reason?: FetchFailureReason;
}

interface PriceResponse {
  results: LiveResult[];
  successCount: number;
  scrapingEnabled: boolean;
  /** True when the request consumed a caller rate-limit slot. */
  chargedRateLimit?: boolean;
  error?: string;
  /** Present on a 429: how long the caller should wait. */
  retryAfterMs?: number;
}

type State =
  | { status: "idle" }
  /** Streaming: `results` grows as stores answer, so the grid fills in live. */
  | { status: "loading"; results: LiveResult[] }
  | { status: "ready"; results: LiveResult[]; successCount: number }
  | { status: "error"; message: string };

/** One NDJSON line from `/api/prices?stream=1`. */
type StreamLine =
  | { type: "start"; scrapingEnabled: boolean; chargedRateLimit?: boolean }
  | { type: "result"; result: LiveResult }
  | { type: "done"; successCount: number }
  | { type: "error"; error: string };

export function PriceSection({
  item,
  autoFetch = false,
  onPhoto,
}: {
  item: ProductWithOffers;
  /** True when at least one store is enabled — otherwise auto-fetching is pointless traffic. */
  autoFetch?: boolean;
  /**
   * Called with a product photo once a store answers, so the card's thumbnail
   * can replace the generated tile without a reload.
   *
   * A callback rather than the section rendering the image itself: the
   * thumbnail lives in the card *header*, several DOM levels up, and the live
   * results only exist down here. `ProductCardBody` owns the state and hands
   * this down — see the note there for why the lift is small.
   */
  onPhoto?: (url: string) => void;
}) {
  const { product } = item;
  const [state, setState] = useState<State>({ status: "idle" });
  // Relative times differ between server and client clocks, so they are only
  // rendered after mount to avoid a hydration mismatch.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  /**
   * This card's place in the queue, and the handle that stops its request.
   *
   * The generation is claimed on mount so every card of one page shares a rank
   * and outranks the page before it. The controller is what actually reaches
   * the server: aborting the `fetch` closes the NDJSON stream, which fires the
   * route's `cancel()` and stops the store fetches behind it.
   */
  const generation = useRef<number>(0);
  if (generation.current === 0) generation.current = beginPriceGeneration();
  const inFlight = useRef<AbortController | null>(null);

  /**
   * Hand the card's thumbnail a photo as soon as a store answers with one.
   *
   * Runs on every `state` change rather than once at `done`, because the whole
   * point of the NDJSON stream is that stores answer at wildly different speeds
   * — waiting for the slowest to paint the picture would undo that. Amazon is
   * first in `PHOTO_STORE_ORDER` and usually first back, so in practice the
   * photo lands with the first price.
   *
   * `results` is re-scanned rather than diffed: `pickStorePhoto` is a pure scan
   * of at most five entries, and the effect only calls up when the chosen URL
   * actually changes, so a later store answering cannot swap the picture the
   * shopper is already looking at for an equivalent one.
   */
  const lastPhoto = useRef<string | null>(null);
  const results = state.status === "loading" || state.status === "ready" ? state.results : null;
  useEffect(() => {
    if (!onPhoto || !results) return;
    const photo = pickStorePhoto(
      results.map((result) => ({ storeId: result.storeId, imageUrl: result.offer?.imageUrl })),
    );
    if (!photo || photo === lastPhoto.current) return;
    lastPhoto.current = photo;
    onPhoto(photo);
  }, [results, onPhoto]);

  useEffect(() => {
    const mine = generation.current;
    return () => {
      // Unmount means navigation or a new search. Stop the request this card
      // owns, then bin everything queued for older pages — without both, the
      // next search waits out work nobody is looking at.
      inFlight.current?.abort();
      cancelPriceGenerationsBefore(mine);
    };
  }, []);

  const load = useCallback(
    async (force: boolean) => {
      setState({ status: "loading", results: [] });
      try {
        const params = new URLSearchParams({ p: product.id, stream: "1" });
        if (force) params.set("force", "1");

        // Through the shared queue: a page of 20 products must not fire 20
        // requests at once. The queue only pauses after responses that actually
        // hit a store, so a fully cached page still fills in immediately.
        const data = await enqueuePriceFetch<{ results: LiveResult[]; successCount: number } | null>(
          async () => {
            const controller = new AbortController();
            inFlight.current = controller;
            const response = await fetch(`/api/prices?${params}`, {
              cache: "no-store",
              signal: controller.signal,
            });

            // A 429 arrives as plain JSON, before any stream starts.
            if (response.status === 429) {
              const body = (await response.json().catch(() => ({}))) as { retryAfterMs?: number };
              reportRateLimited(body.retryAfterMs ?? 5000);
              throw new Error("rate-limited");
            }
            if (!response.ok || !response.body) throw new Error("failed");

            /**
             * Read NDJSON line by line and paint each store as it lands, rather
             * than waiting for the slowest. A chunk can split mid-line, so the
             * tail is carried over to the next read.
             */
            const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
            const collected: LiveResult[] = [];
            let buffer = "";
            let successCount = 0;
            let charged = true;

            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              buffer += value;

              const lines = buffer.split("\n");
              buffer = lines.pop() ?? "";

              for (const line of lines) {
                if (!line.trim()) continue;
                let parsed: StreamLine;
                try {
                  parsed = JSON.parse(line) as StreamLine;
                } catch {
                  // Skipping is right — one bad line must not kill the stream —
                  // but silence is not: if the NDJSON shape ever changes, every
                  // line is malformed and the grid renders empty with nothing
                  // in the console to say why.
                  console.warn("[prices] unparseable stream line", line.slice(0, 200));
                  continue;
                }

                if (parsed.type === "start") {
                  charged = parsed.chargedRateLimit !== false;
                } else if (parsed.type === "result") {
                  collected.push(parsed.result);
                  // Snapshot: React must see a new array to re-render.
                  setState({ status: "loading", results: [...collected] });
                } else if (parsed.type === "done") {
                  successCount = parsed.successCount;
                } else if (parsed.type === "error") {
                  throw new Error(parsed.error);
                }
              }
            }

            return {
              value: { results: collected, successCount },
              // Pace on what the *server* charged, not on whether a store was
              // contacted. Those diverge when every store is backing off.
              usedNetwork: charged,
            };
          },
          generation.current,
        );

        if (!data) return;
        setState({ status: "ready", results: data.results, successCount: data.successCount });
      } catch (error) {
        /**
         * A dropped queue item or an aborted fetch is not a failure — the card
         * asking for it has gone. Returning to `idle` rather than `error`
         * keeps «تعذّر جلب الأسعار» off a page the shopper deliberately left,
         * and off the one they navigated to.
         */
        if (error instanceof QueueDropped || (error instanceof Error && error.name === "AbortError")) {
          setState({ status: "idle" });
          return;
        }
        const rateLimited = error instanceof Error && error.message === "rate-limited";
        setState({
          status: "error",
          message: rateLimited
            ? "طلبات كثيرة. أعد المحاولة بعد ثوانٍ."
            : "تعذّر جلب الأسعار المباشرة.",
        });
      }
    },
    [product.id],
  );

  /**
   * Auto-fetch once the card is near the viewport.
   *
   * Deliberately not on mount: most of a 20-product page is never scrolled to,
   * and fetching it anyway would spend the store's rate-limit budget on rows
   * nobody looked at. `rootMargin` starts the fetch slightly before the card is
   * visible so the price is usually there by the time it is.
   */
  const cardRef = useRef<HTMLDivElement | null>(null);
  const requested = useRef(false);

  useEffect(() => {
    if (!autoFetch || requested.current) return;
    const element = cardRef.current;
    if (!element) return;

    // Without IntersectionObserver, fall back to fetching straight away — the
    // queue still paces it, so the cost is ordering, not volume.
    if (typeof IntersectionObserver === "undefined") {
      requested.current = true;
      void load(false);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting) || requested.current) return;
        requested.current = true;
        observer.disconnect();
        void load(false);
      },
      { rootMargin: "300px" },
    );

    observer.observe(element);
    return () => observer.disconnect();
  }, [autoFetch, load]);

  const busy = state.status === "loading";

  // Results stream in, so the grid renders from whatever has arrived — a store
  // that answers in 340ms is shown while a slower one is still being waited on.
  const byStore = new Map<StoreId, LiveResult>();
  if (state.status === "ready" || state.status === "loading") {
    for (const result of state.results) byStore.set(result.storeId, result);
  }

  const arrivedWithPrice = [...byStore.values()].some((result) => result.offer !== null);
  // Switch to the live grid as soon as *any* store has a real price, rather
  // than waiting for the run to finish.
  const showingLive =
    (state.status === "ready" && state.successCount > 0) ||
    (state.status === "loading" && arrivedWithPrice);

  /**
   * Only exact-spec, new, in-stock rows compete for «السعر الأرخص».
   *
   * `isComparableOffer` is the same predicate the server grid uses — a second
   * copy of the rule here is how the two grids would disagree about which card
   * is green. A 128GB row answering a 256GB query is displayed and never
   * badged; if *no* store has an exact-spec offer the badge is withheld
   * entirely, which is the right answer when there is nothing valid to compare.
   */
  const comparable = showingLive
    ? [...byStore.entries()].filter(([, result]) => result.offer && isComparableOffer(result.offer))
    : [];

  let cheapestStore: StoreId | null = null;
  let best = Number.POSITIVE_INFINITY;
  for (const [storeId, result] of comparable) {
    if (result.offer!.price < best) {
      best = result.offer!.price;
      cheapestStore = storeId;
    }
  }

  // The delta is computed over the same set as the badge. Over a wider one it
  // would quote a saving against a product the shopper did not ask for.
  const liveSaving = (() => {
    const prices = comparable.map(([, result]) => result.offer!.price);
    return prices.length > 1 ? Math.max(...prices) - Math.min(...prices) : 0;
  })();

  // While fetching, show four shimmering placeholders rather than a static
  // "no price" grid. The wait is genuinely seconds long (stores are paced at
  // one request each per 5s), so the difference between "loading" and "broken"
  // has to be visible — that is most of what made this feel slow.
  if (busy && !showingLive) {
    return (
      <div className="space-y-3" ref={cardRef}>
        <div className="flex items-center gap-2 text-xs text-muted">
          <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" />
          جارٍ جلب الأسعار…
        </div>
        {/* The spread's box, reserved while loading so the grid does not move
            down when the second store answers and the track appears. */}
        <PriceSpread offers={[]} />
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-5">
          {STORE_IDS.map((storeId) => (
            <div
              key={storeId}
              className="flex h-full animate-pulse flex-col rounded-2xl border bg-[var(--surface-muted)] p-3.5"
            >
              <div className="flex items-center gap-2">
                {/* No letters in a placeholder. At 40% opacity the initials
                    fell under AA, and they carry nothing a screen reader or a
                    sighted user needs — the store's name is spelled out beside
                    them. A plain colour block reads the same and says nothing. */}
                <span
                  aria-hidden
                  className="h-6 w-6 shrink-0 rounded-md opacity-40"
                  style={{ backgroundColor: getStore(storeId).color }}
                />
                <span className="h-3.5 w-16 rounded bg-[var(--surface-raised)]" />
              </div>
              <div className="mt-4 h-6 w-24 rounded bg-[var(--surface-raised)]" />
              <div className="mt-3 h-3 w-full rounded bg-[var(--surface-raised)]" />
              <div className="mt-1.5 h-3 w-2/3 rounded bg-[var(--surface-raised)]" />
              <div className="mt-4 h-9 w-full rounded-xl bg-[var(--surface-raised)]" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3" ref={cardRef}>
      {showingLive ? (
        <>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="rounded-full bg-deal-100 px-2 py-0.5 font-bold text-deal-800 dark:bg-deal-800/25 dark:text-deal-200">
              أسعار مباشرة من المتاجر
            </span>
            {cheapestStore && (
              <span className="font-semibold text-deal-700 dark:text-deal-300">
                الأرخص: {getStore(cheapestStore).nameAr}
              </span>
            )}
            {liveSaving > 0 && (
              <span className="text-muted">
                فرق حتى <span className="ltr-nums tabular-nums">{formatPrice(liveSaving)}</span> ر.س
              </span>
            )}
            {/* The cheapest badge is provisional until every store has replied —
                saying so is better than silently re-ranking under the shopper. */}
            {busy && (
              <span className="flex items-center gap-1.5 text-muted">
                <span className="inline-block h-2.5 w-2.5 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" />
                بانتظار بقية المتاجر…
              </span>
            )}
          </div>

          {/* The same spread the cached grid draws, from the same component —
              two implementations of one summary is how the two start
              disagreeing. */}
          <PriceSpread
            offers={comparable.map(([storeId, result]) => ({
              storeId,
              total: result.offer!.price,
            }))}
          />

          {/*
            Same layout rule as the cached grid: on a narrow screen the cheapest
            card is full width and first, so the answer is in the viewport
            without scrolling. See `PriceComparison` for why this is CSS only.
          */}
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-5">
            {STORE_IDS.map((storeId) => {
              const result = byStore.get(storeId);
              const isCheapest = cheapestStore === storeId;
              const cell = isCheapest
                ? "order-first col-span-2 lg:order-none lg:col-span-1"
                : "";

              // Still streaming and this store has not answered yet. The
              // skeleton carries the same box the answer will occupy — same
              // padding, same badge row, same button height — so the card does
              // not resize when the price lands. That is what keeps CLS at 0
              // while four stores reply at four different speeds.
              if (!result && busy) {
                const store = getStore(storeId);
                return (
                  <div
                    key={storeId}
                    className={`flex h-full animate-pulse flex-col rounded-2xl border bg-[var(--surface-muted)] p-3.5 ${cell}`}
                  >
                    <div className="flex items-center gap-2">
                      <span
                        aria-hidden
                        className="h-6 w-6 shrink-0 rounded-md opacity-40"
                        style={{ backgroundColor: store.color }}
                      />
                      <span className="h-3.5 w-16 rounded bg-[var(--surface-raised)]" />
                    </div>
                    <div className="mt-4 h-6 w-24 rounded bg-[var(--surface-raised)]" />
                    <div className="mt-3 h-3 w-full rounded bg-[var(--surface-raised)]" />
                    <div className="mt-auto h-9 w-full rounded-xl bg-[var(--surface-raised)]" />
                  </div>
                );
              }
              const view: LiveOfferView | null = result?.offer
                ? {
                    storeId,
                    price: result.offer.price,
                    wasPrice: result.offer.wasPrice,
                    inStock: result.offer.inStock,
                    name: result.offer.name,
                    ageMs: result.ageMs,
                    stale: result.source === "stale-cache",
                    exactVariant: result.offer.exactVariant !== false,
                    confidence: result.offer.confidence,
                    variantCapacity: result.offer.variantCapacity,
                    condition: result.offer.condition,
                  }
                : null;

              return (
                // `settle` runs when the card replaces its skeleton — the store
                // answered. Keyed by store, so React reuses the element and the
                // animation does not replay on every re-render.
                <div key={storeId} className={`settle ${cell}`}>
                  <LiveStoreCard
                    storeId={storeId}
                    offer={view}
                    reason={result?.reason}
                    productId={product.id}
                    query={product.name}
                    isCheapest={isCheapest}
                    cheapestTotal={cheapestStore ? best : undefined}
                    mounted={mounted}
                  />
                </div>
              );
            })}
          </div>

          <p className="text-[11px] text-muted">
            الأسعار من صفحات بحث المتاجر وقد تختلف عن صفحة المنتج. السعر النهائي هو المعروض
            في المتجر عند الشراء.
          </p>
        </>
      ) : (
        <PriceComparison item={item} mounted={mounted} />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <button
          type="button"
          /**
           * Always a refresh. It used to pass `state.status === "ready"`, so
           * the first click merely *fetched* (returning the same cached price
           * the server had already rendered) and only the second actually
           * refreshed — the age appearing in between made it look like a
           * reveal. The age is now on the server payload, so there is nothing
           * left for a first click to uncover and the label is honest.
           */
          onClick={() => void load(true)}
          disabled={busy}
          className="rounded-full border px-3 py-1 text-xs font-semibold transition hover:bg-[var(--surface-muted)] disabled:opacity-50"
        >
          {busy
            ? "جارٍ جلب الأسعار…"
            : showingLive
              ? "تحديث الأسعار"
              : "اعرض الأسعار المباشرة"}
        </button>

        {busy && <span className="text-xs text-muted">قد يستغرق ذلك حتى 30 ثانية.</span>}

        {state.status === "ready" && state.successCount === 0 && (
          <span className="text-xs text-amber-700 dark:text-amber-300">
            لم يستجب أي متجر. أعد المحاولة بعد قليل.
          </span>
        )}

        {state.status === "error" && (
          <span className="text-xs font-medium text-amber-700 dark:text-amber-300">
            {state.message}
          </span>
        )}
      </div>
    </div>
  );
}
