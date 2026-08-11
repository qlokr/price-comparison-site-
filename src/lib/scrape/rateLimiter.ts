import "server-only";

import { adapter } from "./cacheAdapter";
import { globalSingleton } from "./globalStore";
import { STORE_SCRAPE_CONFIG } from "./storeSelectors";
import type { StoreId } from "../types";

/**
 * Per-store request pacing and failure back-off.
 *
 * Two jobs, both about not hammering a store we are a guest of:
 *
 *  1. **Spacing** — one request per store per interval, set per store
 *     (`StoreScrapeConfig.minIntervalMs`) because a lightweight JSON API and a
 *     block-prone storefront do not deserve the same pace. Concurrent callers
 *     queue rather than race.
 *  2. **Back-off** — a store that errors twice is left alone for a period
 *     matched to *why* it failed. Retrying through a refusal is how a soft
 *     block becomes a hard one; conversely, parking a store for an hour over a
 *     two-second network blip loses a working source for no reason.
 *
 * In-process, like `lib/cache.ts`: on serverless each instance keeps its own
 * clock, so the effective rate is per-instance. Move this to Redis before
 * running more than one instance against a live store.
 */

interface StoreState {
  /** Resolves when the previously queued request has taken its slot. */
  chain: Promise<void>;
  lastRequestAt: number;
  /** Timestamp until which the store is in back-off after failures. */
  blockedUntil: number;
  consecutiveFailures: number;
  /** True while the single half-open probe is out. */
  probing: boolean;
}

/**
 * Circuit state, in the usual three positions.
 *
 * `closed` — normal. `open` — failing, every caller is served from cache.
 * `half-open` — the cooldown elapsed and exactly one probe is allowed through
 * to find out whether the store is back. The probe closing the circuit is what
 * distinguishes this from a plain timer: without it, the first request after a
 * cooldown is indistinguishable from a thundering herd of them.
 */
export type CircuitState = "closed" | "open" | "half-open";

export function circuitState(storeId: StoreId): CircuitState {
  const state = stateFor(storeId);
  if (state.blockedUntil === 0) return "closed";
  return Date.now() < state.blockedUntil ? "open" : "half-open";
}

/**
 * Claims the one half-open probe slot. `true` means this caller is the probe
 * and should go to the network; `false` means another already is, so serve
 * cache. Released by `recordSuccess`/`recordFailure`.
 */
export function claimProbe(storeId: StoreId): boolean {
  const state = stateFor(storeId);
  if (state.probing) return false;
  state.probing = true;
  return true;
}

// Shared across Next module instances: a second copy would mean a second
// independent rate-limit window, i.e. double the promised request rate.
const states = globalSingleton("scrapeRateLimiter", () => new Map<StoreId, StoreState>());

function stateFor(storeId: StoreId): StoreState {
  let state = states.get(storeId);
  if (!state) {
    state = {
      chain: Promise.resolve(),
      lastRequestAt: 0,
      blockedUntil: 0,
      consecutiveFailures: 0,
      probing: false,
    };
    states.set(storeId, state);
  }
  return state;
}

/**
 * The gap this store gets: its own setting, but never below the global floor.
 * Raising `SCRAPE_MIN_INTERVAL_MS` is therefore always safe — it can only slow
 * things down, never speed a sensitive store up.
 */
function minIntervalMs(storeId: StoreId): number {
  /**
   * Per-store override, e.g. `SCRAPE_INTERVAL_JARIR_MS=1500`.
   *
   * This is the knob that actually changes pacing. `SCRAPE_MIN_INTERVAL_MS`
   * below is a *floor* — `Math.max` means it can only ever slow a store down,
   * so lowering it does nothing while every store is configured above it, which
   * all four are (9s/5s/2.5s/12s). Anyone reaching for "make it faster" needs
   * this one.
   */
  const override = Number(process.env[`SCRAPE_INTERVAL_${storeId.toUpperCase()}_MS`]);
  const configured = Number.isFinite(override) && override >= 0
    ? override
    : (STORE_SCRAPE_CONFIG[storeId].minIntervalMs ?? DEFAULT_INTERVAL_MS);

  const global = Number(process.env.SCRAPE_MIN_INTERVAL_MS);
  const floor = Number.isFinite(global) && global >= 0 ? global : 0;
  return Math.max(configured, floor);
}

