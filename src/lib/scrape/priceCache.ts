import "server-only";

import { clearCache } from "../cache";
import { adapter } from "./cacheAdapter";
import { globalSingleton } from "./globalStore";
import { normalize } from "../search";
import type { StoreId } from "../types";
import type { ScrapedOffer } from "./types";

/**
 * Long-lived cache for scraped prices, separate from `lib/cache.ts`.
 *
 * `lib/cache.ts` holds whole search *results* for ~5 minutes. This one holds
 * per-store *price* lookups for 6–12 hours, because scraping is expensive and
 * slow where a seeded lookup is free.
 *
 * The important difference: entries are kept **past expiry**. A stale price is
 * far better than no price, so an expired entry stays readable and is served
 * with its age attached when a live fetch fails — which is what makes
 * "if scraping fails → show cached price" work. `sweep()` only drops entries
 * once they are too old to be worth showing at all.
 */

export interface CachedPrice {
  storeId: StoreId;
  /** Normalised query this was fetched for. */
  query: string;
  offer: ScrapedOffer | null;
  fetchedAt: number;
  expiresAt: number;
}

/** Past this age an entry is dropped rather than served as stale. */
const HARD_EXPIRY_MULTIPLIER = 4;

export function priceTtlMs(storeId?: StoreId): number {
  /**
   * AliExpress keeps its price far longer than the other three.
   *
   * Its fetches come one every two minutes from a background lane and each one
   * spends real block risk, so a success should serve as long as it credibly
   * can — and AliExpress prices move slowly enough that 24h is still honest.
   * Applies to prices only: a *miss* still expires on `NEGATIVE_TTL_MS`, or the
   * lane would refuse to retry a product for a day over one bad search.
   */
  if (storeId === "aliexpress") {
    const seconds = Number(process.env.ALIEXPRESS_CACHE_TTL_SECONDS ?? 86400);
    if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
  }

  // `PRICE_CACHE_TTL_HOURS` is the pre-existing name and still honoured.
  const seconds = Number(
    process.env.PRICE_CACHE_TTL_SECONDS ?? Number(process.env.PRICE_CACHE_TTL_HOURS ?? 12) * 3600,
  );
  return (Number.isFinite(seconds) && seconds > 0 ? seconds : 43200) * 1000;
}

/**
 * "Not carried" and "store unreachable" get a much shorter life than a price.
 *
 * A null cached for 12h hides a product for half a day over one bad search,
 * and re-asking every 30 minutes is not hammering anyone.
 */
const NEGATIVE_TTL_MS = 30 * 60 * 1000;

/**
 * Stable hash of a query's *intent*.
 *
 * `normalize()` (the catalogue's own, reused so the two cannot drift) already
 * lowercases, strips Arabic diacritics, folds أ/إ/آ→ا and Arabic-Indic digits,
 * and collapses whitespace. Sorting the tokens on top means word order stops
 * mattering too: "iPhone 16 Pro", " ايفون  ١٦ برو " and "Pro 16 iPhone" that
 * normalise alike now share one entry instead of three.
 */
export function queryHash(query: string): string {
  return normalize(query).split(" ").filter(Boolean).sort().join(" ");
}

/**
 * Optional namespace on every cache key. Empty in every real deployment.
 *
 * This is the fix CLAUDE.md has been asking for. `clearPriceCache()` empties
 * only the in-process tier — deliberately, because `test-redis.ts` relies on
 * exactly that to force a read back over the wire — so on
 * `CACHE_BACKEND=redis` every suite after the first found a warm cache and the
 * assertions that expect a *live* fetch failed. Nineteen of them, permanently,
 * and documented as "not a regression", which is a standing invitation to
 * ignore a real one. A per-run prefix gives each run a virgin keyspace without
 * touching the semantics of `clear()`.
 */
let prefixEpoch = 0;

function keyPrefix(): string {
  const raw = (process.env.PRICE_CACHE_KEY_PREFIX ?? "").trim();
  return raw ? `${raw}.${prefixEpoch}:` : "";
}

export function cacheKey(storeId: StoreId, query: string): string {
  return `${keyPrefix()}price:${storeId}:${queryHash(query)}`;
}

export interface CacheLookup {
  entry: CachedPrice;
  /** True when past `expiresAt` — usable, but should be labelled as stale. */
  stale: boolean;
  /**
   * True when stale *and* still inside the stale-while-revalidate window: the
   * caller should serve `entry` immediately and refresh in the background.
   * Beyond the window a stale entry is still readable, but only as the
   * last-resort fallback when a live fetch fails.
   */
  revalidate: boolean;
  ageMs: number;
}

/** How far past expiry an entry is still worth refreshing behind the user. */
const SWR_MULTIPLIER = 2;

