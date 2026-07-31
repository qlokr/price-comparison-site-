import "server-only";

import { Redis } from "@upstash/redis";

import { cached } from "./cache";
import { PRODUCTS_BY_ID } from "./products";
import { globalSingleton } from "./scrape/globalStore";
import { runSearch } from "./search";
import type { Product } from "./types";

/**
 * What people actually search for, counted — and nothing else.
 *
 * ## The only field written is a catalogue product id
 *
 * Not the raw query, not an IP, not a session or user id, not a per-event
 * timestamp. A search is recorded as `+1` against the id of the product it
 * resolved to, inside a bucket named for the calendar day. That is the whole
 * record, and it is aggregate by construction rather than by a promise to
 * delete something later: there is no row that could describe a person, so
 * there is nothing to leak, join or subpoena.
 *
 * Storing the id rather than the text falls out of two requirements at once.
 * A chip must never lead to an empty results page, so only searches that
 * resolved are worth counting; and «ايفون ١٦» and `iPhone 16` are one entry,
 * which is exactly what keying by product means. The chip's label then comes
 * from the catalogue, so it is spelled the way the catalogue spells it without
 * a second normalisation step.
 *
 * ## Where it lives
 *
 * The price cache's `CacheAdapter` is typed to `CachedPrice`, so this uses the
 * same Upstash instance and the same `CACHE_BACKEND` switch rather than that
 * interface. No new database, no new dependency — `@upstash/redis` is already
 * here for prices.
 *
 * Per-day ZSETs are what make the window genuinely rolling: each expires on its
 * own, so a day older than the window leaves without a sweep job. Reads union
 * the last `TRENDING_WINDOW_DAYS` buckets and are cached in-process, so the
 * home page does not pay for them per request.
 *
 * Every write is fire-and-forget. A search must never fail, or render slower,
 * because a counter did not increment.
 */

/**
 * Real data takes over only past this many recorded searches.
 *
 * Below it the fixed list ships instead. One person searching twice on launch
 * day would otherwise become «الأكثر بحثاً» for the whole week, which is worse
 * than an editorial list — it is an editorial list pretending to be evidence.
 * Deliberately a plain constant: it is a judgement call to re-tune by hand, not
 * an operational knob.
 */
export const MIN_SEARCHES_FOR_REAL_TRENDING = 20;

/** Most recent distinct products, and the cap on what is kept at all. */
export const RECENT_CAP = 12;

/**
 * The ranking window, **3 days by default**.
 *
 * Measured rather than chosen: on the traffic in hand a today-only window held
 * **0 searches** while the same data over 3 days held **100 across 19
 * products**. A 1-day window is not a fresher ranking, it is an empty one for
 * most of every morning — the strip would fall back to the curated list daily
 * and real counts would only ever appear late in a busy day. 3 days clears the
 * cold-start threshold with room and still forgets a spike within the week.
 */
function windowDays(): number {
  const parsed = Number(process.env.TRENDING_WINDOW_DAYS ?? 3);
  return Number.isFinite(parsed) && parsed >= 1 && parsed <= 90 ? Math.floor(parsed) : 3;
}

const dayKey = (offset = 0) =>
  new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);

const COUNT_PREFIX = "trend:d:";
const RECENT_KEY = "trend:recent";

/** Memory fallback: same shape, per-process, used when `CACHE_BACKEND` is not redis. */
interface MemoryLog {
  counts: Map<string, Map<string, number>>;
  recent: string[];
}
const memory = (): MemoryLog =>
  globalSingleton("searchLog", () => ({ counts: new Map(), recent: [] }));

/** Null in memory mode. Built once, shared across Next's module registries. */
function client(): Redis | null {
  return globalSingleton("searchLogRedis", () => {
    if (process.env.CACHE_BACKEND !== "redis") return null;
    const url = process.env.UPSTASH_REDIS_REST_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN;
    return url && token ? new Redis({ url, token }) : null;
  });
}