/** Fallback for a store with no configured interval. All four set one today. */
const DEFAULT_INTERVAL_MS = Number(process.env.SCRAPE_DEFAULT_INTERVAL_MS ?? 2000) || 2000;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Ceiling on how many stores we talk to at the same instant.
 *
 * **4 at launch traffic, 2 once concurrent users are real.** With four stores
 * and near-zero concurrency, all four can go at once and the page settles in
 * one round instead of two. The reason to drop back to 2 is that per-store
 * pacing alone still lets every host be hit inside the same 50ms window, which
 * is the traffic shape that looks least like a person — harmless when one user
 * is searching, a pattern when fifty are. See CLAUDE.md for the revert trigger.
 */
function maxConcurrentHosts(): number {
  // `SCRAPE_MAX_CONCURRENT_HOSTS` is the old name, still honoured.
  const raw = process.env.FETCH_MAX_HOSTS ?? process.env.SCRAPE_MAX_CONCURRENT_HOSTS ?? 4;
  return Math.max(1, Number(raw) || 4);
}

const hostSlots = globalSingleton("scrapeHostSlots", () => ({
  active: 0,
  waiting: [] as Array<() => void>,
}));

async function acquireHostSlot(): Promise<void> {
  if (hostSlots.active < maxConcurrentHosts()) {
    hostSlots.active += 1;
    return;
  }
  await new Promise<void>((resolve) => hostSlots.waiting.push(resolve));
}

function releaseHostSlot(): void {
  // Hand the slot straight to the next waiter rather than freeing and
  // re-taking it, which would let a newcomer jump the queue.
  const next = hostSlots.waiting.shift();
  if (next) next();
  else hostSlots.active -= 1;
}

/**
 * Host slots currently held, and callers queued for one.
 *
 * A leaked slot is the quietest failure in this file: nothing throws, the site
 * simply loses concurrency until it stops fetching altogether. Exposed so a
 * test can assert it returns to zero after aborts, which is the case where a
 * `finally` is easiest to get wrong.
 */
export function hostSlotsInUse(): number {
  return hostSlots.active + hostSlots.waiting.length;
}

/** True while a store is in post-failure back-off. */
export function isBackingOff(storeId: StoreId): boolean {
  return Date.now() < stateFor(storeId).blockedUntil;
}

export function backoffRemainingMs(storeId: StoreId): number {
  return Math.max(0, stateFor(storeId).blockedUntil - Date.now());
}

/**
 * Consecutive failures on this store — 0 whenever the last attempt succeeded.
 *
 * Exists because circuit state was **unobservable in a running server**. It
 * lives in a `globalSingleton`, so it dies with the process and no script can
 * read it from outside; there is no endpoint, and the one question that
 * mattered during an outage — "is this store actually being asked, or has the
 * breaker latched?" — could not be answered at all. Logged on the existing
 * `[scrape.span]` line rather than behind a new route, since that line is
 * already emitted for exactly the outcomes worth investigating.
 */
export function consecutiveFailures(storeId: StoreId): number {
  return stateFor(storeId).consecutiveFailures;
}

/**
 * Runs `task` in this store's queue, waiting out the minimum interval first.
 *
 * `extraDelayMs` carries robots.txt's `Crawl-delay` — whichever of the two is
 * larger wins, because a store asking for 10s outranks our 5s default.
 */
