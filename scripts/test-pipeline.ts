/**
 * End-to-end test of the scraping pipeline against a **local** server.
 *
 *   npm run test:pipeline
 *
 * Points a store config at 127.0.0.1 and exercises the real code path — robots
 * gate, rate limiter, fetch, parse, cache, back-off — without contacting any
 * retailer. That separation is the point: the pipeline needs to be provably
 * working before anyone decides whether it may be pointed at a real store.
 *
 * Covers the behaviours that only appear at runtime and so are invisible to
 * both `npm run typecheck` and the unit tests in `test-scrape.ts`.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { fetchStorePrice, fetchPricesFromStores } from "../src/lib/scrape/priceFetcher.ts";
import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import { STORE_IDS } from "../src/lib/stores.ts";
import { clearPriceCache, inFlightCount, readPrice, writePrice } from "../src/lib/scrape/priceCache.ts";
import { clearRobotsCache } from "../src/lib/scrape/robots.ts";
import {
  beginPriceGeneration,
  cancelPriceGenerationsBefore,
  enqueuePriceFetch,
  queueDepth,
} from "../src/lib/priceQueue.ts";
import {
  circuitState,
  consecutiveFailures,
  hostSlotsInUse,
  resetRateLimiter,
} from "../src/lib/scrape/rateLimiter.ts";

// A virgin keyspace per run, so a redis-backed run is not reading the previous
// run's prices. `clearPriceCache()` cannot do this: it empties only the
// in-process tier, by design. Must be set before any key is built.
process.env.PRICE_CACHE_KEY_PREFIX = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/**
 * Wall-clock budgets below are calibrated for an in-process cache.
 *
 * The configured Upstash instance is not co-located — ~290ms per round trip,
 * see CLAUDE.md — so a 300ms TTL with a 600ms stale-while-revalidate window is
 * already spent by the time the write and the read have both crossed the wire.
 * The behaviour under test is identical on both backends; only the clock it is
 * measured against differs, so the clock is what scales.
 */
const REMOTE_CACHE = (process.env.CACHE_BACKEND ?? "memory") === "redis";
const T = (ms: number) => (REMOTE_CACHE ? ms * 8 : ms);

let pass = 0;
let fail = 0;

function check(label: string, actual: unknown, expected: unknown) {
  if (actual === expected) pass += 1;
  else {
    fail += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
  }
}

const PRODUCT_HTML = `
<html><body>
<div data-component-type="s-search-result">
  <h2><a class="a-link-normal" href="/dp/B0CHX1W1XY/ref=x"><span>Apple iPhone 16 Pro 256GB Black Titanium</span></a></h2>
  <div class="a-price"><span class="a-price-whole">4,699</span><span class="a-price-fraction">00</span></div>
  <img class="s-image" src="/img/p.jpg" />
</div>
</body></html>`;

// A big, clearly-not-blocked page that simply contains no product rows.
const EMPTY_RESULTS_HTML = `<html><body><div id="listingContent"></div>${"<p>filler content for a realistic page size</p>".repeat(2000)}</body></html>`;

let robotsBody = "User-agent: *\nAllow: /\n";
let requestCount = 0;
let failNext = false;
/** When set, the 503 carries this `Retry-After`. */
let retryAfterHeader: string | null = null;
// When true the server returns a valid page with no result items — the shape
// Jarir produces, and the one that used to be mistaken for success.
let emptyResults = false;

const server = createServer((req, res) => {
  if (req.url === "/robots.txt") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end(robotsBody);
    return;
  }
  // A permanently throttled endpoint, for asserting that one struggling store
  // does not hold up the others.
  if (req.url?.startsWith("/throttled")) {
    requestCount += 1;
    res.writeHead(503, { "retry-after": "0" });
    res.end("slow down");
    return;
  }
  requestCount += 1;
  if (failNext) {
    res.writeHead(503, retryAfterHeader ? { "retry-after": retryAfterHeader } : {});
    res.end("unavailable");
    return;
  }
  res.writeHead(200, { "content-type": "text/html" });
  res.end(emptyResults ? EMPTY_RESULTS_HTML : PRODUCT_HTML);
});

await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address() as AddressInfo;
const origin = `http://127.0.0.1:${port}`;

// Point the amazon config at the local server. Everything else is untouched.
const config = STORE_SCRAPE_CONFIG.amazon;
config.origin = origin;
config.searchUrl = `${origin}/s?k={query}`;

