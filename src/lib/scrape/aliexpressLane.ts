import type { StoreFetchResult } from "./types";

import { globalSingleton } from "./globalStore";
import { queryHash, readPrice } from "./priceCache";
import { isStoreScrapingEnabled } from "./storeSelectors";

/**
 * AliExpress runs in its own background lane, never on the render path.
 *
 * **Why this store and not the other three.** AliExpress answers with Alibaba's
 * `_____tmd_____/punish` interstitial — a 2.4 KB script that redirects to a
 * captcha — rather than with search results. Two probes 106 seconds apart
 * settled which kind of block it is: the first was punished, the second (same
 * user-agent, same IP, same code path) returned a full 574 KB page with 12
 * parsed rows. A slower cadence recovers it, so this is rate-based, and the
 * answer is to ask *much* less often rather than to look like someone else.
 * Varying the user-agent or the source IP would be evasion; CLAUDE.md forbids
 * it and it is not what the evidence calls for.
 *
 * The consequence for the design: an AliExpress price cannot be fetched while a
 * shopper waits. One request every two minutes is nowhere near a page load. So
 * the lane fetches on its own clock, writes through to the shared price cache,
 * and the value reaches the shopper on their *next* view. Fill-later is the
 * whole point — there is no version of this that feels synchronous.
 *
 * **This module is the only path to AliExpress.** `routeStorePrice` hands the
 * store to `laneOwnsStore()` before any gate runs, so the render path enqueues
 * and returns the cache. With `ALIEXPRESS_LANE_ENABLED` unset nothing is
 * fetched at all — the store ships dormant, as Phase 6 requires.
 *
 * Isolation from Amazon / Jarir / noon is structural, not a promise:
 *  - no global host semaphore slot (`schedule()` skips it for a lane fetch);
 *  - not counted against the load-shed ceiling (`inFlightCount(ignore)`);
 *  - no share of the 20s per-lookup budget — a lane fetch passes no deadline,
 *    so it gets its own;
 *  - the circuit breaker and latency metrics are already keyed per store, and
 *    the lane's cooldown is separate again from both.
 */

const LANE_STORE = "aliexpress" as const;

/** Hard ceiling on the block cooldown, however many times it doubles. */
const COOLDOWN_CEILING_MS = 24 * 60 * 60 * 1000;

/** Blocks in a row after which the lane latches off until an operator returns. */
const BLOCKS_BEFORE_DISABLE = 3;

/** Unrequested entries older than this are dropped rather than fetched. */
const ENTRY_MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface LaneEntry {
  /** The product name as asked — this is what gets searched. */
  query: string;
  referencePrice?: number;
  /** How many times a shopper's page asked for this. Drives priority. */
  demand: number;
  /** Last time a shopper asked. Stale-drop is measured from here, not arrival. */
  requestedAt: number;
}

interface LaneState {
  queue: Map<string, LaneEntry>;
  timer: ReturnType<typeof setTimeout> | null;
  /** Epoch ms until which the whole lane is paused after a block. */
  cooldownUntil: number;
  consecutiveBlocks: number;
  /** Latched off after `BLOCKS_BEFORE_DISABLE`; only an operator clears it. */
  latchedOff: boolean;
  /** Lane-only counters — deliberately not the shared `metrics.ts`. */
  requests: number;
  fills: number;
  blocks: number;
}

// ponytail: the queue is in-process — it survives HMR and route/RSC registry
// splits, not a restart. Same ceiling as `refreshJob`, and for the same reason:
// on serverless the lane's timer does not survive either, so persisting the
// queue alone would buy nothing. If the lane ever moves to a platform cron,
// back this Map with the Redis adapter that already holds the price cache.
const state = globalSingleton<LaneState>("aliexpressLane", () => ({
  queue: new Map(),
  timer: null,
  cooldownUntil: 0,
  consecutiveBlocks: 0,
  latchedOff: false,
  requests: 0,
  fills: 0,
  blocks: 0,
}));