export async function schedule<T>(
  storeId: StoreId,
  task: () => Promise<T>,
  extraDelayMs = 0,
  /**
   * `takesHostSlot: false` runs outside the global semaphore — used only by the
   * AliExpress lane, whose whole premise is that it cannot delay anyone. Its own
   * concurrency is 1 by construction (one self-rescheduling timer), so skipping
   * the semaphore adds no parallelism, it only stops the lane from occupying a
   * slot a shopper's request is waiting for.
   */
  { takesHostSlot = true }: { takesHostSlot?: boolean } = {},
): Promise<T> {
  const state = stateFor(storeId);
  const interval = Math.max(minIntervalMs(storeId), extraDelayMs);

  // Chain onto the previous caller so slots are handed out in order. The
  // released promise never rejects, or one failure would poison the queue.
  let release!: () => void;
  const previous = state.chain;
  state.chain = new Promise<void>((resolve) => {
    release = resolve;
  });

  await previous;

  try {
    // Pacing is waited out *before* taking a global slot: a store sitting out
    // its 9s interval must not occupy one of the two while it does nothing.
    const waitFor = state.lastRequestAt + interval - Date.now();
    if (waitFor > 0) await sleep(waitFor);

    if (takesHostSlot) await acquireHostSlot();
    try {
      state.lastRequestAt = Date.now();
      return await task();
    } finally {
      if (takesHostSlot) releaseHostSlot();
    }
  } finally {
    release();
  }
}

/** Closes the circuit: a success is a success whether or not it was the probe. */
export function recordSuccess(storeId: StoreId): void {
  const state = stateFor(storeId);
  state.consecutiveFailures = 0;
  state.blockedUntil = 0;
  state.probing = false;
}

/**
 * How long to stand down, by what actually went wrong.
 *
 * A flat one-hour penalty treated a two-second network blip exactly like a
 * bot-check page, so one flaky moment took a working store offline for the rest
 * of the session — which is what kept happening to noon.
 *
 * The ordering is the point: only a deliberate refusal earns a long wait.
 */
const BACKOFF_BY_REASON: Record<string, number> = {
  /** A bot-check or empty shell. The store is refusing; give it real room. */
  blocked: 60 * 60 * 1000,
  /** Our selectors matched nothing. Retrying sooner cannot help. */
  "parse-error": 30 * 60 * 1000,
  /** 429/503 — asked to slow down, so slow down meaningfully. */
  "http-error": 10 * 60 * 1000,
  /** Transient. Almost always the network, not the store. */
  timeout: 90 * 1000,
  "network-error": 90 * 1000,
};

const DEFAULT_BACKOFF_MS = 5 * 60 * 1000;

/**
 * Consecutive failures before the circuit opens.
 *
 * Two, not five. A store here answers roughly once every 5–12 seconds, so five
 * failures means a minute of hammering something that has already refused us
 * four times — and the failures that matter (a bot-check shell, a robots block)
 * are not transient enough to need that much evidence. `SCRAPE_FAILURE_THRESHOLD`
 * raises it for anyone who wants more patience.
 */
const FAILURE_THRESHOLD = Math.max(
  1,
  Number(process.env.SCRAPE_FAILURE_THRESHOLD ?? 2) || 2,
);

/**
 * Records a failure and, from the second one, parks the store for a period
 * matched to the cause.
 *
 * A single failure is usually noise. Two in a row means something real, but
 * *what* is real differs enormously — hence the table above rather than one
 * number. `SCRAPE_BACKOFF_MS`, when set, still overrides everything so an
 * operator can be as conservative as they like.
 */
export function recordFailure(storeId: StoreId, reason?: string): void {
  const state = stateFor(storeId);
  state.consecutiveFailures += 1;
  // A failed probe re-opens the circuit; the escalation below widens the wait.
  state.probing = false;
  if (state.consecutiveFailures < FAILURE_THRESHOLD) return;

  const override = process.env.SCRAPE_BACKOFF_MS;
  const base =
    override !== undefined && Number.isFinite(Number(override))
      ? Number(override)
      : (BACKOFF_BY_REASON[reason ?? ""] ?? DEFAULT_BACKOFF_MS);

  // Repeated failures extend the wait, capped so a store is never parked for
  // longer than an hour on transient causes alone.
  const escalated = Math.min(base * Math.max(1, state.consecutiveFailures - 1), 60 * 60 * 1000);

  state.blockedUntil = Date.now() + escalated;
  console.warn(
    `[scrape] ${storeId} failed ${state.consecutiveFailures}x (${reason ?? "unknown"}) — ` +
      `backing off ${Math.round(escalated / 1000)}s`,
  );
}