process.env.SCRAPE_AMAZON = "1";
// Keep the suite fast; the interval logic itself is asserted separately below.
//
// This has to be the config field, not `SCRAPE_MIN_INTERVAL_MS`: the env var is
// a *floor* (`Math.max(configured, floor)`), so it can only ever slow a store
// down. Setting it alone left amazon on its real 9s pacing and every back-to-
// back pair in this file waited it out — 55s for a suite that should take one.
config.minIntervalMs = 150;
process.env.SCRAPE_MIN_INTERVAL_MS = "150";
process.env.SCRAPE_BACKOFF_MS = "2000";

const QUERY = "iPhone 16 Pro";

// --- 1. a live fetch parses and caches -------------------------------------
const first = await fetchStorePrice("amazon", QUERY);
check("live source", first.source, "live");
check("live price", first.offer?.price, 4699);
check("live asin", first.offer?.externalId, "B0CHX1W1XY");
check("image absolute", first.offer?.imageUrl, `${origin}/img/p.jpg`);
check("one request made", requestCount, 1);

// --- 2. the cache prevents a second request --------------------------------
const second = await fetchStorePrice("amazon", QUERY);
check("cache hit", second.source, "cache");
check("no extra request", requestCount, 1);
check("cached price", second.offer?.price, 4699);

// --- 3. force=1 bypasses the cache -----------------------------------------
const forced = await fetchStorePrice("amazon", QUERY, { force: true });
check("forced is live", forced.source, "live");
check("forced made a request", requestCount, 2);

// --- 4. the rate limiter actually spaces requests --------------------------
process.env.SCRAPE_MIN_INTERVAL_MS = "600";
resetRateLimiter();
const startedAt = Date.now();
await Promise.all([
  fetchStorePrice("amazon", "iPhone 16 Pro Max", { force: true }),
  fetchStorePrice("amazon", "iPhone 16 Plus", { force: true }),
]);
const elapsed = Date.now() - startedAt;
check("two requests spaced >=600ms", elapsed >= 600, true);
process.env.SCRAPE_MIN_INTERVAL_MS = "150";

// --- 5. robots.txt disallow blocks the fetch -------------------------------
robotsBody = "User-agent: *\nDisallow: /s\n";
clearRobotsCache();
clearPriceCache();
resetRateLimiter();
const requestsBefore = requestCount;
const blocked = await fetchStorePrice("amazon", QUERY);
check("robots blocks fetch", blocked.reason, "robots-disallowed");
check("robots made no request", requestCount, requestsBefore);
check("robots yields no offer", blocked.offer, null);

// --- 6. a failure falls back to the cached price ---------------------------
robotsBody = "User-agent: *\nAllow: /\n";
clearRobotsCache();
clearPriceCache();
resetRateLimiter();
await fetchStorePrice("amazon", QUERY, { force: true }); // warm the cache
failNext = true;
// `Retry-After: 0` keeps the three attempts instant; the jitter maths is
// asserted on its own below.
retryAfterHeader = "0";
const beforeRetry = requestCount;
const degraded = await fetchStorePrice("amazon", QUERY, { force: true });
check("failure serves cache", degraded.source, "cache");
check("failure keeps price", degraded.offer?.price, 4699);
check("failure reason recorded", degraded.reason, "http-error");
check("a 503 is retried three times", requestCount, beforeRetry + 3);

// --- 7. two failures trigger back-off (no further requests) ----------------
const beforeBackoff = requestCount;
await fetchStorePrice("amazon", QUERY, { force: true }); // 2nd failure -> back-off
const duringBackoff = await fetchStorePrice("amazon", QUERY, { force: true });
check("back-off engaged", duringBackoff.reason, "backoff");
check("back-off stops all further requests", requestCount, beforeBackoff + 3);
failNext = false;
retryAfterHeader = null;

// --- 8. disabled stores never touch the network ----------------------------
resetRateLimiter();
clearPriceCache();
const disabledBefore = requestCount;
process.env.SCRAPE_AMAZON = "0";
const off = await fetchStorePrice("amazon", QUERY);
check("disabled reason", off.reason, "disabled");
check("disabled made no request", requestCount, disabledBefore);
check("disabled cached nothing", await readPrice("amazon", QUERY), null);

