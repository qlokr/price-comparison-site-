"use client";

/**
 * Client-side queue for automatic price fetching.
 *
 * A results page shows 20 products. Firing 20 `/api/prices` calls on mount
 * would hit our own per-IP limit (1 req/5s) and, behind it, ask four stores for
 * 80 pages at once — the exact behaviour the rate limiter exists to prevent.
 *
 * So requests are serialised here and paced, with one important refinement:
 * **only a request that actually hit a store costs a delay.** A page whose
 * prices are already cached fills in immediately, because those responses cost
 * the stores nothing. Pacing applies solely to genuinely new fetches.
 *
 * This complements rather than replaces the server-side limiter in
 * `scrape/rateLimiter.ts`. That one is authoritative and protects the stores
 * from every code path; this one just keeps the browser from queueing work that
 * would be rejected anyway.
 *
 * ## Why this is not a promise chain any more
 *
 * It used to be `chain = chain.then(task)` — a single module-scope promise,
 * strictly FIFO, with nothing ever removable. In the App Router the module is
 * not reloaded on client navigation, so that chain **outlived the page that
 * filled it**: search "iPhone", let four products queue, navigate back, search
 * something else, and the new page's first price waited out every abandoned
 * iPhone request, each holding its full 5.2s spacing. Roughly 16 seconds of
 * nothing, and the wait scaled with how much the previous page had queued.
 *
 * Two changes fix it and both are needed. Cancellation alone still leaves a
 * full page of legitimate work ahead of the newest search; newest-first alone
 * still spends store budget on pages nobody is looking at.
 */

/** Matches the per-caller window in `/api/prices`, plus a small margin. */
const SPACING_MS = 5200;

/**
 * Most items one page may keep queued.
 *
 * A results page can hold 20 cards; past a handful the shopper has either
 * scrolled — which enqueues more — or moved on. Dropping the excess at enqueue
 * time beats dropping it at run time, because it never occupies a pacing slot.
 */
const MAX_PER_GENERATION = 8;

/**
 * Age past which a queued item is dropped rather than run.
 *
 * At 5.2s spacing, 45s is roughly the ninth item. Anything that old is either
 * off-screen or on a page the shopper has left, and running it spends a store
 * request on an answer nobody will see.
 */
const MAX_AGE_MS = 45_000;

export interface QueuedResult<T> {
  value: T;
  /** True when the response required contacting at least one store. */
  usedNetwork: boolean;
}

interface QueueItem {
  generation: number;
  enqueuedAt: number;
  run: () => Promise<void>;
  /** Rejects the caller's promise. Only for items dropped without running. */
  drop: (reason: Error) => void;
}

let lastNetworkFetchAt = 0;
let draining = false;
let currentGeneration = 0;
const pending: QueueItem[] = [];

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Thrown into callers whose work was dropped. Not a failure worth showing. */
export class QueueDropped extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = "QueueDropped";
  }
}

/**
 * Starts a new generation — call once per page or search.
 *
 * Everything queued from now on outranks everything queued before, which is
 * the whole mechanism: the page the shopper is looking at always wins.
 */
export function beginPriceGeneration(): number {
  currentGeneration += 1;
  return currentGeneration;
}

/**
 * Runs `task` in the shared queue.
 *
 * `task` reports whether it hit the network so the queue knows if the next
 * caller must wait. Rejections are contained: the queue advances regardless, or
 * one failed product would stall every product below it on the page.
 */
export function enqueuePriceFetch<T>(
  task: () => Promise<QueuedResult<T>>,
  generation = currentGeneration,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const item: QueueItem = {
      generation,
      enqueuedAt: Date.now(),
      drop: reject,
      run: async () => {
        try {
          const { value, usedNetwork } = await task();
          if (usedNetwork) lastNetworkFetchAt = Date.now();
          resolve(value);
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      },
    };

    pending.push(item);

    // Trim this generation to its cap, oldest first — the newest cards are the
    // ones just scrolled into view, so they are the ones worth keeping.
    const mine = pending.filter((entry) => entry.generation === generation);
    for (const excess of mine.slice(0, Math.max(0, mine.length - MAX_PER_GENERATION))) {
      dropItem(excess, new QueueDropped("queue full for this page"));
    }

    void drain();
  });
}

/** Removes an item from the queue. Returns false if it was already gone. */
function take(item: QueueItem): boolean {
  const at = pending.indexOf(item);
  if (at === -1) return false;
  pending.splice(at, 1);
  return true;
}

/**
 * Removes an item **and** rejects its caller.
 *
 * Kept separate from `take` deliberately: an item about to run must be removed
 * without rejecting, or the caller's promise settles as a rejection moments
 * before its result arrives and the price is thrown away.
 */
function dropItem(item: QueueItem, reason: Error): void {
  if (take(item)) item.drop(reason);
}

/**
 * Drops everything queued before `generation`.
 *
 * Called when a page unmounts. Abandoned work is removed rather than merely
 * deprioritised: its `/api/prices` request would still charge the caller limit
 * and still ask four stores about a page that no longer exists.
 */
export function cancelPriceGenerationsBefore(generation: number): void {
  for (const item of [...pending]) {
    if (item.generation < generation) dropItem(item, new QueueDropped("page abandoned"));
  }
}

/**
 * Newest generation first, oldest item first within it.
 *
 * LIFO *across* pages and FIFO *within* one: the current page's cards still
 * fill top-to-bottom, but a brand-new search never waits behind an old one.
 */
function nextItem(): QueueItem | undefined {
  const now = Date.now();

  // Age out before choosing. An item this old is on a page the shopper has
  // almost certainly left, and running it would spend a store request on it.
  for (const item of [...pending]) {
    if (now - item.enqueuedAt > MAX_AGE_MS) {
      dropItem(item, new QueueDropped("queued too long"));
    }
  }

  if (pending.length === 0) return undefined;

  const newest = Math.max(...pending.map((item) => item.generation));
  return pending
    .filter((item) => item.generation === newest)
    .reduce((oldest, item) => (item.enqueuedAt < oldest.enqueuedAt ? item : oldest));
}

async function drain(): Promise<void> {
  if (draining) return;
  draining = true;

  try {
    for (;;) {
      if (!nextItem()) return;

      // Pace first, then re-pick. A newer page may arrive during the wait, and
      // it should win rather than run behind an item chosen 5 seconds ago.
      const since = Date.now() - lastNetworkFetchAt;
      if (since < SPACING_MS) await sleep(SPACING_MS - since);

      const chosen = nextItem();
      if (!chosen) return;
      // `take`, not `dropItem`: this one is about to run, so its caller must
      // not be rejected.
      take(chosen);
      await chosen.run();
    }
  } finally {
    draining = false;
  }
}

/** Lets a 429 push the whole queue back rather than retrying blindly. */
export function reportRateLimited(retryAfterMs: number): void {
  lastNetworkFetchAt = Date.now() + Math.max(0, retryAfterMs) - SPACING_MS;
}

/** Test seam — inspect scheduling without a browser. */
export function queueDepth(): { total: number; byGeneration: Record<number, number> } {
  const byGeneration: Record<number, number> = {};
  for (const item of pending) {
    byGeneration[item.generation] = (byGeneration[item.generation] ?? 0) + 1;
  }
  return { total: pending.length, byGeneration };
}
