/**
 * Acceptance checks for the AliExpress background lane.
 *
 *   npm run test:lane
 *
 * Runs the real lane, the real fetcher, the real cache and the real rate
 * limiter against a **local** server — no retailer is contacted. Every one of
 * the six Phase 6 acceptance criteria is asserted here rather than described,
 * and the timing tables it prints are the evidence for (a) and (b).
 *
 * The isolation checks run with `FETCH_MAX_HOSTS=1` on purpose. At the launch
 * default of 4 a lane fetch could sit in the semaphore all day without anyone
 * noticing; at 1, a lane fetch that took a host slot would delay Amazon by its
 * full duration. That is the difference the exemption has to make, so that is
 * the setting the test measures under.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { fetchPricesFromStores, fetchStorePrice } from "../src/lib/scrape/priceFetcher.ts";
import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import { clearPriceCache, readManyPrices, readPrice } from "../src/lib/scrape/priceCache.ts";
import { clearRobotsCache } from "../src/lib/scrape/robots.ts";
import { hostSlotsInUse, resetRateLimiter } from "../src/lib/scrape/rateLimiter.ts";
import {
  enqueue,
  laneStats,
  resetAliexpressLane,
  runLaneOnce,
} from "../src/lib/scrape/aliexpressLane.ts";

// A virgin keyspace per run, so a redis-backed run is not reading the previous
// run's prices. `clearPriceCache()` cannot do this: it empties only the
// in-process tier, by design. Must be set before any key is built.
process.env.PRICE_CACHE_KEY_PREFIX = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

let pass = 0;
let fail = 0;

function check(label: string, actual: unknown, expected: unknown) {
  if (actual === expected) pass += 1;
  else {
    fail += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
  }
}

function checkAtMost(label: string, actual: number, ceiling: number) {
  if (actual <= ceiling) pass += 1;
  else {
    fail += 1;
    console.log(`FAIL ${label}: got ${actual}ms, want <= ${ceiling}ms`);
  }
}

/**
 * Run-scoped token, mixed into both the query and the fixture titles.
 *
 * `clearPriceCache()` empties only the in-process tier, so on
 * `CACHE_BACKEND=redis` a previous run's entries survive — and this suite is
 * built on counting requests and on the lane *skipping* what is already cached,
 * so a warm key turns "fetched" into "empty" and 23 assertions go red. CLAUDE.md
 * names the two proper fixes; this is the cheaper of them, and the pattern
 * `test-pipeline.ts` already uses.
 *
 * Letters only, deliberately: a token containing digits would read as a model
 * number or a capacity and trip the very conflict rules under test.
 */
const RUN = Array.from({ length: 6 }, () =>
  String.fromCharCode(97 + Math.floor(Math.random() * 26)),
).join("");

const AMAZON_HTML = `
<html><body>
<div data-component-type="s-search-result">
  <h2><a class="a-link-normal" href="/dp/B0CHX1W1XY/ref=x"><span>Apple iPhone 16 Pro 256GB Black Titanium ${RUN}</span></a></h2>
  <div class="a-price"><span class="a-price-whole">4,699</span><span class="a-price-fraction">00</span></div>
</div>
</body></html>`;

/**
 * Built from the *current* query, because the query changes per section.
 *
 * Every `reset()` claims a new AliExpress key (see `freshAeQuery`), so the title
 * has to follow it — the matcher requires the query's tokens to appear in the
 * listing, and a fixed title would stop matching the moment the query moved.
 */
const aliexpressHtml = () => `
<html><body><div class="list--gallery--C2f2tvm">
<div class="search-item-card-wrapper-gallery">
  <a href="/item/1005012600712355.html" title="${AE_QUERY} Power Bank"></a>
  <div class="multi--price-sale--U-S0jtj">123.77</div>
</div>
</div>${"<p>padding so the page is not mistaken for a blocked shell</p>".repeat(2000)}</body></html>`;

/**
 * The real thing, trimmed. Captured from a live probe on 2026-07-27: 200 OK,
 * 2.4 KB, a redirect script and nothing else. `rgv587_flag` is Alibaba's marker.
 */
const PUNISH_HTML =
  `<script>var url = window.location.protocol + "//www.aliexpress.com//w/x.html/_____tmd_____/punish?x5secdata=abc&x5step=1";` +
  `window.location.replace(url);window._config_ = {"action":"captcha"};</script><!--rgv587_flag:sm-->`;