// --- 9. a mixed report still resolves for every store ----------------------
process.env.SCRAPE_AMAZON = "1";
resetRateLimiter();
clearPriceCache();
const report = await fetchPricesFromStores(QUERY);
check("report covers every store", report.results.length, STORE_IDS.length);
check("only enabled store returns a price", report.successCount, 1);
check(
  "other stores report disabled",
  report.results.filter((r) => r.reason === "disabled").length,
  STORE_IDS.length - 1,
);

// --- 10. caches are shared across module instances -------------------------
// Next gives route handlers and RSC rendering separate module registries, so a
// module-scope Map becomes several Maps. That bug showed as: /api/prices caches
// a price, /api/search sees it, and the page still renders "no price".
// `globalSingleton` pins one instance per process; verify it really is global.
{
  const { globalSingleton } = await import("../src/lib/scrape/globalStore.ts");
  const first = globalSingleton("test:shared", () => new Map<string, number>());
  first.set("k", 1);
  const second = globalSingleton("test:shared", () => new Map<string, number>());
  check("singleton returns same instance", second.get("k"), 1);
  check(
    "singleton lives on globalThis",
    // deliberately re-derived, not captured, so this fails if the key changes
    (globalThis as Record<symbol, unknown>)[Symbol.for("price-compare-sa.global-store")] !== undefined,
    true,
  );
}

// --- 11. the render path shows real prices and nothing else ---------------
// This is what the pages actually call. It proves the two halves of the
// no-fake-prices rule in one place: a product nobody fetched renders four empty
// cells, and a product with a cached price renders that price — never a
// generated one.
{
  const { cachedOffersFor } = await import("../src/lib/scrape/cachedOffers.ts");
  const { withOffers } = await import("../src/lib/pricing.ts");
  const { PRODUCTS_BY_ID } = await import("../src/lib/products.ts");

  const product = PRODUCTS_BY_ID.get("iphone-16-128");
  if (!product) throw new Error("fixture product missing from catalogue");

  clearPriceCache();
  const empty = withOffers(product, await cachedOffersFor(product));
  check("unfetched product has 0 real offers", empty.offers.filter((o) => o.available).length, 0);
  check("unfetched product has no best offer", empty.bestOffer, null);
  check("unfetched product still renders one cell per store", empty.offers.length, STORE_IDS.length);

  await writePrice("amazon", product.name, {
    storeId: "amazon",
    name: "جوال ابل ايفون 16 (128 جيجابايت)",
    exactVariant: true,
    price: 3199,
    currency: "SAR",
    sourcePrice: 3199,
    sourceCurrency: "SAR",
    url: "https://www.amazon.sa/dp/B0TEST12345",
    inStock: true,
    scrapedAt: Date.now(),
  });

  const priced = withOffers(product, await cachedOffersFor(product));
  const amazonOffer = priced.offers.find((o) => o.storeId === "amazon");
  check("cached price reaches the render path", amazonOffer?.available === true, true);
  check(
    "cached price is the real one",
    amazonOffer?.available ? amazonOffer.price : null,
    3199,
  );
  check("best offer comes from real data", priced.bestOffer?.price, 3199);
  check("stores without a price stay empty", priced.offers.filter((o) => o.available).length, 1);
  // Total must not silently gain an invented shipping charge.
  check("total equals the scraped price", priced.bestOffer?.total, 3199);
  clearPriceCache();
}