function envNumber(name: string, fallback: number): number {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** `ALIEXPRESS_LANE_ENABLED=1` — off in every other case, including unset. */
export function laneEnabled(): boolean {
  const raw = (process.env.ALIEXPRESS_LANE_ENABLED ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

/**
 * True for the one store the lane owns.
 *
 * Not conditional on the lane being *enabled*: with the lane off, AliExpress
 * must not be fetched by anyone, which is the dormant default. The render path
 * checks this, never `laneEnabled()`.
 */
export function laneOwnsStore(storeId: string): boolean {
  return storeId === LANE_STORE;
}

export function laneIntervalMs(): number {
  return envNumber("ALIEXPRESS_LANE_INTERVAL_MS", 120_000);
}

function maxQueue(): number {
  return Math.floor(envNumber("ALIEXPRESS_LANE_MAX_QUEUE", 50));
}

function blockCooldownMs(): number {
  return envNumber("ALIEXPRESS_BLOCK_COOLDOWN_MS", 3_600_000);
}

/** ±40% full jitter, so the lane's pattern is not a metronome. */
function nextDelayMs(): number {
  const base = laneIntervalMs();
  return Math.round(base * (0.6 + Math.random() * 0.8));
}

/** Why the lane cannot answer right now, or null when it is working. */
export function laneStatusReason(): "lane-queued" | "lane-unavailable" {
  if (!laneEnabled() || state.latchedOff || !isStoreScrapingEnabled(LANE_STORE)) {
    return "lane-unavailable";
  }
  return "lane-queued";
}

/**
 * Registers demand for a product name. Called from the render path.
 *
 * Deduplicated by the same `queryHash` the cache keys on, so "iPhone 16 Pro"
 * and "pro 16 iphone" are one entry rather than two requests. Repeat asks raise
 * `demand` instead of adding a row — that is the whole priority signal.
 */
export function enqueue(query: string, referencePrice?: number): void {
  const trimmed = query.trim();
  if (!trimmed) return;

  const key = queryHash(trimmed);
  const now = Date.now();
  const existing = state.queue.get(key);

  if (existing) {
    existing.demand += 1;
    existing.requestedAt = now;
    existing.referencePrice ??= referencePrice;
    return;
  }

  // Drop anything nobody has asked for in a day before deciding we are full —
  // otherwise a burst of one-off searches locks the queue against live demand.
  for (const [staleKey, entry] of state.queue) {
    if (now - entry.requestedAt > ENTRY_MAX_AGE_MS) state.queue.delete(staleKey);
  }

  if (state.queue.size >= maxQueue()) {
    // Full: evict the least-wanted entry, and only if the newcomer is not it.
    const weakest = [...state.queue.entries()].sort(byPriority).pop();
    if (!weakest) return;
    state.queue.delete(weakest[0]);
  }

  state.queue.set(key, { query: trimmed, referencePrice, demand: 1, requestedAt: now });
}

/** Most-wanted first; ties broken by who asked longest ago. */
function byPriority(a: [string, LaneEntry], b: [string, LaneEntry]): number {
  return b[1].demand - a[1].demand || a[1].requestedAt - b[1].requestedAt;
}

/**
 * One lane tick: fetch at most one product.
 *
 * Returns what happened, so the acceptance checks and the scheduler can both
 * read it without parsing logs.
 */
export async function runLaneOnce(): Promise<
  "fetched" | "blocked" | "empty" | "cooldown" | "disabled" | "no-match"
> {
  if (!laneEnabled() || state.latchedOff) return "disabled";
  if (!isStoreScrapingEnabled(LANE_STORE)) return "disabled";
  if (Date.now() < state.cooldownUntil) return "cooldown";

  // Demand order, and skip anything the cache can already answer: the lane
  // fills gaps, it does not refresh what is known.
  const candidates = [...state.queue.entries()].sort(byPriority);

  for (const [key, entry] of candidates) {
    const cached = await readPrice(LANE_STORE, entry.query);
    if (cached && !cached.stale) {
      state.queue.delete(key);
      continue;
    }

    state.requests += 1;
    state.queue.delete(key);

    // Dynamic so `priceFetcher` can import this module's queue without a cycle.
    const { fetchStorePrice } = await import("./priceFetcher");
    const result: StoreFetchResult = await fetchStorePrice(LANE_STORE, entry.query, {
      referencePrice: entry.referencePrice,
      laneFetch: true,
    });

    if (result.reason === "blocked") {
      recordBlock();
      // Put it back — it was never answered, and it was the most-wanted.
      enqueue(entry.query, entry.referencePrice);
      return "blocked";
    }

    if (result.reason === "backoff") {
      // Something else already decided to stand this store down. That is not
      // evidence about the lane in either direction, so the ladder does not move.
      enqueue(entry.query, entry.referencePrice);
      return "cooldown";
    }

    /**
     * Only a real round trip resets the ladder.
     *
     * `source === "live"` is the narrow test on purpose: a result served from
     * cache, or refused by robots, says nothing about whether the block has
     * lifted, and treating it as a success would clear a cooldown the store
     * never agreed to.
     */
    if (result.source === "live") {
      state.consecutiveBlocks = 0;
      state.cooldownUntil = 0;
    }

    if (result.offer) {
      state.fills += 1;
      return "fetched";
    }
    return "no-match";
  }

  return "empty";
}

function recordBlock(): void {
  state.blocks += 1;
  state.consecutiveBlocks += 1;

  const wait = Math.min(
    blockCooldownMs() * 2 ** (state.consecutiveBlocks - 1),
    COOLDOWN_CEILING_MS,
  );
  state.cooldownUntil = Date.now() + wait;

  if (state.consecutiveBlocks >= BLOCKS_BEFORE_DISABLE) {
    state.latchedOff = true;
    console.warn(
      `[aliexpress-lane] disabled after ${state.consecutiveBlocks} consecutive blocks — ` +
        `the store has answered clearly. Re-enable by restarting with ALIEXPRESS_LANE_ENABLED=1 ` +
        `once there is reason to think the block has lifted.`,
    );
    return;
  }

  console.warn(
    `[aliexpress-lane] blocked — pausing ${Math.round(wait / 60000)} min ` +
      `(block ${state.consecutiveBlocks}/${BLOCKS_BEFORE_DISABLE})`,
  );
}

/**
 * Starts the lane. Idempotent, and a no-op unless explicitly enabled.
 *
 * A self-rescheduling `setTimeout` rather than `setInterval`, because the delay
 * is re-jittered every tick and a tick that runs long must not stack.
 */
export function startAliexpressLane(): void {
  if (state.timer) return;
  if (!laneEnabled()) return;
  if (!isStoreScrapingEnabled(LANE_STORE)) {
    console.info("[aliexpress-lane] SCRAPE_ALIEXPRESS is not set — lane not started");
    return;
  }

  const tick = () => {
    void runLaneOnce()
      .catch((error) => console.error("[aliexpress-lane] tick threw", error))
      .finally(() => {
        if (state.timer) {
          state.timer = setTimeout(tick, nextDelayMs());
          state.timer.unref?.();
        }
      });
  };

  state.timer = setTimeout(tick, nextDelayMs());
  state.timer.unref?.();
  console.info(
    `[aliexpress-lane] started — ~1 request / ${Math.round(laneIntervalMs() / 1000)}s (±40%)`,
  );
}

export function stopAliexpressLane(): void {
  if (state.timer) clearTimeout(state.timer);
  state.timer = null;
}

/** Lane-only observability, and the seam every acceptance check reads. */
export function laneStats(): {
  queued: number;
  requests: number;
  fills: number;
  blocks: number;
  consecutiveBlocks: number;
  cooldownRemainingMs: number;
  latchedOff: boolean;
  running: boolean;
} {
  return {
    queued: state.queue.size,
    requests: state.requests,
    fills: state.fills,
    blocks: state.blocks,
    consecutiveBlocks: state.consecutiveBlocks,
    cooldownRemainingMs: Math.max(0, state.cooldownUntil - Date.now()),
    latchedOff: state.latchedOff,
    running: state.timer !== null,
  };
}

/** Test seam — a fresh lane without a process restart. */
export function resetAliexpressLane(): void {
  stopAliexpressLane();
  state.queue.clear();
  state.cooldownUntil = 0;
  state.consecutiveBlocks = 0;
  state.latchedOff = false;
  state.requests = 0;
  state.fills = 0;
  state.blocks = 0;
}