/**
 * Frees the half-open probe slot. `recordSuccess`/`recordFailure` already do
 * this; it exists for the paths that return without ever reaching the network
 * (a robots block), which would otherwise hold the slot shut forever.
 */
export function releaseProbe(storeId: StoreId): void {
  stateFor(storeId).probing = false;
}

/**
 * The same pacing and the same back-off, but shared by every instance.
 *
 * Everything above this line is in-process, and on Vercel that means
 * **per-lambda**. Both halves therefore stopped working in production exactly
 * when they were needed most:
 *
 *  - `schedule()`'s 5s noon interval is 5s *per instance*. Ten concurrent
 *    instances is ten times the promised rate against one host, from one IP
 *    range.
 *  - `recordFailure()` opens the circuit *on the instance that saw the
 *    failure*. Every other instance — and every instance the platform spins up
 *    next, which is what a traffic spike does — starts with `blockedUntil = 0`
 *    and walks straight into the store that just refused us. A throttle
 *    therefore **raised** our request rate instead of lowering it, which is the
 *    mechanism that turns a soft block into a ban.
 *
 * One Redis key per store does both jobs, because they are the same job: a
 * token whose TTL is "how long nobody may fetch this store". Normally that TTL
 * is the pacing interval; after a refusal it is the back-off. `lock()` is
 * `SET NX PX` and already exists for single-flight, so this adds no new
 * primitive and no new failure mode — on `CACHE_BACKEND=memory` it returns
 * `true` unconditionally and behaviour is byte for byte what it was.
 *
 * Failure is open, like every other Redis call here: a cache outage must cost
 * accuracy of pacing, never availability of the site.
 */
const gateKey = (storeId: StoreId) => `lock:scrape:gate:${storeId}`;

/**
 * True when this instance may go to the store now.
 *
 * False means another instance holds the window, or the store is in a shared
 * back-off — the caller serves cache, exactly as it does for an open circuit.
 */
export async function claimSharedSlot(storeId: StoreId): Promise<boolean> {
  try {
    return await adapter().lock(gateKey(storeId), minIntervalMs(storeId));
  } catch {
    return true;
  }
}

/**
 * Widens the shared window to the back-off this failure earned, so the *other*
 * instances stand down too.
 *
 * Only the refusals are shared — a bot-check page or an HTTP status — because
 * those are facts about the *store*, true from every instance. A timeout or a
 * connection reset is usually one instance's network, and shutting the whole
 * fleet out of a working store over it is the "flat one-hour penalty" mistake
 * this file already made once.
 *
 * The allowlist is enforced here rather than at the call site, so there is one
 * place to get it right. It is exactly the distinction `BACKOFF_BY_REASON`
 * encodes — that table is about *how long*, this is about *how far*.
 */
const SHAREABLE_REASONS = new Set(["blocked", "http-error", "parse-error"]);

export async function shareBackoff(storeId: StoreId, reason: string): Promise<void> {
  if (!SHAREABLE_REASONS.has(reason)) return;
  const ms = BACKOFF_BY_REASON[reason];
  if (!ms) return;
  try {
    const store = adapter();
    // ponytail: delete-then-set, because `CacheAdapter` has no "extend TTL".
    // The gap can let one instance through to spend one extra request; it then
    // fails the same way and re-extends. Add a Lua SET-with-longer-TTL if that
    // one request ever matters.
    await store.unlock(gateKey(storeId));
    await store.lock(gateKey(storeId), ms);
  } catch {
    // Local back-off still applies; a shared one is best-effort.
  }
}

/** Test seam. */
export function resetRateLimiter(): void {
  states.clear();
  hostSlots.active = 0;
  hostSlots.waiting = [];
}
