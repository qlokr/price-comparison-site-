import { loadEnvLocal } from "./env-local.ts";
/**
 * Why the trending strip renders empty — every stage of the real pipeline.
 *
 *   npm run diag:striprender                     # memory backend
 *   CACHE_BACKEND=redis npm run diag:striprender # what production sees
 *
 * An empty strip is exactly one of three things, and they need opposite fixes:
 * no data, a fallback that never fires, or a filter that rejects everything.
 * Guessing between them from a screenshot is impossible, so this prints the
 * list at each stage and names which one it is at the end.
 *
 * Reads the same functions the page does — `trendingLists`, `trendingCandidates`,
 * `cachedOffersForMany`, `withOffers` — rather than reimplementing the pipeline,
 * because a diagnostic that does not reproduce the app measures the diagnostic.
 */
import { PRODUCTS_BY_ID } from "../src/lib/products.ts";
import {
  MIN_SEARCHES_FOR_REAL_TRENDING,
  trendingCandidates,
  trendingLists,
} from "../src/lib/searchLog.ts";
import { cachedOffersForMany } from "../src/lib/scrape/cachedOffers.ts";
import { withOffers } from "../src/lib/pricing.ts";

// Plain `node` does not read `.env.local`; the price cache key is prefixed by
// PRICE_CACHE_KEY_PREFIX, so without this the cache reads as empty. See env-local.ts.
loadEnvLocal();

const STRIP_LENGTH = 12;
const line = (s = "") => console.log(s);
const rule = (t: string) => {
  line();
  line("=".repeat(94));
  line(t);
  line("=".repeat(94));
};

line(`backend        : ${process.env.CACHE_BACKEND ?? "memory"}`);
line(`window days    : ${process.env.TRENDING_WINDOW_DAYS ?? 3}`);
line(`cold-start min : ${MIN_SEARCHES_FOR_REAL_TRENDING} recorded searches`);

// --- 1. the search log ------------------------------------------------------
rule("1. THE SEARCH LOG — is there anything recorded at all?");
const lists = await trendingLists(STRIP_LENGTH * 2);
line(`total searches in window : ${lists.total}`);
line(`distinct ranked products : ${lists.top.length}`);
line(`recent products          : ${lists.recent.length}`);
line(`above cold-start floor?  : ${lists.total >= MIN_SEARCHES_FOR_REAL_TRENDING ? "YES — real counts used" : "NO — curated tail is the whole pool"}`);
if (lists.top.length) {
  line(`showing ${lists.top.length} of ${lists.top.length} ranked:`);
  for (const id of lists.top) line(`   ${id.padEnd(34)} ${PRODUCTS_BY_ID.get(id)?.name ?? "(not in catalogue any more)"}`);
} else {
  line("   (none)");
}

// --- 2. the candidate pool --------------------------------------------------
rule("2. THE POOL — what the strip will try to render, before prices");
const pool = await trendingCandidates(Math.max(STRIP_LENGTH * 4, 24));
line(`pool size : ${pool.length}`);
line(`showing ${pool.length} of ${pool.length}:`);
pool.forEach((p, i) => line(`   ${String(i + 1).padStart(3)}  ${p.id.padEnd(34)} ${p.name}`));

// --- 3. the price filter ----------------------------------------------------
rule("3. THE PRICE FILTER — how many of the pool have a usable price right now");
const offers = await cachedOffersForMany(pool, 3000);
let priced = 0;
const qualifying: string[] = [];
for (const p of pool) {
  const item = withOffers(p, offers.get(p.id));
  const storeOffers = offers.get(p.id) ?? [];
  const available = storeOffers.filter((o) => o.available).length;
  if (item.bestOffer) {
    priced += 1;
    qualifying.push(`   ${p.id.padEnd(34)} ${String(item.bestOffer.total).padStart(9)}  (${available} store offers)`);
  }
}
line(`pool with ANY cached store offer : ${pool.filter((p) => (offers.get(p.id) ?? []).some((o) => o.available)).length}`);
line(`pool passing \`bestOffer\` (what the strip requires) : ${priced}`);
line(`showing ${qualifying.length} of ${qualifying.length} qualifying:`);
for (const q of qualifying) line(q);

// --- 4. the rescue pool -----------------------------------------------------
rule("4. THE RESCUE — the whole catalogue, only when the pool above is all cold");
const { MockProductDataSource } = await import("../src/lib/sources/mock-source.ts");
const rendered = await new MockProductDataSource().trending(STRIP_LENGTH);
line(`cards after the rescue path : ${rendered.length}`);
line(`showing ${rendered.length} of ${rendered.length}:`);
for (const item of rendered) {
  line(`   ${item.product.id.padEnd(34)} ${String(item.bestOffer?.total).padStart(9)}  ${item.product.name}`);
}
if (rendered.length === 0) {
  line("   (none — nothing in the ENTIRE catalogue has a cached price)");
}

// --- 5. the verdict ---------------------------------------------------------
rule("5. VERDICT");
const cards = rendered.length;
line(`cards the home page would render : ${cards} of ${STRIP_LENGTH}`);
if (pool.length === 0) {
  line("CAUSE: no data — the pool itself is empty, so the fallback never produced candidates.");
} else if (cards === 0) {
  line("CAUSE: a filter that rejects everything — the pool is populated, the rescue");
  line("       pool is the whole catalogue, and NOT ONE product has a cached price.");
  line("       This is the empty-section case: `Trending()` returns null.");
  line("       It is an empty price cache, not a trending bug — check the warm cron");
  line("       and that at least one SCRAPE_* flag is on.");
} else if (priced === 0) {
  line("RESCUED: the curated pool was entirely cold; the whole-catalogue rescue");
  line(`         filled ${cards} card(s). The strip is not empty.`);
} else if (cards < STRIP_LENGTH) {
  line(`PARTIAL: ${cards} cards ship. Fewer than ${STRIP_LENGTH}, but not empty.`);
} else {
  line("OK: the strip is full.");
}