/** Turns a stored entry into a lookup, or null once it is too old to serve. */
function classify(entry: CachedPrice | null): CacheLookup | null {
  if (!entry) return null;

  const now = Date.now();
  const ageMs = now - entry.fetchedAt;
  // Per-store, read off the entry itself: AliExpress runs a longer TTL, and a
  // global read here would hard-expire its prices at a quarter of their life.
  const ttl = priceTtlMs(entry.storeId);
  if (ageMs > ttl * HARD_EXPIRY_MULTIPLIER) return null;

  const stale = now > entry.expiresAt;
  return {
    entry,
    stale,
    revalidate: stale && ageMs <= ttl * SWR_MULTIPLIER,
    ageMs,
  };
}

/**
 * Reads an entry, fresh or stale. Callers decide whether staleness matters.
 *
 * Async because the backing store may be Redis. Every expiry boundary is
 * computed from `fetchedAt`/`expiresAt` in the value rather than from the key's
 * own lifetime, so the semantics are identical whichever backend is in use.
 */
export async function readPrice(storeId: StoreId, query: string): Promise<CacheLookup | null> {
  const key = cacheKey(storeId, query);
  const lookup = classify(await adapter().get(key));
  if (!lookup) {
    // Past the hard expiry (or absent). Drop it so it stops being read back.
    await adapter().delete(key);
    return null;
  }
  return lookup;
}

/**
 * Synchronous L1-only read.
 *
 * Never awaits and never touches the network. No longer used by the render path
 * — on Vercel almost every request is a fresh process with an empty L1, so this
 * returned null on essentially every cell and the "free read" was free only
 * because it found nothing. `readManyPrices` replaced it there. Still the right
 * call anywhere a miss is genuinely fine and latency is not.
 */
export function peekPrice(storeId: StoreId, query: string): CacheLookup | null {
  return classify(adapter().peek(cacheKey(storeId, query)));
}

/**
 * Reads many (store, query) pairs in one round trip.
 *
 * This is what the render path uses: one `MGET` covering every cell on the
 * page, rather than 80 sequential `get`s or 80 L1 misses.
 */
export async function readManyPrices(
  pairs: Array<{ storeId: StoreId; query: string }>,
): Promise<(CacheLookup | null)[]> {
  if (pairs.length === 0) return [];
  const entries = await adapter().getMany(pairs.map(({ storeId, query }) => cacheKey(storeId, query)));
  return entries.map(classify);
}

export async function writePrice(
  storeId: StoreId,
  query: string,
  offer: ScrapedOffer | null,
): Promise<CachedPrice> {
  const now = Date.now();

  // Search results embed prices, and `lib/cache.ts` holds them for 5 minutes.
  // Without this, a price fetched just now would not appear in the listing
  // until that TTL expired — the user clicks refresh, sees the price in the
  // product card, and the row above it still says empty. Search is pure CPU
  // over an in-memory catalogue, so dropping the cache costs almost nothing.
  if (offer) clearCache();

  const logicalTtl = offer ? priceTtlMs(storeId) : NEGATIVE_TTL_MS;
  const entry: CachedPrice = {
    storeId,
    // The query as asked, not the hashed key: `cachedQueries()` feeds this
    // straight back into a store search, and a token-sorted key is not a query.
    query: query.trim(),
    offer,
    fetchedAt: now,
    // A miss is re-asked in 30 minutes; a real price stands for the full TTL.
    expiresAt: now + logicalTtl,
  };

  /**
   * The key outlives the logical TTL by `HARD_EXPIRY_MULTIPLIER`, not by the
   * SWR factor of 2.
   *
   * 2× would cover the stale-then-refresh window and nothing else, silently
   * shrinking the last-resort window that `fallbackToCache` depends on: an
   * entry between 2× and 4× is exactly what gets served when a store is down.
   * The boundaries are all read from the value, so the key only has to live
   * long enough for the oldest of them.
   */
  await adapter().set(cacheKey(storeId, query), entry, logicalTtl * HARD_EXPIRY_MULTIPLIER);
  return entry;
}

/**
 * True when this store has a **fresh** entry for the query — i.e. answering
 * would need no network. Stale entries are excluded on purpose: they are worth
 * showing, but a request that would trigger a refetch is not free.
 */
export async function isPriceCached(storeId: StoreId, query: string): Promise<boolean> {
  const hit = await readPrice(storeId, query);
  return hit !== null && !hit.stale;
}

/**
 * Every distinct query this process has cached — the refresh job's work list.
 *
 * Local view on purpose. The alternative is `SCAN` across the whole keyspace on
 * every refresh cycle, which on a REST-billed Redis costs real money to learn
 * about products *other* instances are already refreshing on their own timers.
 * Each instance keeping its own warm is both cheaper and self-balancing.
 */
export function cachedQueries(): string[] {
  return [...new Set(adapter().localEntries().map((entry) => entry.query))];
}

/** Newest `fetchedAt` seen locally, for the "last updated" label. */
export function lastUpdatedAt(): number | null {
  const times = adapter().localEntries().map((entry) => entry.fetchedAt);
  return times.length > 0 ? Math.max(...times) : null;
}

