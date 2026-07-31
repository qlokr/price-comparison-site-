/**
 * Capture store search pages for the offline corpora, one process, real pacing.
 *
 *   SCRAPE_JARIR=1 npm run capture:pages -- jarir:dell-u2723qe-27 jarir:benq-gw2790-27
 *
 * `try:store` is the single-shot diagnostic and it does **not** go through
 * `schedule()` — nothing does, in a one-shot process, because the limiter's
 * state dies with it. Capturing a plan of twenty pages as twenty separate
 * `try:store` invocations therefore paces at zero: every store's configured
 * interval is silently skipped, which is exactly how a soft throttle becomes a
 * ban. This runs the whole list in one process so the app's own per-store
 * pacing (amazon 9s, noon 5s, jarir/extra 2.5s) actually applies.
 *
 * Everything else is `try:store`'s path verbatim — `canFetch` first and not
 * bypassable, `browserHeaders()` exactly as `priceFetcher.ts` sends them. A
 * diagnostic that does not reproduce the app's request measures the diagnostic.
 *
 * Each response lands in `tmp/captures/<store>-<slug>.<ext>`, which is what
 * `corpus:real` and `audit:coverage` read. Nothing is fetched twice.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { PRODUCTS } from "../src/lib/products.ts";
import { browserHeaders, canFetch } from "../src/lib/scrape/robots.ts";
import { schedule } from "../src/lib/scrape/rateLimiter.ts";
import { STORE_SCRAPE_CONFIG, isStoreScrapingEnabled } from "../src/lib/scrape/storeSelectors.ts";
import { toLatinQuery } from "../src/lib/scrape/tokenVariants.ts";
import type { StoreId } from "../src/lib/types.ts";

/**
 * `store:product-id` sends the product's own name, exactly as the app does.
 * `store:product-id:some other text` sends that text instead and files the
 * capture under a suffixed name — the only way to compare what a store returns
 * for a shorter query against what it returns for ours, since a different query
 * is by definition a different response and cannot be replayed from disk.
 */
const jobs = process.argv.slice(2).map((arg) => {
  const [store, id, ...rest] = arg.split(":");
  const product = PRODUCTS.find((p) => p.id === id);
  if (!product) throw new Error(`no catalogue product "${id}"`);
  if (!STORE_SCRAPE_CONFIG[store as StoreId]) throw new Error(`no store "${store}"`);
  const override = rest.join(":").trim();
  return { store: store as StoreId, product, override: override || undefined };
});

console.log(`# ${jobs.length} pages to capture`);
let ok = 0;
let skipped = 0;

for (const { store, product, override } of jobs) {
  const config = STORE_SCRAPE_CONFIG[store];
  const ext = config.jsonSearch ? "json" : "html";
  /**
   * An override capture is filed outside `tmp/captures/` on purpose: the
   * corpora treat every file there as a page fetched with the product's own
   * query, and a short-query page would silently change what they measure.
   */
  const out = override
    ? resolve("tmp", "probes", `${store}-${product.id}-short.${ext}`)
    : resolve("tmp", "captures", `${store}-${product.id}.${ext}`);

  // Never spend a request on a page already on disk.
  if (existsSync(out)) {
    console.log(`skip  ${store} ${product.id} — already captured`);
    skipped += 1;
    continue;
  }
  if (!isStoreScrapingEnabled(store)) {
    console.log(`skip  ${store} ${product.id} — ${config.envFlag} not set`);
    skipped += 1;
    continue;
  }

  // The app asks every store on its English locale, so the query goes out in
  // English too. Same call `buildSearchUrl` makes.
  const query = override ?? toLatinQuery(product.name);
  const slug = query.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
  const url = config.jsonSearch
    ? config.jsonSearch.url.replaceAll("{query}", encodeURIComponent(query))
    : config.searchUrl
        .replaceAll("{query}", encodeURIComponent(query))
        .replaceAll("{querySlug}", slug);

  const decision = await canFetch(store, url);
  if (!decision.allowed) {
    console.log(`BLOCK ${store} ${product.id} — robots: ${decision.reason}`);
    skipped += 1;
    continue;
  }

  const startedAt = Date.now();
  try {
    const body = await schedule(store, async () => {
      const response = await fetch(url, {
        headers: {
          ...browserHeaders(config.origin),
          accept: config.jsonSearch ? "application/json" : "text/html,application/xhtml+xml",
        },
        signal: AbortSignal.timeout(20_000),
      });
      return { status: response.status, text: await response.text() };
    }, decision.crawlDelaySeconds ? decision.crawlDelaySeconds * 1000 : 0);

    mkdirSync(resolve("tmp", override ? "probes" : "captures"), { recursive: true });
    writeFileSync(out, body.text);
    console.log(
      `ok    ${store} ${product.id} — ${body.status} · ${(body.text.length / 1024).toFixed(1)} KB · ${Date.now() - startedAt}ms · «${query}»`,
    );
    ok += 1;
  } catch (error) {
    console.log(`FAIL  ${store} ${product.id} — ${error instanceof Error ? error.message : error}`);
  }
}

console.log(`# captured ${ok}, skipped ${skipped}, of ${jobs.length} requested`);
