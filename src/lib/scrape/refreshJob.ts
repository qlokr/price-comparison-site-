import "server-only";

import { cachedQueries, lastUpdatedAt, priceTtlMs } from "./priceCache";
import { fetchPricesFromStores } from "./priceFetcher";
import { enabledScrapeStores } from "./storeSelectors";
import { runSearch } from "../search";
import { trendingCandidates } from "../searchLog";
import { STORE_SKUS } from "../data/store-skus";
import type { Product } from "../types";

/**
 * Background refresh, so a returning visitor gets a warm cache instead of
 * waiting on a live scrape.
 *
 * It only refreshes queries **already in the cache** — products someone has
 * actually looked at. Walking all 588 catalogue products would mean 2,352 store
 * requests per cycle, which is precisely the "don't overload servers" line the
 * spec draws.
 *
 * Started from `instrumentation.ts`, which Next runs once per server process.
 * On serverless, `setInterval` does not survive between invocations — use a
 * platform cron (Vercel Cron / GitHub Actions) hitting an authenticated route
 * instead, and leave `PRICE_REFRESH_ENABLED` off.
 */

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;

function intervalMs(): number {
  const hours = Number(process.env.PRICE_REFRESH_INTERVAL_HOURS ?? 6);
  const safe = Number.isFinite(hours) && hours > 0 ? hours : 6;
  return safe * 60 * 60 * 1000;
}

/** Cap per cycle so a large cache cannot produce an unbounded burst. */
function maxPerCycle(): number {
  const parsed = Number(process.env.PRICE_REFRESH_MAX_QUERIES ?? 25);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 25;
}

export interface RefreshSummary {
  refreshed: number;
  skipped: number;
  failed: number;
  tookMs: number;
}

/**
 * One refresh pass. Queries run **serially**: the per-store rate limiter would
 * serialise them anyway, and doing it here keeps the queue depth honest.
 */
export async function runRefreshCycle(): Promise<RefreshSummary> {
  const startedAt = Date.now();
  const summary: RefreshSummary = { refreshed: 0, skipped: 0, failed: 0, tookMs: 0 };

  if (enabledScrapeStores().length === 0) {
    summary.tookMs = Date.now() - startedAt;
    return summary;
  }

  const queries = cachedQueries().slice(0, maxPerCycle());

  for (const query of queries) {
    try {
      const report = await fetchPricesFromStores(query, { force: true });
      if (report.successCount > 0) summary.refreshed += 1;
      else summary.failed += 1;
    } catch (error) {
      summary.failed += 1;
      console.warn(`[refresh] "${query}" failed:`, error);
    }
  }

  summary.skipped = Math.max(0, cachedQueries().length - queries.length);
  summary.tookMs = Date.now() - startedAt;

  console.info(
    `[refresh] cycle done — ${summary.refreshed} refreshed, ${summary.failed} failed, ` +
      `${summary.skipped} skipped, ${Math.round(summary.tookMs / 1000)}s`,
  );
  return summary;
}

/**
 * Queries to keep warm whether or not anyone has searched them yet.
 *
 * `WARM_QUERIES=iPhone 16,MacBook Air,Galaxy S25,PlayStation 5`
 */
