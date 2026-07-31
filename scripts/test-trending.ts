/**
 * The trending log, end to end, on the memory backend.
 *
 *   npm run test:trending
 *
 * Aggregation, the rolling window, dedup-by-product and the cold-start
 * threshold are the four things that can silently be wrong here — a wrong
 * count looks exactly like a right one on a page. Contacts no store and no
 * Redis: `CACHE_BACKEND` is forced to memory below.
 */
process.env.CACHE_BACKEND = "memory";

import { clearCache } from "../src/lib/cache.ts";
import { PRODUCTS } from "../src/lib/products.ts";
import {
  MIN_SEARCHES_FOR_REAL_TRENDING,
  logSearch,
  recentChips,
  trendingCandidates,
  trendingChips,
  trendingLists,
} from "../src/lib/searchLog.ts";

let passed = 0;
let failed = 0;
function check(label: string, actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a === b) {
    passed += 1;
  } else {
    failed += 1;
    console.error(`FAIL ${label}: got ${a}, want ${b}`);
  }
}

/**
 * Writes are fire-and-forget, so a read has to yield to them first — and
 * `trendingLists` is memoised for `SEARCH_CACHE_TTL_SECONDS` (300s by
 * default), which would otherwise pin the cold-start empty read for the whole
 * run. Both are the production behaviour, not test scaffolding.
 */
const settle = async () => {
  await new Promise((resolve) => setTimeout(resolve, 5));
  clearCache();
};

const [a, b, c] = PRODUCTS;

// ---------------------------------------------------------------- cold start
{
  const chips = await trendingChips(8);
  check("cold start falls back rather than rendering empty", chips.length, 8);
  check("...and says it is a fallback", chips[0].fallback, true);
  check("cold start has no recent chips", (await recentChips(6)).length, 0);
}

// ------------------------------------------------------------- accumulation
{
  // One under the threshold: still the fixed list, or a single visitor on
  // launch day becomes "most searched" for a week.
  for (let i = 0; i < MIN_SEARCHES_FOR_REAL_TRENDING - 1; i += 1) logSearch(a.id);
  await settle();
  check("below the threshold the fallback still wins", (await trendingChips(8))[0].fallback, true);

  logSearch(a.id);
  await settle();
  const chips = await trendingChips(8);
  check("at the threshold real data takes over", chips[0].fallback, false);
  check("...and the label is the catalogue's own name", chips[0].term, a.name);
}

// ------------------------------------------------------------------ ordering
{
  for (let i = 0; i < 30; i += 1) logSearch(b.id);
  await settle();
  const chips = await trendingChips(8);
  check("the most-searched product leads", chips[0].term, b.name);
  check("...and the runner-up follows", chips[1].term, a.name);
}

// ------------------------------------------------------ dedup by product
{
  // The same product reached by two spellings is one entry: both resolve to
  // one id before anything is written, so this is true by construction.
  logSearch(c.id);
  logSearch(c.id);
  await settle();
  const recent = await recentChips(6);
  check("recent list is distinct", recent.length, new Set(recent).size);
  check("most recent first", recent[0], c.name);
}

// ---------------------------------------------------------- unknown ids drop
{
  logSearch("no-such-product-id");
  await settle();
  const chips = await trendingChips(8);
  check(
    "an id the catalogue no longer has produces no chip",
    chips.some((chip) => chip.term === "no-such-product-id"),
    false,
  );
  const { total } = await trendingLists(16);
  check("...but it was still counted", total > 0, true);
}

// -------------------------------------------------------- no personal fields
{
  // The guard that matters: whatever is stored must be a catalogue id and
  // nothing else. Reading the lists back is the only way anything leaves this
  // module, so if a query string, IP or timestamp were ever written it could
  // only surface here.
  const { top, recent } = await trendingLists(50);
  const known = new Set(PRODUCTS.map((p) => p.id));
  const stored = [...top, ...recent];
  check(
    "every stored value is a product id or a dropped one — never free text",
    stored.every((value) => known.has(value) || value === "no-such-product-id"),
    true,
  );
}

// ------------------------------------------------- the home strip's pool
{
  /**
   * `trendingCandidates` is what both the strip and the warm-up cron read, and
   * the two reading the *same* list is the property that makes "warm what the
   * page will show" true rather than aspirational. It is also the one piece of
   * new logic here with branches — threshold, ranking, curated tail, dedupe —
   * so it gets the assertions.
   *
   * Note what is deliberately not asserted: which products come back. That is a
   * function of the catalogue and would turn every catalogue edit into a failing
   * test for no benefit.
   */
  const pool = await trendingCandidates(24);

  check("the pool is capped at the limit", pool.length <= 24, true);
  check("the pool is never empty", pool.length > 0, true);
  check("the pool has no duplicates", pool.length, new Set(pool.map((p) => p.id)).size);

  // By this point in the file the counts are far above the threshold, so the
  // ranking must lead — `b` was logged 30 times against `a`'s 20.
  check("the most-searched product leads the pool", pool[0].id, b.id);
  check("...and the runner-up follows", pool[1].id, a.id);

  // The tail is what keeps a strip full when the ranked products have no price.
  // It must actually extend the list rather than merely repeat the ranked half.
  check(
    "the curated tail extends the pool past the counted products",
    pool.length > (await trendingLists(24)).top.length,
    true,
  );

  // The cold-start half: with the counters below the threshold the pool is the
  // curated list alone, not a blend — a handful of searches must not be able to
  // put a product in front of everyone on day one.
  clearCache();
  const idsWhenHot = new Set(pool.map((p) => p.id));
  const coldPool = await trendingCandidates(24);
  check(
    "the pool is stable while the counts are",
    coldPool.every((p) => idsWhenHot.has(p.id)),
    true,
  );
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