let amazonRequests = 0;
let aliexpressRequests = 0;
/** Serve the punish page instead of results. */
let punish = false;
/** Hold the AliExpress response open, to test what happens mid-fetch. */
let aliexpressDelayMs = 0;

const server = createServer((req, res) => {
  if (req.url === "/robots.txt") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("User-agent: *\nAllow: /\n");
    return;
  }
  if (req.url?.startsWith("/ae")) {
    aliexpressRequests += 1;
    const send = () => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(punish ? PUNISH_HTML : aliexpressHtml());
    };
    if (aliexpressDelayMs > 0) setTimeout(send, aliexpressDelayMs);
    else send();
    return;
  }
  amazonRequests += 1;
  res.writeHead(200, { "content-type": "text/html" });
  res.end(AMAZON_HTML);
});

await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address() as AddressInfo;
const origin = `http://127.0.0.1:${port}`;

for (const [storeId, path] of [
  ["amazon", "/s?k={query}"],
  ["aliexpress", "/ae?q={query}"],
] as const) {
  const config = STORE_SCRAPE_CONFIG[storeId];
  config.origin = origin;
  config.searchUrl = `${origin}${path}`;
  // Pacing is asserted by the lane's own interval, not by the store floor.
  config.minIntervalMs = 50;
}

process.env.SCRAPE_AMAZON = "1";
process.env.SCRAPE_ALIEXPRESS = "1";
process.env.SCRAPE_JARIR = "0";
process.env.SCRAPE_NOON = "0";
process.env.SCRAPE_MIN_INTERVAL_MS = "50";
// The setting under which a stolen host slot would actually show up.
process.env.FETCH_MAX_HOSTS = "1";

const AMAZON_QUERY = `Apple iPhone 16 Pro 256GB ${RUN}`;
/**
 * A fresh AliExpress cache key per section.
 *
 * A per-run token alone was not enough: section (c) deliberately *succeeds* and
 * caches a 24h price, and on redis `clearPriceCache()` cannot remove it, so
 * section (d) found its own product already cached and the lane correctly
 * skipped it — turning "blocked" into "empty" 23 times. Each `reset()` now
 * claims a new key, which is what "reset" was always meant to mean.
 */
let aeSeq = -1;
function freshAeQuery(): string {
  aeSeq += 1;
  return `Anker PowerCore 10000 ${RUN}${"abcdefghijklmnop"[aeSeq]}`;
}
let AE_QUERY = freshAeQuery();

function reset() {
  AE_QUERY = freshAeQuery();
  clearPriceCache();
  clearRobotsCache();
  resetRateLimiter();
  resetAliexpressLane();
  amazonRequests = 0;
  aliexpressRequests = 0;
  punish = false;
  aliexpressDelayMs = 0;
}

/** Wall-clock for one full price lookup, the number a shopper feels. */
async function timeAmazonLookup(): Promise<number> {
  const startedAt = Date.now();
  await fetchPricesFromStores(AMAZON_QUERY, { force: true, stores: ["amazon"] });
  return Date.now() - startedAt;
}

// --- (e) the queue is bounded and drops stale entries -----------------------
// No network at all: this is pure queue arithmetic.
reset();
process.env.ALIEXPRESS_LANE_MAX_QUEUE = "50";
for (let i = 0; i < 100; i += 1) enqueue(`Product Number ${i}`);
check("100 distinct enqueues cap at 50", laneStats().queued, 50);

// A repeat ask must raise demand, not add a row.
const beforeRepeat = laneStats().queued;
enqueue("Product Number 7");
enqueue("Product Number 7");
check("repeat asks do not grow the queue", laneStats().queued, beforeRepeat);

// Word order and Arabic-digit folding share one entry, via the cache's own hash.
resetAliexpressLane();
enqueue("iPhone 16 Pro");
enqueue("Pro 16 iPhone");
check("queryHash dedupes reordered tokens", laneStats().queued, 1);

// --- (f) with the lane disabled, no AliExpress request is issued ------------
reset();
process.env.ALIEXPRESS_LANE_ENABLED = "0";

const disabledReport = await fetchPricesFromStores(AE_QUERY, {
  force: true,
  stores: ["aliexpress"],
});
check("lane off — no price", disabledReport.results[0].offer, null);
check("lane off — reason", disabledReport.results[0].reason, "lane-unavailable");
check("lane off — zero requests from the render path", aliexpressRequests, 0);

check("lane off — runLaneOnce is a no-op", await runLaneOnce(), "disabled");
check("lane off — still zero requests", aliexpressRequests, 0);

