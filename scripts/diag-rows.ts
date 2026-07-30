/**
 * Every row of a captured store page, with the production verdict for one
 * catalogue product — the per-row view `try:store` does not print.
 *
 *   npm run --silent diag:rows -- tmp/captures/extra-iphone-16.json iphone-16-128
 *   npm run --silent diag:rows -- tmp/captures/extra-cloud3.json hyperx-cloud-iii-wireless
 *
 * `try:store` prints all rows **only when nothing is accepted**; on a successful
 * probe it prints the winner alone. That is the wrong shape for calibration: the
 * question is never "what won", it is "what else was there, what did it cost,
 * and which named rule rejected it". This runs the same `explainSelection` the
 * fetcher uses, so the verdicts are the app's and not a second implementation.
 *
 * Contacts no store. Always prints "showing N of M".
 */
import { readFileSync } from "node:fs";

import { PRODUCTS } from "../src/lib/products.ts";
import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import type { RawCandidate, StoreScrapeConfig } from "../src/lib/scrape/storeSelectors.ts";
import { capacityPasses, explainSelection, htmlCandidateRows } from "../src/lib/scrape/priceFetcher.ts";
import type { StoreId } from "../src/lib/types.ts";

const [file, productId, ...rest] = process.argv.slice(2);
if (!file || !productId) {
  console.error("usage: diag:rows -- <capture file> <product-id> [more-product-ids…]");
  process.exit(1);
}

const storeId = (Object.keys(STORE_SCRAPE_CONFIG) as StoreId[]).find((s) =>
  file.replace(/\\/g, "/").split("/").pop()!.startsWith(s),
);
if (!storeId) {
  console.error(`cannot tell which store ${file} came from — name it <store>-<slug>.<ext>`);
  process.exit(1);
}

/** Whichever path the app itself takes for this store — never a second parser. */
function rowsFrom(config: StoreScrapeConfig): RawCandidate[] {
  const raw = readFileSync(file, "utf8");
  if (config.jsonSearch) return config.jsonSearch.extract(JSON.parse(raw));
  if (config.extractFromHtml) return config.extractFromHtml(raw);
  return htmlCandidateRows(raw, config, 500);
}

const config = STORE_SCRAPE_CONFIG[storeId];
const rows = rowsFrom(config);

for (const id of [productId, ...rest]) {
  const product = PRODUCTS.find((p) => p.id === id);
  if (!product) {
    console.log(`\n!! no catalogue product with id "${id}"`);
    continue;
  }

  console.log("=".repeat(110));
  console.log(`${storeId} · ${file}`);
  console.log(
    `query : ${product.name}  ·  base ${product.basePrice} SAR  ·  ` +
      `baseModel=${product.baseModel || "(none)"}  ·  category=${product.category}`,
  );

  // Both passes, in the order the fetcher runs them: exact configuration first,
  // then the relaxed one where the category permits it.
  for (const requireCapacity of capacityPasses(product.category)) {
    const trace = explainSelection(
      rows,
      config,
      product.name,
      product.basePrice,
      product.baseModel,
      product.category,
    );
    const accepted = trace.verdicts.filter((v) => !v.reject);
    console.log(
      `\npass=${requireCapacity ? "exact" : "relaxed"}  ` +
        `showing ${trace.verdicts.length} of ${rows.length} rows  ` +
        `accepted=${accepted.length}  tierFloor=${trace.tierFloor ?? "—"}  ` +
        `chosen=${trace.chosen ? `${trace.chosen.price} SAR` : "(none)"}`,
    );
    for (const [index, v] of trace.verdicts.entries()) {
      const mark = trace.chosen && v.name === trace.chosen.name ? "→" : v.reject ? " " : "·";
      console.log(
        `  ${mark} ${String(index + 1).padStart(2)}. ` +
          `${v.price === null ? "     —" : String(v.price).padStart(6)}  ` +
          `score=${v.score.toFixed(3)}  ` +
          `${(v.reject ?? "ACCEPT").padEnd(46)} ${v.name.replace(/\s+/g, " ").slice(0, 96)}`,
      );
    }
    // `explainSelection` runs both passes internally, so a second call would
    // print the same trace twice. One call, reported once.
    break;
  }
}
