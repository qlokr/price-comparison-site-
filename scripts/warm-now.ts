import { loadEnvLocal } from "./env-local.ts";

/**
 * Runs one warm cycle by hand — the thing the cron does, without a deployment.
 *
 *   npm run warm:now -- --yes            # the strip's pool, WARM_MAX_PRODUCTS
 *   WARM_MAX_PRODUCTS=24 npm run warm:now -- --yes
 *
 * **This contacts real stores.** It is the only script here that does, outside
 * `try:store` and `capture:pages`, which is why it refuses to run without
 * `--yes`. One product is one fetch per enabled store, paced by the rate
 * limiter — amazon at 9s dominates, so wall clock is roughly
 * `products × 9s` regardless of how many stores are on.
 *
 * Exists because there was no way to fill the price cache locally at all. The
 * cron route is the only caller of `runWarmCycle`, and it refuses to run
 * without `CRON_SECRET`, so on a laptop the cache could only ever be filled by
 * browsing the site product by product.
 */
loadEnvLocal();

const { runWarmCycle, warmQueryList } = await import("../src/lib/scrape/refreshJob.ts");
const { enabledScrapeStores } = await import("../src/lib/scrape/storeSelectors.ts");

const stores = enabledScrapeStores();
const budget = Number(process.env.WARM_MAX_PRODUCTS ?? 12);

console.log(`enabled stores   : ${stores.join(", ") || "(none — nothing will be fetched)"}`);
console.log(`products this run: ${budget}   (WARM_MAX_PRODUCTS)`);
console.log(`warm queries     : ${warmQueryList().length}`);
console.log(`estimated time   : ~${Math.round((budget * 9) / 6) / 10} min  (amazon paces at 9s/product)`);
console.log(`store requests   : ~${budget * stores.length}`);

if (!process.argv.includes("--yes")) {
  console.log("\nrefusing to run without --yes. This contacts real stores.");
  process.exit(1);
}
if (stores.length === 0) {
  console.log("\nno SCRAPE_* flag is set — a cycle would fetch nothing. Nothing done.");
  process.exit(1);
}

const startedAt = Date.now();
const summary = await runWarmCycle();
console.log(`\n${JSON.stringify(summary, null, 2)}`);
console.log(`wall clock: ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
console.log("\nCheck what landed:  npm run census:cells");
