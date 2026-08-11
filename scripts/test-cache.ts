/**
 * Unit tests for the shared price cache and its single-flight mutex.
 *
 *   npm run test:cache
 *
 * These four areas are where the subtle bugs live — TTL boundaries, the
 * stale-while-revalidate window, request de-duplication and key normalisation —
 * so they are tested directly rather than through the fetcher. No network, no
 * server: the cache is pure in-process state.
 *
 * The TTL tests use a deliberately tiny TTL (400ms) and real sleeps, which
 * exercises the same code path production uses instead of a mocked clock.
 */
import {
  cacheKey,
  clearPriceCache,
  queryHash,
  readPrice,
  singleFlight,
  writePrice,
  priceTtlMs,
  inFlightCount,
} from "../src/lib/scrape/priceCache.ts";
import {
  circuitState,
  claimProbe,
  claimSharedSlot,
  recordFailure,
  recordSuccess,
  resetRateLimiter,
  shareBackoff,
} from "../src/lib/scrape/rateLimiter.ts";
import { MemoryAdapter, setAdapter } from "../src/lib/scrape/cacheAdapter.ts";
import type { CacheAdapter } from "../src/lib/scrape/cacheAdapter.ts";
import type { ScrapedOffer } from "../src/lib/scrape/types.ts";

let pass = 0;
let fail = 0;