/**
 * Counts one resolved search. Never throws, never awaited by a render.
 *
 * `productId` is the top result the search resolved to — the destination a chip
 * built from this entry will link to, which is what makes "only chips that lead
 * somewhere" true by construction rather than by a filter at read time.
 */
export function logSearch(productId: string): void {
  void (async () => {
    try {
      const day = dayKey();
      const redis = client();
      if (redis) {
        const key = `${COUNT_PREFIX}${day}`;
        await redis.zincrby(key, 1, productId);
        // Two days of slack so the oldest bucket in the window is never a
        // race with its own expiry.
        await redis.expire(key, (windowDays() + 2) * 86_400);
        await redis.lpush(RECENT_KEY, productId);
        await redis.ltrim(RECENT_KEY, 0, RECENT_CAP * 4);
        return;
      }
      const store = memory();
      const bucket = store.counts.get(day) ?? new Map<string, number>();
      bucket.set(productId, (bucket.get(productId) ?? 0) + 1);
      store.counts.set(day, bucket);
      store.recent.unshift(productId);
      store.recent.length = Math.min(store.recent.length, RECENT_CAP * 4);
      // Memory mode has no key expiry, so drop buckets outside the window here.
      for (const key of store.counts.keys()) {
        if (key < dayKey(windowDays())) store.counts.delete(key);
      }
    } catch (error) {
      console.warn("[trending] log failed", error);
    }
  })();
}

export interface TrendingLists {
  /** Product ids by descending count over the window. */
  top: string[];
  /** Distinct product ids, most recently searched first. */
  recent: string[];
  /** Total searches recorded in the window — the cold-start test. */
  total: number;
}

/**
 * Both lists, from one read, cached in-process.
 *
 * `cached()` is the existing search cache (`SEARCH_CACHE_TTL_SECONDS`, 300s by
 * default), so a busy home page issues at most one Redis read per five minutes
 * per instance rather than one per visitor.
 */
export async function trendingLists(limit = RECENT_CAP): Promise<TrendingLists> {
  return cached(`trending-lists:${limit}`, async () => {
    try {
      const days = Array.from({ length: windowDays() }, (_, i) => dayKey(i));
      const totals = new Map<string, number>();
      let recent: string[] = [];

      const redis = client();
      if (redis) {
        const [rows, recentRaw] = await Promise.all([
          Promise.all(
            days.map((day) =>
              redis.zrange<(string | number)[]>(`${COUNT_PREFIX}${day}`, 0, -1, {
                withScores: true,
              }),
            ),
          ),
          redis.lrange<string>(RECENT_KEY, 0, -1),
        ]);
        for (const row of rows) {
          // withScores flattens to [member, score, member, score, …].
          for (let i = 0; i + 1 < row.length; i += 2) {
            const id = String(row[i]);
            totals.set(id, (totals.get(id) ?? 0) + Number(row[i + 1]));
          }
        }
        recent = recentRaw ?? [];
      } else {
        const store = memory();
        for (const day of days) {
          for (const [id, n] of store.counts.get(day) ?? []) {
            totals.set(id, (totals.get(id) ?? 0) + n);
          }
        }
        recent = store.recent;
      }

      const top = [...totals.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, limit)
        .map(([id]) => id);

      return {
        top,
        recent: [...new Set(recent)].slice(0, limit),
        total: [...totals.values()].reduce((sum, n) => sum + n, 0),
      };
    } catch (error) {
      // A trending strip is decoration. Losing it must never lose the page.
      console.warn("[trending] read failed", error);
      return { top: [], recent: [], total: 0 };
    }
  });
}

/**
 * The fixed list, and the only place it still exists.
 *
 * Shown until `MIN_SEARCHES_FOR_REAL_TRENDING` real searches have been
 * recorded. These are queries, not product names, because they are editorial —
 * broad terms a first visitor might plausibly want — where the real list is
 * specific products people actually looked up.
 */