export function priceCacheStats(): {
  entries: number;
  fresh: number;
  stale: number;
  backend: string;
  commands: number;
  lastUpdatedAt: number | null;
} {
  const now = Date.now();
  const local = adapter().localEntries();
  const fresh = local.filter((entry) => now <= entry.expiresAt).length;
  const store = adapter();
  return {
    entries: local.length,
    fresh,
    stale: local.length - fresh,
    backend: store.name,
    // Round trips since boot. A results page must move this by exactly 1.
    commands: "commandCount" in store ? (store as { commandCount: number }).commandCount : 0,
    lastUpdatedAt: lastUpdatedAt(),
  };
}

export function clearPriceCache(): void {
  adapter().clear();
  flights.clear();

  /**
   * Rotate the namespace, so "cleared" means cleared on **every** backend.
   *
   * `adapter().clear()` is L1-only for Redis on purpose — `test-redis.ts` uses
   * exactly that to force a read back over the wire — so a suite that cleared
   * and then expected a live fetch got a warm Redis hit instead. Moving to a
   * fresh prefix makes the old entries unreachable without deleting anything
   * and without a bulk-scan the adapter does not have.
   *
   * A no-op unless `PRICE_CACHE_KEY_PREFIX` is set, which nothing but the test
   * scripts do — production keys and production behaviour are untouched.
   */
  prefixEpoch += 1;
}

/**
 * In-flight fetches, keyed exactly like the cache they will fill.
 *
 * Without this, a product on 20 open tabs — or one popular search — becomes 20
 * identical upstream requests. The rate limiter serialises them, so nobody is
 * hammered, but every caller after the first waits out a full queue for a
 * result the first one is already fetching.
 */
const flights = globalSingleton("priceInFlight", () => new Map<string, Promise<unknown>>());

/** Gap between polls while waiting on another process's fetch. */
const LOCK_POLL_INTERVAL_MS = 250;

/**
 * Runs `task` once per key, however many callers ask at the same time.
 *
 * Two tiers, because they solve different halves of the problem:
 *
 *  1. **In-process promise map.** Free, instant, and it hands every caller the
 *     same result object. Kept as the first tier rather than replaced — with a
 *     289ms round-trip to Redis, making two callers *in the same process*
 *     negotiate over the network would be slower than the fetch they are
 *     deduplicating.
 *  2. **Redis `SET NX PX`.** Covers what tier 1 cannot see: other instances.
 *     The loser polls the cache key and returns the winner's result; if the
 *     winner dies or takes longer than the lock TTL, the loser falls through
 *     and fetches for itself. A duplicated fetch is a much smaller failure
 *     than a request that never completes.
 *
 * `readBack` is how a loser collects the winner's answer — it reads the cache
 * and shapes it like `task`'s return value. Without it there is no way to hand
 * a typed result to a caller that never ran the task.
 */
export function singleFlight<T>(
  key: string,
  task: () => Promise<T>,
  options: { lockTtlMs?: number; readBack?: () => Promise<T | null> } = {},
): Promise<T> {
  const running = flights.get(key) as Promise<T> | undefined;
  if (running) return running;

  // `finally` rather than `then`: a rejected fetch must clear the slot too, or
  // one failure pins every later caller to the same error forever.
  const started = withDistributedLock(key, task, options).finally(() => flights.delete(key));
  flights.set(key, started);
  return started;
}

async function withDistributedLock<T>(
  key: string,
  task: () => Promise<T>,
  { lockTtlMs = 10_000, readBack }: { lockTtlMs?: number; readBack?: () => Promise<T | null> },
): Promise<T> {
  const store = adapter();

  // The memory backend has nothing to coordinate with; tier 1 already did it.
  if (store.name === "memory" || !readBack) return task();

  const lockKey = `lock:${key}`;
  const won = await store.lock(lockKey, lockTtlMs);

  if (won) {
    try {
      return await task();
    } finally {
      // Always released, so a failed fetch does not park every other instance
      // on this product until the lock's own TTL runs out.
      await store.unlock(lockKey);
    }
  }

  /**
   * Lost the race. Poll for the winner's result rather than fetching too.
   *
   * Capped at the lock TTL: past that the winner is either finished or gone,
   * and continuing to poll would be waiting on nothing.
   */
  const until = Date.now() + lockTtlMs;
  while (Date.now() < until) {
    await new Promise((resolve) => setTimeout(resolve, LOCK_POLL_INTERVAL_MS));
    const found = await readBack();
    if (found) return found;
  }

  return task();
}

/**
 * How many fetches are in flight right now — the load-shedding signal.
 *
 * `ignoreStore` leaves one store out of the count. Used for the AliExpress lane,
 * which runs on its own clock and must not be able to push a shopper's store
 * over the shed ceiling.
 */
export function inFlightCount(ignoreStore?: StoreId): number {
  if (ignoreStore) {
    // `includes`, not `startsWith`: `keyPrefix()` may sit in front of it.
    const marker = `price:${ignoreStore}:`;
    let count = 0;
    for (const key of flights.keys()) if (!key.includes(marker)) count += 1;
    return count;
  }
  return flights.size;
}
