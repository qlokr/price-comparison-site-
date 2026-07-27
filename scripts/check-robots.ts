/**
 * Asks each store's robots.txt whether it permits the search path we scrape.
 *
 *   npm run check:robots
 *
 * This fetches `/robots.txt` and nothing else. That file is published for
 * exactly this purpose, so running it is not scraping and does not require the
 * `SCRAPE_*` flags to be on.
 *
 * Run it **before** enabling any store, and again periodically: a store can
 * tighten its rules at any time, and "we checked once in 2026" is not a
 * defence. A `DISALLOWED` here means the store has said no in the most
 * machine-readable way available — `SCRAPE_<STORE>=1` will not override it,
 * by design.
 *
 * Note that robots.txt permission is necessary but **not sufficient**: the
 * store's Terms of Service are a separate agreement, and they are what
 * `README.md` says needs legal review.
 */
import { canFetch } from "../src/lib/scrape/robots.ts";
import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import type { StoreId } from "../src/lib/types.ts";

const SAMPLE_QUERY = "iphone 16 pro";

function buildUrl(template: string, query: string): string {
  const slug = query.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
  return template
    .replaceAll("{query}", encodeURIComponent(query))
    .replaceAll("{querySlug}", slug);
}

const results: Array<{ store: string; verdict: string; detail: string }> = [];

for (const storeId of Object.keys(STORE_SCRAPE_CONFIG) as StoreId[]) {
  const config = STORE_SCRAPE_CONFIG[storeId];
  // Check the host we would actually call — a JSON store's search API may
  // live on a different domain than its storefront.
  const url = config.jsonSearch
    ? config.jsonSearch.url.replaceAll("{query}", encodeURIComponent(SAMPLE_QUERY))
    : buildUrl(config.searchUrl, SAMPLE_QUERY);

  try {
    const decision = await canFetch(storeId, url);
    results.push({
      store: storeId,
      // UNKNOWN and DISALLOWED both block, but only DISALLOWED is the store
      // actually saying no — UNKNOWN is usually a timeout worth retrying.
      verdict: decision.allowed ? "ALLOWED" : decision.unknown ? "UNKNOWN" : "DISALLOWED",
      detail: [
        decision.reason ?? "",
        decision.crawlDelaySeconds !== undefined
          ? `crawl-delay: ${decision.crawlDelaySeconds}s`
          : "",
      ]
        .filter(Boolean)
        .join(" · "),
    });
  } catch (error) {
    results.push({
      store: storeId,
      verdict: "ERROR",
      detail: error instanceof Error ? error.message : String(error),
    });
  }
}

console.log(`\nrobots.txt check — path sampled: search for "${SAMPLE_QUERY}"\n`);
for (const { store, verdict, detail } of results) {
  const mark = verdict === "ALLOWED" ? "✓" : verdict === "DISALLOWED" ? "✗" : "!";
  console.log(`  ${mark} ${store.padEnd(12)} ${verdict.padEnd(11)} ${detail}`);
}

if (results.some((result) => result.verdict === "UNKNOWN" || result.verdict === "ERROR")) {
  console.log(
    "\nUNKNOWN/ERROR means robots.txt could not be fetched, not that the store" +
      "\nrefused. The scraper blocks these by default; re-run to confirm.",
  );
}

console.log(
  "\nrobots.txt is only the first gate. Each store's Terms of Service is a" +
    "\nseparate agreement and needs its own review before you enable scraping.\n",
);