const COLD_START_TERMS = [
  "ايفون 16",
  "جالكسي اس 25",
  "ماك بوك اير",
  "بلايستيشن 5",
  "لابتوب العاب",
  "ايربودز",
  "شاشة 27 بوصة",
  "كرت شاشة",
];

export interface TrendingChip {
  /** Label and search term — a catalogue name, or a cold-start query. */
  term: string;
  /** True while the fixed list is standing in for real data. */
  fallback: boolean;
}

/**
 * Chips for «الأكثر بحثاً», real or fallback.
 *
 * Ids are resolved through the catalogue here rather than at write time, so a
 * product that has since been renamed or removed simply drops out instead of
 * leaving a chip pointing at a query that no longer matches anything.
 */
export async function trendingChips(limit = 8): Promise<TrendingChip[]> {
  const { top, total } = await trendingLists(limit * 2);
  if (total < MIN_SEARCHES_FOR_REAL_TRENDING) {
    return COLD_START_TERMS.slice(0, limit).map((term) => ({ term, fallback: true }));
  }
  const chips = top
    .map((id) => PRODUCTS_BY_ID.get(id)?.name)
    .filter((name): name is string => Boolean(name))
    .slice(0, limit)
    .map((term) => ({ term, fallback: false }));

  // Everything counted has since left the catalogue: the fixed list is still
  // better than an empty strip.
  return chips.length > 0
    ? chips
    : COLD_START_TERMS.slice(0, limit).map((term) => ({ term, fallback: true }));
}

/**
 * How many products each curated query contributes to the tail below.
 *
 * Three, not one: the tail exists to keep the strip full when the trending
 * products happen not to be priced, and a single product per term is the same
 * bet on eight cells instead of one.
 */
const CURATED_PER_TERM = 3;

/**
 * The ordered pool the home strip draws from, **before prices are consulted**.
 *
 * Real counts lead. The curated queries follow as a tail rather than as an
 * either/or, because the two lists fail in different ways: real trending can be
 * perfectly ranked and still leave a half-empty strip when none of those
 * products has a cached price, and the curated list is never evidence. Ranked
 * first, topped up second, filtered on price by the caller.
 *
 * The tail is `COLD_START_TERMS` resolved through the same `runSearch` the
 * results page uses, which is what lets the warm-up cron warm **exactly** what
 * the strip will try to render — see `runWarmCycle`. A pool built any other way
 * would be warming one set of products and rendering another.
 *
 * Deliberately not the whole catalogue. Reading every product's prices to find
 * the priced ones is 3,405 cache keys and over a second per read; the pool is
 * bounded at `limit`, so the strip costs one small `MGET`.
 */
export async function trendingCandidates(limit = 24): Promise<Product[]> {
  const { top, total } = await trendingLists(limit);
  const out: Product[] = [];
  const seen = new Set<string>();

  const push = (product: Product | undefined) => {
    if (!product || seen.has(product.id) || out.length >= limit) return;
    seen.add(product.id);
    out.push(product);
  };

  // Below the threshold the counts are noise, so they are not consulted at all
  // rather than being blended with the curated list at low weight.
  if (total >= MIN_SEARCHES_FOR_REAL_TRENDING) {
    for (const id of top) push(PRODUCTS_BY_ID.get(id));
  }

  for (const term of COLD_START_TERMS) {
    if (out.length >= limit) break;
    for (const product of runSearch(term, {}).matches.slice(0, CURATED_PER_TERM)) push(product);
  }

  return out;
}

/** Recently searched products, newest first. Empty when there is no history. */
export async function recentChips(limit = 6): Promise<string[]> {
  const { recent } = await trendingLists(limit * 2);
  return recent
    .map((id) => PRODUCTS_BY_ID.get(id)?.name)
    .filter((name): name is string => Boolean(name))
    .slice(0, limit);
}
