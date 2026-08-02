/**
 * Blast radius for the two rules this calibration is considering, measured over
 * every real row we hold: the 15 captured store pages **and** the cached cells.
 *
 *   npm run --silent diag:calibrate
 *   CACHE_BACKEND=redis … npm run --silent diag:calibrate   # includes the cells
 *
 * Answers three questions, none of which can be answered from one anecdote:
 *
 *  1. **connectivity** — how many catalogue products state an axis at all, and
 *     how many real listing titles state *both* (which makes the rule silent).
 *  2. **category price floors** — how many rows each floor rejects, and how many
 *     of those rows the matcher would otherwise have accepted, i.e. how many
 *     offers the floor is actually the sole reason for losing.
 *  3. **wasPrice** — for each floor rejection, whether the listing publishes a
 *     pre-discount price, and what discount it implies. That is the input to
 *     "compare the floor against the wasPrice", so it is measured before the
 *     idea is judged.
 *
 * Contacts no store. Prints "showing N of M" for every population.
 */
import { readFileSync, readdirSync } from "node:fs";

import { PRODUCTS } from "../src/lib/products.ts";
import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import type { RawCandidate, StoreScrapeConfig } from "../src/lib/scrape/storeSelectors.ts";
import { explainPriceSanity, htmlCandidateRows, scoreMatch, trustsBrandField } from "../src/lib/scrape/priceFetcher.ts";
import { connectivityAxis } from "../src/lib/scrape/tokenVariants.ts";
import type { StoreId } from "../src/lib/types.ts";

const STORES: StoreId[] = ["amazon", "jarir", "noon", "extra"];

function rowsFrom(file: string, config: StoreScrapeConfig): RawCandidate[] {
  const raw = readFileSync(file, "utf8");
  if (config.jsonSearch) return config.jsonSearch.extract(JSON.parse(raw));
  if (config.extractFromHtml) return config.extractFromHtml(raw);
  return htmlCandidateRows(raw, config, 500);
}

interface Capture {
  file: string;
  storeId: StoreId;
  rows: RawCandidate[];
}
const captures: Capture[] = [];
for (const name of readdirSync("tmp/captures")) {
  if (!/\.(html|json)$/.test(name)) continue;
  const storeId = STORES.find((s) => name.startsWith(s));
  if (!storeId) continue;
  const rows = rowsFrom(`tmp/captures/${name}`, STORE_SCRAPE_CONFIG[storeId]);
  if (rows.length > 0) captures.push({ file: name, storeId, rows });
}

console.log("=".repeat(100));
console.log(`CAPTURES: showing ${captures.length} of ${readdirSync("tmp/captures").length} files`);
for (const c of captures) console.log(`  ${c.file.padEnd(34)} ${c.storeId.padEnd(7)} rows=${c.rows.length}`);

// ---------------------------------------------------------------- 1. connectivity
console.log("\n" + "=".repeat(100));
console.log("1. CONNECTIVITY — how many products state an axis, how many titles state both");

const withAxis = PRODUCTS.filter((p) => connectivityAxis(p.specs.connectivity ?? ""));
const axisCounts = { wired: 0, wireless: 0 };
for (const p of withAxis) axisCounts[connectivityAxis(p.specs.connectivity!)!] += 1;
console.log(
  `  catalogue: ${withAxis.length} of ${PRODUCTS.length} products state an axis ` +
    `(wireless=${axisCounts.wireless} wired=${axisCounts.wired})`,
);

/** Every distinct listing title we hold, from captures and from the cache. */
const titles: Array<{ store: StoreId; name: string }> = [];
for (const c of captures) for (const r of c.rows) titles.push({ store: c.storeId, name: r.name });

const stated = { wired: 0, wireless: 0, both: 0, neither: 0 };
const bothTitles: string[] = [];
for (const t of titles) {
  const axis = connectivityAxis(t.name);
  const mentions = /wire|bluetooth|لاسلك|سلكي|بلوتوث/i.test(t.name);
  if (axis) stated[axis] += 1;
  else if (mentions) {
    stated.both += 1;
    bothTitles.push(`${t.store}: ${t.name.replace(/\s+/g, " ").slice(0, 104)}`);
  } else stated.neither += 1;
}
console.log(
  `  captured rows: ${titles.length} total · wired=${stated.wired} wireless=${stated.wireless} ` +
    `BOTH(rule goes silent)=${stated.both} no-mention=${stated.neither}`,
);
console.log(`  showing ${bothTitles.length} of ${bothTitles.length} rows that state both axes:`);
for (const t of bothTitles) console.log(`    ${t}`);

// ------------------------------------------------------------ 2 & 3. price floors
console.log("\n" + "=".repeat(100));
console.log("2+3. CATEGORY PRICE FLOORS — rows rejected by the floor alone, and their wasPrice");

interface FloorHit {
  store: StoreId;
  category: string;
  product: string;
  price: number;
  ref: number;
  ratio: number;
  reason: string;
  wasPrice?: number;
  impliedOff?: number;
  name: string;
}
const floorHits: FloorHit[] = [];
let considered = 0;