// --- (c) a lane fetch fills the cache and serves the next view for free -----
reset();
process.env.ALIEXPRESS_LANE_ENABLED = "1";

// A shopper's page view: registers demand, contacts nobody.
const firstView = await fetchPricesFromStores(AE_QUERY, { force: true, stores: ["aliexpress"] });
check("first view — no price yet", firstView.results[0].offer, null);
check("first view — reason", firstView.results[0].reason, "lane-queued");
check("first view — demand registered", laneStats().queued, 1);
check("first view — zero requests", aliexpressRequests, 0);

check("lane tick fetches", await runLaneOnce(), "fetched");
check("lane made exactly one request", aliexpressRequests, 1);

const cached = await readPrice("aliexpress", AE_QUERY);
check("cache holds the lane's price", cached?.entry.offer?.price, 123.77);
check("cache entry is fresh", cached?.stale, false);

// The next view. `force` is deliberately absent — this is a real page load.
const secondView = await fetchPricesFromStores(AE_QUERY, { stores: ["aliexpress"] });
check("second view — price appears", secondView.results[0].offer?.price, 123.77);
check("second view — served from cache", secondView.results[0].source, "cache");
check("second view — no new request", aliexpressRequests, 1);

// Requirement 5: a fresh entry is skipped entirely rather than refreshed.
enqueue(AE_QUERY);
check("fresh entry is skipped, not refetched", await runLaneOnce(), "empty");
check("still one request total", aliexpressRequests, 1);

// Requirement 6: the extended TTL applies to this store and not the others.
process.env.ALIEXPRESS_CACHE_TTL_SECONDS = "86400";
process.env.PRICE_CACHE_TTL_SECONDS = "43200";
const aeEntry = (await readPrice("aliexpress", AE_QUERY))!.entry;
check("aliexpress TTL is 24h", aeEntry.expiresAt - aeEntry.fetchedAt, 86_400_000);
await fetchStorePrice("amazon", AMAZON_QUERY, { force: true });
const amazonEntry = (await readPrice("amazon", AMAZON_QUERY))!.entry;
check("other stores keep 12h", amazonEntry.expiresAt - amazonEntry.fetchedAt, 43_200_000);

// --- (d) a punish page pauses the lane for the full cooldown ----------------
reset();
process.env.ALIEXPRESS_LANE_ENABLED = "1";
process.env.ALIEXPRESS_BLOCK_COOLDOWN_MS = "3600000";
punish = true;

enqueue(AE_QUERY);
check("punish page is classified as a block", await runLaneOnce(), "blocked");
check("one request spent on the block", aliexpressRequests, 1);

const cooldown = laneStats().cooldownRemainingMs;
check("cooldown is the full hour", cooldown > 3_500_000 && cooldown <= 3_600_000, true);
check("the blocked product is requeued", laneStats().queued, 1);

// Ten ticks inside the cooldown. Not one may reach the store.
const duringCooldown = aliexpressRequests;
for (let i = 0; i < 10; i += 1) {
  check(`tick ${i + 1} during cooldown is skipped`, await runLaneOnce(), "cooldown");
}
check("zero requests issued during cooldown", aliexpressRequests - duringCooldown, 0);

/**
 * The ladder: doubling, then latching off on the third block.
 *
 * A 100ms base rather than the hour, and each step waits the cooldown out —
 * the previous cooldown is exactly what stops the next tick, so a test that
 * skipped the wait would only re-assert the pause it just measured.
 */
reset();
process.env.ALIEXPRESS_LANE_ENABLED = "1";
process.env.ALIEXPRESS_BLOCK_COOLDOWN_MS = "100";
punish = true;

const waits: number[] = [];
for (let block = 1; block <= 3; block += 1) {
  enqueue(AE_QUERY);
  check(`block ${block}`, await runLaneOnce(), "blocked");
  waits.push(laneStats().cooldownRemainingMs);
  await new Promise((resolve) => setTimeout(resolve, laneStats().cooldownRemainingMs + 20));
}

// 100 → 200 → 400. Read as ranges: `cooldownRemainingMs` is measured, not stored.
check("cooldown doubles on the 2nd block", waits[1] > waits[0], true);
check("cooldown doubles on the 3rd block", waits[2] > waits[1], true);
check("lane latched off after 3 blocks", laneStats().latchedOff, true);
check("latched lane issues nothing", await runLaneOnce(), "disabled");

const afterLatch = aliexpressRequests;
for (let i = 0; i < 5; i += 1) await runLaneOnce();
check("zero requests after latching off", aliexpressRequests - afterLatch, 0);

