import { loadEnvLocal } from "./env-local.ts";
/**
 * The real-cell corpus: every cached (product × store) price, with the store's
 * own title, read in one MGET.
 *
 *   CACHE_BACKEND=redis npm run --silent census:cells > cells.tsv
 *
 * The generated corpus (`corpus:matcher`) writes titles as `${name} Midnight
 * Black` — no commas, no third-party sellers, no bundles — so two whole defect
 * classes are structurally invisible to it. The price cache is the counterweight:
 * every entry stores `ScrapedOffer.name`, which makes the cached cells a corpus
 * of *real* query/title pairs, free of any store request.
 *
 * Prints one row per cached cell, and re-runs the matcher against the stored
 * title so a rule change shows up as a verdict change. Rows are classified by
 * hand — this tool cannot know which are wrong — so the workflow is:
 *
 *   census > before.tsv, change the matcher, census > after.tsv, diff.
 *
 * Negative results are not cached (`NEGATIVE_TTL_MS` = 30 min), so an *empty*
 * cell is "never fetched" far more often than "fetched and rejected". Coverage
 * cannot be read off this.
 */
import { readFileSync } from "node:fs";
import { PRODUCTS } from "../src/lib/products.ts";
import { readManyPrices } from "../src/lib/scrape/priceCache.ts";
import { capacityPasses, scoreMatch } from "../src/lib/scrape/priceFetcher.ts";

// Plain `node` does not read `.env.local`; the price cache key is prefixed by
// PRICE_CACHE_KEY_PREFIX, so without this the cache reads as empty. See env-local.ts.
loadEnvLocal();

/**
 * Hand-classified ground truth, so "wrong-match rate" is measured against a
 * human's reading of the title rather than against the matcher's own verdict —
 * which would calibrate the measurement on the defect.
 */
const truth = new Map<string, string>();
for (const line of readFileSync("scripts/cell-truth.tsv", "utf8").split(/\r?\n/)) {
  if (!line.trim() || line.startsWith("#")) continue;
  const [id, store, verdict] = line.split("\t");
  truth.set(`${id}|${store}`, verdict);
}

/** AliExpress is excluded: its lane is off and its cells are stale by design. */
const STORES = ["amazon", "jarir", "noon"] as const;

const pairs = PRODUCTS.flatMap((p) => STORES.map((storeId) => ({ storeId, query: p.name })));
const hits = await readManyPrices(pairs);

const byProduct = new Map(PRODUCTS.map((p) => [p.name, p]));
let cached = 0;
let negative = 0;

/** truth × matcher verdict, the four-way table the whole exercise turns on. */
const tally = { shownWrong: 0, shownRight: 0, shownVariant: 0, heldWrong: 0, heldRight: 0, heldVariant: 0 };

console.log(["product", "store", "truth", "price", "ratio", "verdict", "rule", "title"].join("\t"));
for (const [index, hit] of hits.entries()) {
  if (!hit) continue;
  // A cached *negative* — fetched, nothing matched. Short-lived by design.
  if (!hit.entry.offer) {
    negative += 1;
    continue;
  }
  cached += 1;
  const { storeId, query } = pairs[index];
  const product = byProduct.get(query)!;
  const offer = hit.entry.offer;
  /**
   * The pass the *category* now permits, not the one this entry was cached
   * under. A components cell stored with `exactVariant: false` could no longer
   * be produced — `capacityPasses` withholds the relaxed pass there — so
   * re-matching it as relaxed would report a cell the pipeline cannot create.
   */
  const relaxable = capacityPasses(product.category).includes(false);
  const result = scoreMatch(query, offer.name, { requireCapacity: relaxable ? offer.exactVariant !== false : true, baseModel: product.baseModel });
  const verdict = truth.get(`${product.id}|${storeId}`) ?? "right";
  const bucket = (result.reject ? "held" : "shown") + verdict[0].toUpperCase() + verdict.slice(1);
  tally[bucket as keyof typeof tally] += 1;
  console.log(
    [
      product.id,
      storeId,
      verdict,
      offer.price.toFixed(2),
      (offer.price / product.basePrice).toFixed(3),
      result.reject ? "reject" : "accept",
      result.reject ? result.reject.split(":")[0] : "match",
      offer.name.replace(/\s+/g, " ").trim(),
    ].join("\t"),
  );
}

const shown = tally.shownWrong + tally.shownRight + tally.shownVariant;
const wrong = tally.shownWrong + tally.heldWrong;
const pct = (n: number, d: number) => (d === 0 ? "—" : `${((n / d) * 100).toFixed(1)}%`);

console.log(
  `# cells=${cached} negative=${negative} of ${pairs.length} probed ` +
    `(${PRODUCTS.length} products × ${STORES.length} stores)`,
);
console.log(`# truth: wrong=${wrong} variant=${tally.shownVariant + tally.heldVariant} right=${cached - wrong - tally.shownVariant - tally.heldVariant}`);
console.log(`# matcher accepts ${shown}, rejects ${cached - shown}`);
console.log(`# wrong-match rate among accepted cells: ${tally.shownWrong}/${shown} = ${pct(tally.shownWrong, shown)}`);
console.log(`# cache-as-rendered wrong rate (no re-match): ${wrong}/${cached} = ${pct(wrong, cached)}`);
console.log(`# over-rejections (right cell the matcher refuses): ${tally.heldRight}`);