function check(label: string, actual: unknown, expected: unknown) {
  if (actual === expected) pass += 1;
  else {
    fail += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function offer(price: number): ScrapedOffer {
  return {
    storeId: "amazon",
    name: "Apple iPhone 16 Pro 256GB",
    price,
    currency: "SAR",
    sourcePrice: price,
    sourceCurrency: "SAR",
    url: "https://www.amazon.sa/-/en/dp/B0CHX1W1XY",
    inStock: true,
    exactVariant: true,
    scrapedAt: Date.now(),
  };
}

// ---------------------------------------------------------------------------
// Key normalisation — same intent must produce the same key.
// ---------------------------------------------------------------------------

check("case and whitespace fold", queryHash("  IPHONE   16   Pro "), queryHash("iPhone 16 Pro"));
check("word order does not matter", queryHash("Pro iPhone 16"), queryHash("iPhone 16 Pro"));
check("arabic alef variants fold", queryHash("آيفون"), queryHash("ايفون"));
check("arabic-indic digits fold", queryHash("ايفون ١٦"), queryHash("ايفون 16"));
check("ta marbuta folds", queryHash("سماعة"), queryHash("سماعه"));
check(
  "different products differ",
  queryHash("iPhone 16") === queryHash("iPhone 15"),
  false,
);
check("key is namespaced by store", cacheKey("amazon", "x").startsWith("price:amazon:"), true);
check(
  "same query differs across stores",
  cacheKey("amazon", "iPhone 16") === cacheKey("noon", "iPhone 16"),
  false,
);

// A write and a differently-formatted read must meet in the middle.
clearPriceCache();
await writePrice("amazon", "Apple iPhone 16 Pro", offer(4699));
check("write/read agree through the hash", (await readPrice("amazon", "PRO   apple  iphone 16"))?.entry.offer?.price, 4699);
check("miss on a genuinely different query", await readPrice("amazon", "Apple iPhone 15 Pro"), null);

// ---------------------------------------------------------------------------
// TTL boundaries and the stale-while-revalidate window.
//
// TTL 400ms → fresh < 400ms, revalidate 400–800ms (2× TTL), stale-only
// 800–1600ms (4× TTL), dropped past that.
// ---------------------------------------------------------------------------

process.env.PRICE_CACHE_TTL_SECONDS = "0.4";
check("ttl comes from PRICE_CACHE_TTL_SECONDS", priceTtlMs(), 400);

clearPriceCache();
await writePrice("amazon", "iPhone 16 Pro", offer(4699));

let hit = await readPrice("amazon", "iPhone 16 Pro");
check("inside ttl: fresh", hit?.stale, false);
check("inside ttl: no revalidation", hit?.revalidate, false);

await sleep(500);
hit = await readPrice("amazon", "iPhone 16 Pro");
check("past ttl: stale", hit?.stale, true);
check("past ttl: inside swr window", hit?.revalidate, true);
check("past ttl: value still served", hit?.entry.offer?.price, 4699);

await sleep(500); // ~1000ms old — past the 800ms SWR window.
hit = await readPrice("amazon", "iPhone 16 Pro");
check("past swr window: still stale", hit?.stale, true);
check("past swr window: no background refresh", hit?.revalidate, false);
check("past swr window: still readable as fallback", hit?.entry.offer?.price, 4699);

await sleep(800); // ~1800ms old — past the 1600ms hard expiry.
check("past hard expiry: dropped", await readPrice("amazon", "iPhone 16 Pro"), null);

// ---------------------------------------------------------------------------
// Negative caching — a miss must not hold a product down for the full TTL.
// ---------------------------------------------------------------------------

process.env.PRICE_CACHE_TTL_SECONDS = "43200";
clearPriceCache();

const positive = await writePrice("amazon", "iPhone 16 Pro", offer(4699));
check("a price lives for the full ttl", positive.expiresAt - positive.fetchedAt, priceTtlMs());

const negative = await writePrice("amazon", "Nonexistent Product", null);
check("a miss lives 30 minutes", negative.expiresAt - negative.fetchedAt, 30 * 60 * 1000);
check("a miss is still a cache hit", (await readPrice("amazon", "Nonexistent Product"))?.stale, false);
check("a miss caches the null", (await readPrice("amazon", "Nonexistent Product"))?.entry.offer, null);

// ---------------------------------------------------------------------------
// Single-flight — the stampede guard.
// ---------------------------------------------------------------------------

clearPriceCache();

let runs = 0;
const slowTask = async () => {
  runs += 1;
  await sleep(50);
  return runs;
};

const key = cacheKey("amazon", "iPhone 16 Pro");
const callers = await Promise.all(Array.from({ length: 100 }, () => singleFlight(key, slowTask)));

check("100 concurrent callers, one upstream run", runs, 1);
check("every caller got the same result", new Set(callers).size, 1);
check("slot released after settling", inFlightCount(), 0);

await singleFlight(key, slowTask);
check("a later call runs again", runs, 2);

// Different keys must not share a flight.
let otherRuns = 0;
await Promise.all([
  singleFlight(cacheKey("amazon", "A"), async () => void (otherRuns += 1)),
  singleFlight(cacheKey("noon", "A"), async () => void (otherRuns += 1)),
]);
check("different keys run independently", otherRuns, 2);

// A rejection must clear the slot, or one failure poisons the key forever.
let failures = 0;
const failingTask = async (): Promise<number> => {
  failures += 1;
  throw new Error("upstream exploded");
};

const settled = await Promise.allSettled([
  singleFlight("price:amazon:boom", failingTask),
  singleFlight("price:amazon:boom", failingTask),
]);
check("concurrent failures dedupe too", failures, 1);
check("the failure reaches every caller", settled.filter((r) => r.status === "rejected").length, 2);

await singleFlight("price:amazon:boom", failingTask).catch(() => {});
check("a failed slot is released", failures, 2);
check("no flights leaked", inFlightCount(), 0);

// ---------------------------------------------------------------------------
// Circuit breaker state transitions.
//
// closed → (threshold failures) → open → (cooldown) → half-open → probe
// succeeds → closed, or probe fails → open again, wider.
// ---------------------------------------------------------------------------

process.env.SCRAPE_BACKOFF_MS = "200"; // flat 200ms base, so the test is quick
resetRateLimiter();

check("starts closed", circuitState("amazon"), "closed");

recordFailure("amazon", "http-error");
check("one failure stays closed", circuitState("amazon"), "closed");

recordFailure("amazon", "http-error");
check("threshold failures open the circuit", circuitState("amazon"), "open");

await sleep(260);
check("cooldown elapses into half-open", circuitState("amazon"), "half-open");
check("the first caller becomes the probe", claimProbe("amazon"), true);
check("every other caller is turned away", claimProbe("amazon"), false);

recordSuccess("amazon");
check("a successful probe closes the circuit", circuitState("amazon"), "closed");
check("and frees the probe slot", claimProbe("amazon"), true);

// A failed probe must re-open rather than leaving the circuit half-open
// forever — and the slot has to come back, or nothing can ever probe again.
resetRateLimiter();
recordFailure("amazon", "http-error");
recordFailure("amazon", "http-error");
await sleep(260);
check("half-open once more", circuitState("amazon"), "half-open");
claimProbe("amazon");
recordFailure("amazon", "http-error");
check("a failed probe re-opens the circuit", circuitState("amazon"), "open");
await sleep(450); // escalated wait: 200ms × (3 failures − 1)
check("re-opened circuit cools down again", circuitState("amazon"), "half-open");
check("the probe slot survived the failure", claimProbe("amazon"), true);

recordSuccess("amazon");
check("recovery closes it for good", circuitState("amazon"), "closed");

resetRateLimiter();
delete process.env.SCRAPE_BACKOFF_MS;

/**
 * The cross-instance gate — the one that was missing in production.
 *
 * `MemoryAdapter.lock()` returns `true` unconditionally (in-process
 * single-flight already does that job better), so the gate is a deliberate
 * no-op on the memory backend and cannot be tested through it. This fake is the
 * smallest thing with real `SET NX PX` semantics, which is all the gate uses.
 *
 * What it pins is the production failure: pacing and back-off that live in a
 * `globalSingleton` brake exactly one lambda, while a throttled store makes the
 * platform start more of them.
 */
class FakeRedis extends MemoryAdapter {
  private readonly locks = new Map<string, number>();

  async lock(key: string, ttlMs: number): Promise<boolean> {
    const held = this.locks.get(key);
    if (held !== undefined && held > Date.now()) return false;
    this.locks.set(key, Date.now() + ttlMs);
    return true;
  }

  async unlock(key: string): Promise<void> {
    this.locks.delete(key);
  }
}

const fake = new FakeRedis();
setAdapter(fake as CacheAdapter);
process.env.SCRAPE_INTERVAL_NOON_MS = "300";

check("a free store lets the first instance through", await claimSharedSlot("noon"), true);
check("a second instance inside the window is turned away", await claimSharedSlot("noon"), false);
await sleep(340);
check("and let through once the window elapses", await claimSharedSlot("noon"), true);

// A refusal has to reach the instances that did not see it, or the breaker
// brakes one lambda while the platform starts more.
await sleep(340);
await shareBackoff("noon", "blocked");
check("a blocked store shuts every instance out", await claimSharedSlot("noon"), false);
await sleep(340);
check("for far longer than the pacing interval", await claimSharedSlot("noon"), false);

// A timeout is usually one instance's network, so it stays local.
await fake.unlock("lock:scrape:gate:noon");
await shareBackoff("noon", "timeout");
check("a timeout is not shared", await claimSharedSlot("noon"), true);

delete process.env.SCRAPE_INTERVAL_NOON_MS;
setAdapter(new MemoryAdapter());
check("the memory backend never gates", await claimSharedSlot("noon"), true);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