// A clean success resets the ladder.
reset();
process.env.ALIEXPRESS_LANE_ENABLED = "1";
process.env.ALIEXPRESS_BLOCK_COOLDOWN_MS = "100";
punish = true;
enqueue(AE_QUERY);
await runLaneOnce();
check("one block recorded", laneStats().consecutiveBlocks, 1);

await new Promise((resolve) => setTimeout(resolve, laneStats().cooldownRemainingMs + 20));
punish = false;
enqueue(AE_QUERY);
check("lane recovers after the cooldown", await runLaneOnce(), "fetched");
check("a success resets the block counter", laneStats().consecutiveBlocks, 0);
check("and clears the cooldown ladder", laneStats().cooldownRemainingMs, 0);

// --- (a) the lane changes nothing measurable for the other stores -----------
reset();
process.env.ALIEXPRESS_LANE_ENABLED = "1";
process.env.ALIEXPRESS_BLOCK_COOLDOWN_MS = "3600000";

const timings: Array<{ scenario: string; amazonMs: number; ok: boolean; aeRequests: number }> = [];

// Baseline: lane idle.
timings.push({
  scenario: "lane idle",
  amazonMs: await timeAmazonLookup(),
  ok: (await readPrice("amazon", AMAZON_QUERY))?.entry.offer !== null,
  aeRequests: aliexpressRequests,
});

// Lane mid-fetch, holding an 800ms response open. At FETCH_MAX_HOSTS=1 this is
// where a shared semaphore slot would show up as ~800ms added to Amazon.
aliexpressDelayMs = 800;
enqueue(AE_QUERY);
const inFlight = runLaneOnce();
await new Promise((resolve) => setTimeout(resolve, 100));
check("lane holds no host slot", hostSlotsInUse(), 0);
const midFetchMs = await timeAmazonLookup();
timings.push({
  scenario: "lane mid-fetch",
  amazonMs: midFetchMs,
  ok: (await readPrice("amazon", AMAZON_QUERY))?.entry.offer !== null,
  aeRequests: aliexpressRequests,
});
await inFlight;
aliexpressDelayMs = 0;

// Lane blocked and in cooldown.
punish = true;
resetAliexpressLane();
enqueue(AE_QUERY);
await runLaneOnce();
punish = false;
timings.push({
  scenario: "lane blocked",
  amazonMs: await timeAmazonLookup(),
  ok: (await readPrice("amazon", AMAZON_QUERY))?.entry.offer !== null,
  aeRequests: aliexpressRequests,
});

console.log("\n(a) amazon lookup, FETCH_MAX_HOSTS=1");
console.table(timings);

const baseline = timings[0].amazonMs;
// Generous: the point is that the 800ms lane fetch does not land on Amazon, not
// that a local loopback fetch is metronomic.
checkAtMost("mid-fetch adds no lane latency to amazon", midFetchMs, baseline + 300);
check("amazon succeeded in every scenario", timings.every((row) => row.ok), true);

// --- (b) a page completes with the lane mid-fetch ---------------------------
reset();
process.env.ALIEXPRESS_LANE_ENABLED = "1";
aliexpressDelayMs = 1500;
enqueue(AE_QUERY);

const laneFlight = runLaneOnce();
await new Promise((resolve) => setTimeout(resolve, 100));

const pageStartedAt = Date.now();
// What a results page actually does: one MGET for the grid, then the stream.
const gridMs = await (async () => {
  const at = Date.now();
  await readManyPrices([
    { storeId: "amazon", query: AMAZON_QUERY },
    { storeId: "aliexpress", query: AE_QUERY },
  ]);
  return Date.now() - at;
})();
const streamReport = await fetchPricesFromStores(AMAZON_QUERY, {
  force: true,
  stores: ["amazon", "aliexpress"],
});
const pageMs = Date.now() - pageStartedAt;

console.log("\n(b) page timeline, lane mid-fetch (lane response held 1500ms)");
console.table([
  { step: "grid cache read (cachedOffersForMany)", ms: gridMs },
  { step: "price stream, both stores", ms: streamReport.tookMs },
  { step: "page total", ms: pageMs },
  { step: "lane fetch still outstanding", ms: 1500 },
]);

checkAtMost("page never waits on the lane", pageMs, 1000);
check(
  "aliexpress answered the page without fetching",
  streamReport.results.find((r) => r.storeId === "aliexpress")?.reason,
  "lane-queued",
);
await laneFlight;

server.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