for (const c of captures) {
  for (const product of PRODUCTS) {
    for (const row of c.rows) {
      const price = typeof row.price === "number" ? row.price : Number(row.price);
      if (!Number.isFinite(price) || price <= 0) continue;
      // Only rows the matcher otherwise accepts: a floor rejection on a row that
      // some other rule would reject anyway costs nothing and would inflate this.
      const match = scoreMatch(
        product.name,
        row.name,
        true,
        product.baseModel,
        trustsBrandField(c.storeId) ? row.brand : undefined,
      );
      if (match.reject) continue;
      considered += 1;
      // The app judges the floor against the store's own was-price where there
      // is one, so this must pass it too — a diagnostic that does not reproduce
      // the app's call measures the diagnostic.
      const rawWas = typeof row.wasPrice === "number" ? row.wasPrice : Number(row.wasPrice);
      const wasPrice = Number.isFinite(rawWas) && rawWas > price ? rawWas : undefined;
      const reason = explainPriceSanity(price, product.basePrice, product.category, wasPrice);
      if (!reason) continue;
      floorHits.push({
        store: c.storeId,
        category: product.category,
        product: product.name,
        price,
        ref: product.basePrice,
        ratio: price / product.basePrice,
        reason,
        wasPrice,
        impliedOff: wasPrice ? 1 - price / wasPrice : undefined,
        name: row.name.replace(/\s+/g, " "),
      });
    }
  }
}

console.log(
  `  considered ${considered} (product × row) pairs that pass every other rule; ` +
    `floor rejects ${floorHits.length}`,
);

const byCategory = new Map<string, FloorHit[]>();
for (const h of floorHits) byCategory.set(h.category, [...(byCategory.get(h.category) ?? []), h]);
console.log(`\n  per category (showing ${byCategory.size} of ${byCategory.size} affected):`);
for (const [category, hits] of [...byCategory].sort((a, b) => b[1].length - a[1].length)) {
  const withWas = hits.filter((h) => h.wasPrice !== undefined);
  const floor = hits[0].reason.match(/floor ([\d.]+)/)?.[1] ?? "?";
  console.log(
    `    ${category.padEnd(12)} floor=${floor.padEnd(5)} rejected=${String(hits.length).padStart(3)} ` +
      `withWasPrice=${withWas.length} ` +
      `ratios ${Math.min(...hits.map((h) => h.ratio)).toFixed(3)}–${Math.max(...hits.map((h) => h.ratio)).toFixed(3)}`,
  );
}

// ------------------------------------------------------ 4. real discount spread
/**
 * What discount a *genuine* listing actually publishes.
 *
 * This is the number a wasPrice-based floor would have to be calibrated on: if
 * real discounts and the discounts on junk listings overlap, no cap separates
 * them and the idea cannot be made safe. Measured over rows the matcher accepts
 * for some product — i.e. rows that are plausibly the product — because a
 * discount on a row we already reject says nothing about genuine pricing.
 */
console.log("\n" + "=".repeat(100));
console.log("4. REAL DISCOUNT SPREAD — implied discount on rows the matcher accepts");

const discounts = new Map<string, number[]>();
const seenRow = new Set<string>();
for (const c of captures) {
  for (const product of PRODUCTS) {
    for (const row of c.rows) {
      const price = typeof row.price === "number" ? row.price : Number(row.price);
      const was = typeof row.wasPrice === "number" ? row.wasPrice : Number(row.wasPrice);
      if (!Number.isFinite(price) || !Number.isFinite(was) || was <= price) continue;
      if (
        scoreMatch(
          product.name,
          row.name,
          true,
          product.baseModel,
          trustsBrandField(c.storeId) ? row.brand : undefined,
        ).reject
      )
        continue;
      // One row can match several products; its discount is still one fact.
      const key = `${c.storeId}|${row.name}|${price}`;
      if (seenRow.has(key)) continue;
      seenRow.add(key);
      const off = 1 - price / was;
      discounts.set(product.category, [...(discounts.get(product.category) ?? []), off]);
    }
  }
}
const all = [...discounts.values()].flat().sort((a, b) => a - b);
const q = (xs: number[], p: number) => (xs.length === 0 ? NaN : xs[Math.min(xs.length - 1, Math.floor(xs.length * p))]);
console.log(`  category      n   median     p90      max`);
for (const [category, xs] of [...discounts].sort((a, b) => b[1].length - a[1].length)) {
  const s = [...xs].sort((a, b) => a - b);
  console.log(
    `  ${category.padEnd(12)} ${String(s.length).padStart(2)}  ` +
      `${(q(s, 0.5) * 100).toFixed(0).padStart(5)}%  ${(q(s, 0.9) * 100).toFixed(0).padStart(5)}%  ` +
      `${(Math.max(...s) * 100).toFixed(0).padStart(5)}%`,
  );
}
console.log(
  `  ALL          ${String(all.length).padStart(2)}  ${(q(all, 0.5) * 100).toFixed(0).padStart(5)}%  ` +
    `${(q(all, 0.9) * 100).toFixed(0).padStart(5)}%  ${(Math.max(...all) * 100).toFixed(0).padStart(5)}%`,
);

console.log(`\n  every floor rejection, showing ${floorHits.length} of ${floorHits.length}:`);
for (const h of [...floorHits].sort((a, b) => a.ratio - b.ratio)) {
  console.log(
    `    ${h.store.padEnd(7)} ${h.ratio.toFixed(3)}x  ${String(h.price).padStart(8)}` +
      `  was=${h.wasPrice ?? "—"}` +
      `${h.impliedOff !== undefined ? ` (−${(h.impliedOff * 100).toFixed(0)}%)` : ""}` +
      `  wasRatio=${h.wasPrice ? (h.wasPrice / h.ref).toFixed(2) : "—"}`,
  );
  console.log(`            Q: ${h.product}`);
  console.log(`            L: ${h.name.slice(0, 104)}`);
}