export function warmQueryList(): string[] {
  return (process.env.WARM_QUERIES ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function warmProductsPerQuery(): number {
  const parsed = Number(process.env.WARM_PRODUCTS_PER_QUERY ?? 5);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 5;
}

/**
 * Ceiling on products per cycle, because the pacing is real.
 *
 * Every product is four store fetches through the rate limiter, and amazon
 * alone paces at 9s. Twelve products is roughly 2 minutes of wall clock — under
 * a Vercel Pro function's 300s ceiling with room to spare, and well over a
 * Hobby plan's 60s, which is why this is a knob and not a constant.
 */
function warmMaxProducts(): number {
  const parsed = Number(process.env.WARM_MAX_PRODUCTS ?? 12);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 12;
}

export interface WarmSummary {
  queries: number;
  products: number;
  /** Stores that ended the cycle holding a price. */
  priced: number;
  /** Stores that returned nothing — no match, blocked, disabled. */
  missed: number;
  tookMs: number;
}

/**
 * Pre-fetches prices for the queries people actually type.
 *
 * **Warms by product name, not by the query string.** The two are different
 * cache keys and only one of them is ever read: a search for "iPhone 16"
 * renders `Apple iPhone 16 128GB`, and `cachedOffersForMany` looks up that
 * product's *name*. Warming the raw query would fill `price:amazon:16 iphone`,
 * which nothing reads, and the page would still render empty. So each query is
 * resolved through the same `runSearch` the page uses, and the resulting
 * products are what get warmed.
 *
 * Goes through `fetchPricesFromStores` like every other caller, so the rate
 * limiter, circuit breaker, robots gate and single-flight all apply. There is
 * no fast path here and there must not be one — a warm-up that bypassed the
 * guard would be the single most likely thing to get the site blocked.
 *
 * Not forced: a store whose entry is still fresh costs nothing and counts as
 * already warm. The point is that a price *exists*, not that it is new.
 */
export async function runWarmCycle(): Promise<WarmSummary> {
  const startedAt = Date.now();
  const summary: WarmSummary = { queries: 0, products: 0, priced: 0, missed: 0, tookMs: 0 };

  if (enabledScrapeStores().length === 0) {
    summary.tookMs = Date.now() - startedAt;
    console.info("[warm] nothing to do — no stores enabled");
    return summary;
  }

  const budget = warmMaxProducts();
  const products: Product[] = [];
  const seen = new Set<string>();
  const add = (product: Product) => {
    if (seen.has(product.id) || products.length >= budget) return;
    seen.add(product.id);
    products.push(product);
  };

  /**
   * The home strip goes first, and that ordering is the whole point of this
   * change. Those products are what the front page will *try* to render, and a
   * card is now only shown when a store has a price for it — so anything the
   * warm-up does not reach is a card the shopper never sees. Warming
   * `WARM_QUERIES` while the strip drew from somewhere else meant the two lists
   * could not converge no matter how many cycles ran.
   *
   * `trendingCandidates` is the same function `trending()` reads, so this is
   * warming the identical pool rather than an approximation of it.
   */
  for (const product of await trendingCandidates(budget)) add(product);

  const queries = warmQueryList();
  for (const query of queries) {
    if (products.length >= budget) break;
    const { matches } = runSearch(query, {});
    if (matches.length === 0) {
      console.info(`[warm] "${query}" matched no products — check the catalogue`);
      continue;
    }
    summary.queries += 1;
    for (const product of matches.slice(0, warmProductsPerQuery())) add(product);
  }

  for (const product of products) {
    const report = await fetchPricesFromStores(product.name, {
      skus: STORE_SKUS[product.id] ?? {},
    });
    summary.priced += report.successCount;
    summary.missed += report.results.length - report.successCount;
    summary.products += 1;
  }

  summary.tookMs = Date.now() - startedAt;
  console.info(`[warm] ${JSON.stringify(summary)}`);
  return summary;
}

/** Starts the periodic refresh. Idempotent. */
export function startRefreshJob(): void {
  if (timer || running) return;
  if (process.env.PRICE_REFRESH_ENABLED !== "1") return;
  if (enabledScrapeStores().length === 0) {
    console.info("[refresh] no stores opted in — refresh job not started");
    return;
  }

  running = true;
  const every = intervalMs();

  timer = setInterval(() => {
    void runRefreshCycle().catch((error) => console.error("[refresh] cycle threw", error));
  }, every);

  // Do not hold the process open in dev / CI just for the refresh timer.
  timer.unref?.();

  console.info(`[refresh] started — every ${Math.round(every / 3600000)}h`);
}

export function stopRefreshJob(): void {
  if (timer) clearInterval(timer);
  timer = null;
  running = false;
}

/** Feeds the "آخر تحديث" label; null when nothing has been fetched yet. */
export function lastRefreshAt(): number | null {
  return lastUpdatedAt();
}

/** How stale prices are allowed to get, for the user-facing notice. */
export function freshnessWindowHours(): number {
  return Math.round(priceTtlMs() / 3600000);
}
