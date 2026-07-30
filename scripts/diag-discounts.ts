/**
 * Every discount a captured store page actually publishes.
 *
 * Defect 1 proposes judging the price-sanity floor against a row's `wasPrice`
 * rather than its sale price. That is only safe if a store's own was-price is
 * a believable statement about the product, so the rule needs a plausibility
 * cap — and the cap has to come from observed discounts rather than a number
 * chosen by feel.
 *
 * This lists every (row with wasPrice > price) in `tmp/captures/`, deduplicated
 * by store+title+price, so the distribution can be read by hand. It is
 * deliberately **not** filtered by the matcher: filtering to rows some product
 * accepts would exclude the very rows a cap is meant to judge, and would make
 * the disputed row part of its own justification.
 *
 * Contacts no store.
 */
import { readFileSync, readdirSync } from "node:fs";

import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import type { RawCandidate, StoreScrapeConfig } from "../src/lib/scrape/storeSelectors.ts";
import { htmlCandidateRows } from "../src/lib/scrape/priceFetcher.ts";
import { parsePrice } from "../src/lib/scrape/parsePrice.ts";
import type { StoreId } from "../src/lib/types.ts";

function rowsFrom(file: string, config: StoreScrapeConfig): RawCandidate[] {
  const raw = readFileSync(file, "utf8");
  if (config.jsonSearch) return config.jsonSearch.extract(JSON.parse(raw));
  if (config.extractFromHtml) return config.extractFromHtml(raw);
  return htmlCandidateRows(raw, config, 500);
}

const num = (v: unknown): number | null =>
  typeof v === "number" ? v : typeof v === "string" ? parsePrice(v) : null;

interface Hit {
  store: StoreId;
  file: string;
  name: string;
  price: number;
  was: number;
}
const hits: Hit[] = [];
const seen = new Set<string>();
let totalRows = 0;

for (const name of readdirSync("tmp/captures")) {
  const storeId = (Object.keys(STORE_SCRAPE_CONFIG) as StoreId[]).find((s) => name.startsWith(s));
  if (!storeId) continue;
  const config = STORE_SCRAPE_CONFIG[storeId];
  const rows = rowsFrom(`tmp/captures/${name}`, config);
  totalRows += rows.length;
  for (const row of rows) {
    const price = num(row.price);
    const was = num(row.wasPrice);
    if (price === null || was === null || !(was > price) || price <= 0) continue;
    const key = `${storeId}|${row.name}|${price}`;
    if (seen.has(key)) continue;
    seen.add(key);
    hits.push({ store: storeId, file: name, name: row.name, price, was });
  }
}

hits.sort((a, b) => b.price / b.was - a.price / a.was);

console.log(`Discounted rows across tmp/captures — showing ${hits.length} of ${hits.length}`);
console.log(`(scanned ${totalRows} rows total; a row counts once per store+title+price)\n`);
console.log(`  store    off%   ratio    price       was   title`);
for (const h of hits) {
  const off = (1 - h.price / h.was) * 100;
  console.log(
    `  ${h.store.padEnd(7)} ${off.toFixed(0).padStart(3)}%  ${(h.price / h.was).toFixed(3)}  ` +
      `${h.price.toFixed(2).padStart(8)}  ${h.was.toFixed(2).padStart(8)}   ${h.name.slice(0, 78)}`,
  );
}

const offs = hits.map((h) => 1 - h.price / h.was).sort((a, b) => a - b);
const q = (p: number) => offs[Math.min(offs.length - 1, Math.floor(offs.length * p))];
console.log(
  `\n  n=${offs.length}  median ${(q(0.5) * 100).toFixed(0)}%  p90 ${(q(0.9) * 100).toFixed(0)}%  ` +
    `max ${(Math.max(...offs) * 100).toFixed(0)}%`,
);

// The same distribution with every eXtra row removed — the disputed row is an
// eXtra one, so this is the half of the sample that cannot be circular.
const indep = hits.filter((h) => h.store !== "extra").map((h) => 1 - h.price / h.was);
indep.sort((a, b) => a - b);
console.log(
  `  excluding eXtra: n=${indep.length}  ` +
    `median ${(indep[Math.floor(indep.length / 2)] * 100).toFixed(0)}%  ` +
    `max ${(Math.max(...indep) * 100).toFixed(0)}%`,
);

// Per store, because a was-price convention is a store's, not the market's.
console.log("\n  per store:");
for (const store of new Set(hits.map((h) => h.store))) {
  const xs = hits.filter((h) => h.store === store).map((h) => 1 - h.price / h.was);
  console.log(
    `    ${store.padEnd(7)} n=${String(xs.length).padStart(2)}  max ${(Math.max(...xs) * 100).toFixed(0)}%`,
  );
}