// --- 12. a store whose selectors match nothing backs off -------------------
// Jarir renders results client-side: every request downloads 4.6 MB and Cheerio
// finds zero items. Treated as success, that cost was paid again on every
// single product forever. Zero items is a broken selector (or a block), so it
// must fail and let back-off stop the bleeding.
//
// Distinct from "items parsed but none matched", which is a legitimate "this
// store doesn't carry it" and must NOT back off — asserted below.
{
  clearPriceCache();
  resetRateLimiter();
  clearRobotsCache();
  process.env.SCRAPE_AMAZON = "1";

  emptyResults = true;
  const first = await fetchStorePrice("amazon", "Widget A", { force: true });
  check("zero items is a failure", first.reason, "parse-error");

  const before = requestCount;
  await fetchStorePrice("amazon", "Widget B", { force: true }); // 2nd failure
  const third = await fetchStorePrice("amazon", "Widget C", { force: true });
  check("broken selectors trigger back-off", third.reason, "backoff");
  check("back-off stops the downloads", requestCount, before + 1);
  emptyResults = false;

  // ...but a page WITH items and no match must not back off.
  clearPriceCache();
  resetRateLimiter();
  const noMatch = await fetchStorePrice("amazon", "Some Unrelated Product", { force: true });
  check("no-match is not a failure", noMatch.reason, "no-match");
  const after = await fetchStorePrice("amazon", "iPhone 16 Pro", { force: true });
  check("no-match does not back off", after.offer?.price, 4699);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// --- one throttled store must not delay or fail the others -----------------
{
  clearPriceCache();
  resetRateLimiter();
  clearRobotsCache();
  robotsBody = "User-agent: *\nAllow: /\n";
  process.env.SCRAPE_AMAZON = "1";
  process.env.SCRAPE_NOON = "1";

  const noon = STORE_SCRAPE_CONFIG.noon;
  noon.origin = origin;
  noon.searchUrl = `${origin}/throttled?q={query}`;
  noon.minIntervalMs = 0;

  const startedAt = Date.now();
  const report = await fetchPricesFromStores("iPhone 16 Pro", {
    force: true,
    stores: ["amazon", "noon"],
  });
  const elapsed = Date.now() - startedAt;

  const amazonResult = report.results.find((r) => r.storeId === "amazon");
  const noonResult = report.results.find((r) => r.storeId === "noon");

  check("the throttled store reports its failure", noonResult?.reason, "http-error");
  check("the healthy store still returns a price", amazonResult?.offer?.price, 4699);
  check("the healthy store was not held up", elapsed < 3000, true);
  check("the report counts only the working store", report.successCount, 1);

  process.env.SCRAPE_NOON = "0";
}

// --- the global budget bounds every path, retries included -----------------
{
  clearPriceCache();
  resetRateLimiter();
  clearRobotsCache();
  robotsBody = "User-agent: *\nAllow: /\n";
  process.env.SCRAPE_AMAZON = "1";

  // An already-spent budget must stop the request before it reaches the wire,
  // not after three attempts and two jittered sleeps.
  const before = requestCount;
  const spent = await fetchStorePrice("amazon", "iPhone 16 Pro", {
    force: true,
    deadline: Date.now() - 1,
  });
  check("an exhausted budget makes no request", requestCount, before);
  check("an exhausted budget reads as a timeout", spent.reason, "timeout");
  check("an exhausted budget still answers", spent.offer, null);

  // A budget too small to cover the retries cuts them short instead of
  // overrunning it: 503s that would take three attempts stop at the deadline.
  clearPriceCache();
  resetRateLimiter();
  failNext = true;
  const startedAt = Date.now();
  const clipped = await fetchStorePrice("amazon", "iPhone 16 Pro", {
    force: true,
    deadline: Date.now() + 700,
  });
  const elapsed = Date.now() - startedAt;
  check("retries stop at the deadline", elapsed < 2000, true);
  check("and the failure is still reported", clipped.offer, null);
  failNext = false;
}

// --- single-flight: a stampede must not become a stampede upstream ---------
//
// Acceptance criterion: concurrent identical searches produce exactly one
// upstream request per store. Before this, the rate limiter serialised them —
// nobody was hammered, but caller 50 waited out 49 pointless fetches for a
// result caller 1 was already getting.
{
  robotsBody = "User-agent: *\nAllow: /\n";
  clearRobotsCache();
  clearPriceCache();
  resetRateLimiter();
  // Pacing is asserted in its own block above; here it would only add 9s of
  // amazon's real interval between assertions about de-duplication.
  config.minIntervalMs = 0;

  const before = requestCount;
  const startedAt = Date.now();
  const swarm = await Promise.all(
    Array.from({ length: 50 }, () => fetchStorePrice("amazon", "iPhone 16 Pro")),
  );

  check("50 concurrent searches make 1 upstream request", requestCount, before + 1);
  check("every caller got the price", swarm.every((r) => r.offer?.price === 4699), true);
  check("the swarm did not serialise", Date.now() - startedAt < T(1000), true);

  // Differently-formatted queries for the same product share the key, so they
  // share the flight too.
  clearPriceCache();
  const mixedBefore = requestCount;
  await Promise.all([
    fetchStorePrice("amazon", "iPhone 16 Pro"),
    fetchStorePrice("amazon", "  IPHONE   16   pro  "),
    fetchStorePrice("amazon", "Pro iPhone 16"),
  ]);
  check("normalised variants share one flight", requestCount, mixedBefore + 1);
}

// --- stale-while-revalidate: serve now, refresh behind the user ------------
{
  process.env.PRICE_CACHE_TTL_SECONDS = String(T(300) / 1000);
  clearPriceCache();
  resetRateLimiter();

  await fetchStorePrice("amazon", "iPhone 16 Pro");
  const before = requestCount;

  await sleep(T(400)); // past the TTL, inside the 2x SWR window
  const served = await fetchStorePrice("amazon", "iPhone 16 Pro");
  check("stale entry is served immediately", served.source, "stale-cache");
  check("stale entry carries the real price", served.offer?.price, 4699);
  check("the user did not wait on a refetch", requestCount, before);

  await sleep(T(200)); // let the background refresh land
  check("refresh happened behind the user", requestCount, before + 1);
  check("cache is fresh again", (await fetchStorePrice("amazon", "iPhone 16 Pro")).source, "cache");

  delete process.env.PRICE_CACHE_TTL_SECONDS;
}

// --- cancellation -----------------------------------------------------------
/**
 * A caller going away must stop the work without looking like a store outage.
 *
 * Every assertion here is a failure mode that fed the other: an abort counted
 * as a store failure opens the circuit after two, so fast navigation used to
 * take all four stores offline — which is indistinguishable from the "no store
 * returns a price" report this began as.
 */
{
  delete process.env.PRICE_CACHE_TTL_SECONDS;
  clearPriceCache();
  resetRateLimiter();

  /**
   * Unique per run. `clearPriceCache()` empties the in-process tier, but the
   * Redis backend keeps entries for `PRICE_CACHE_TTL_HOURS`, so a second run
   * of this suite found a warm cache, short-circuited before the fetch, and
   * never reached the code under test. Keying on the run makes these
   * assertions mean the same thing on both backends.
   */
  const runId = `cancel-${Date.now()}`;

  // A cancelled fetch returns from cache and is *not* a failure.
  const aborted = new AbortController();
  aborted.abort();
  const cancelled = await fetchStorePrice("amazon", `${runId}-a`, { signal: aborted.signal });
  check("a cancelled fetch reports itself as cancelled", cancelled.reason, "cancelled");
  check("a cancelled fetch is not counted as a store failure", circuitState("amazon"), "closed");
  check("...and leaves the failure counter alone", consecutiveFailures("amazon"), 0);

  // Criterion 11: twenty cancellations must not move the breaker at all.
  resetRateLimiter();
  for (let i = 0; i < 20; i += 1) {
    const controller = new AbortController();
    controller.abort();
    await fetchStorePrice("amazon", `${runId}-many-${i}`, { signal: controller.signal });
  }
  check("20 cancelled requests leave the circuit closed", circuitState("amazon"), "closed");
  check("20 cancelled requests leave the failure count at zero", consecutiveFailures("amazon"), 0);

  /**
   * Criterion 10: a response already received is still cached.
   *
   * The store request was spent either way, and the price is valid — throwing
   * it away because the shopper left would mean asking the store again for
   * something we already have.
   */
  clearPriceCache();
  resetRateLimiter();
  const late = new AbortController();
  /**
   * The real query, with `force`, rather than a unique key.
   *
   * A unique key matches nothing in the fixture, so the fetch succeeded and
   * cached a *null* — proving only that a miss is cached. `force` skips the
   * cache read instead, which sidesteps a warm Redis for the same reason a
   * unique key would, while still producing a real price to cache.
   */
  const inflight = fetchStorePrice("amazon", QUERY, { signal: late.signal, force: true });
  /**
   * Abort after the body has landed but before the caller reads the result.
   *
   * Must clear the 150ms pacing interval: at 120ms the abort arrived while the
   * request was still queued in `schedule()`, so it was cancelled before the
   * store was ever contacted — nothing was fetched, so correctly nothing was
   * cached, and the assertion was testing the wrong half of the behaviour.
   */
  await sleep(500);
  late.abort();
  await inflight;
  const cachedAfterCancel = await readPrice("amazon", QUERY);
  check("a cancelled-but-answered fetch still populates the cache", cachedAfterCancel?.entry.offer?.price, 4699);

  /**
   * Criterion 12: no leaked slots after repeated aborts.
   *
   * The host semaphore is the one that fails silently — a leaked slot is not
   * an error, it is four fewer concurrent fetches forever, and the symptom is
   * simply that the site gets slower until it stops fetching at all.
   */
  resetRateLimiter();
  clearPriceCache();
  for (let cycle = 0; cycle < 100; cycle += 1) {
    const controller = new AbortController();
    const promise = fetchStorePrice("amazon", `${runId}-leak-${cycle}`, { signal: controller.signal });
    controller.abort();
    await promise;
  }
  check("no leaked host slots after 100 abort cycles", hostSlotsInUse(), 0);
  check("no leaked single-flight entries after 100 abort cycles", inFlightCount(), 0);
  check("the breaker is still closed after 100 abort cycles", circuitState("amazon"), "closed");
}

// --- client queue: the abandoned page must not starve the active one -------
/**
 * Reproduces the reported defect exactly, then asserts the fix.
 *
 * Search "iPhone" → four products queue → navigate away → search something
 * else. Under the old FIFO promise chain the new search waited out every
 * abandoned item at 5.2s spacing each; the module survives client navigation,
 * so nothing ever cleared them.
 */
{
  const started: string[] = [];
  const timeline: string[] = [];
  const t0 = Date.now();

  /**
   * Generation 1: the abandoned "iPhone" page, four cards.
   *
   * The first item is dequeued and run the moment it is enqueued — which is
   * precisely the reported symptom, "only the first resolves". The other three
   * are still waiting out the 5.2s spacing when the shopper leaves.
   *
   * They report `usedNetwork: false` so this measures *starvation* and nothing
   * else. A queue item that really hit a store must still wait its pacing
   * interval afterwards; that is the per-IP rate limit doing its job, not the
   * defect, and mixing the two would make this assertion meaningless.
   */
  const genOne = beginPriceGeneration();
  const abandoned = [0, 1, 2, 3].map((i) =>
    enqueuePriceFetch(async () => {
      started.push(`iphone-${i}`);
      await sleep(50);
      return { value: `iphone-${i}`, usedNetwork: false };
    }, genOne).catch((error: Error) => `dropped:${error.name}`),
  );

  check("only the first abandoned item started (the reported symptom)", started.length, 1);
  check("the other three are still queued", queueDepth().byGeneration[genOne], 3);

  // The shopper navigates away: the card unmounts, which starts a new
  // generation and bins everything older.
  const genTwo = beginPriceGeneration();
  cancelPriceGenerationsBefore(genTwo);
  check("abandoned generation is cleared, not merely deprioritised", queueDepth().byGeneration[genOne], undefined);

  // Generation 2: the new search.
  const newSearchAt = Date.now();
  const fresh = await enqueuePriceFetch(async () => {
    timeline.push(`new search ran at +${Date.now() - t0}ms`);
    return { value: "new-search", usedNetwork: false };
  }, genTwo);

  const waited = Date.now() - newSearchAt;
  check("the new search actually ran", fresh, "new-search");
  check("...and began within 500ms of navigating away", waited < 500, true);
  check("no abandoned item ran after the navigation", started.length, 1);
  check("every abandoned caller was settled, not left hanging", (await Promise.all(abandoned)).slice(1).every((r) => r === "dropped:QueueDropped"), true);
  check("the queue is empty afterwards", queueDepth().total, 0);

  console.log(`  [queue] new search waited ${waited}ms (before: 3 abandoned items × 5200ms)`);
  for (const line of timeline) console.log(`  [queue] ${line}`);

  // Newest-first across generations, oldest-first within one.
  const genA = beginPriceGeneration();
  const order: string[] = [];
  const oldWork = [
    enqueuePriceFetch(async () => { order.push("old-1"); return { value: 1, usedNetwork: false }; }, genA),
    enqueuePriceFetch(async () => { order.push("old-2"); return { value: 2, usedNetwork: false }; }, genA),
  ];
  const genB = beginPriceGeneration();
  const newWork = [
    enqueuePriceFetch(async () => { order.push("new-1"); return { value: 3, usedNetwork: false }; }, genB),
    enqueuePriceFetch(async () => { order.push("new-2"); return { value: 4, usedNetwork: false }; }, genB),
  ];
  await Promise.all([...oldWork, ...newWork]);
  /**
   * `old-1` runs first and that is correct: it was dequeued and started before
   * the second generation existed, and an already-running fetch cannot be
   * un-started. The guarantee is about work still *queued* when the new page
   * arrives — everything from there on is newest-first, so `old-2` waits
   * behind both new items rather than ahead of them.
   */
  check("queued work reorders newest-first behind whatever already started", order.join(","), "old-1,new-1,new-2,old-2");
}

server.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
