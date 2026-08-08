/**
 * What the two starved guards are worth on the AI path.
 *
 *   npm run diag:guards            # contacts nothing; reads tmp/captures only
 *
 * An ephemeral (AI-generated) product is a catalogue product minus two things:
 * `basePrice`, which `explainPriceSanity` needs as a reference, and
 * `baseModel`, the one token a store's title must state. Everything else — the
 * matcher, the tier floor, the reference-free outlier guard, confidence — is
 * identical. So the AI path's structural gap is measurable *without generating
 * a single name*: run every catalogue product against every captured page
 * twice, once as itself and once with those two fields removed, and diff.
 *
 * 733 products × 62 captures is a far larger sample than any set of generated
 * names, and every row is a real store title. The counterfactual is exact
 * rather than a proxy: the "ephemeral" run passes literally what
 * `/api/ai-prices` passes.
 *
 * Each differing cell is attributed to the guard that caused it by restoring
 * one field at a time, and the row the ephemeral run picked is looked up in
 * `real-corpus-truth.tsv` — the human classification, never the matcher's own
 * verdict.
 */
import { readFileSync, readdirSync } from "node:fs";

import { PRODUCTS } from "../src/lib/products.ts";
import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import type { RawCandidate, StoreScrapeConfig } from "../src/lib/scrape/storeSelectors.ts";
import { explainSelection, htmlCandidateRows } from "../src/lib/scrape/priceFetcher.ts";
import { normalize } from "../src/lib/search.ts";
import { modelToken } from "../src/lib/ai/validate.ts";
import type { StoreId } from "../src/lib/types.ts";

const STORES: StoreId[] = ["amazon", "jarir", "noon", "extra"];

/** The production row cap per store — the same one `diag:selection` uses. */
const PRODUCTION_LIMIT: Record<StoreId, number> = {
  amazon: 12,
  jarir: 50,
  noon: Number.POSITIVE_INFINITY,
  extra: 50,
  aliexpress: Number.POSITIVE_INFINITY,
};

function rowsFrom(file: string, config: StoreScrapeConfig, limit: number): RawCandidate[] {
  const raw = readFileSync(file, "utf8");
  if (config.jsonSearch) return config.jsonSearch.extract(JSON.parse(raw)).slice(0, limit);
  if (config.extractFromHtml) return config.extractFromHtml(raw).slice(0, limit);
  return htmlCandidateRows(raw, config, limit);
}

const captures: Array<{ file: string; storeId: StoreId; rows: RawCandidate[] }> = [];
try {
  for (const name of readdirSync("tmp/captures")) {
    if (!/\.(html|json)$/.test(name)) continue;
    const storeId = STORES.find((s) => name.startsWith(s));
    if (!storeId) continue;
    const config = STORE_SCRAPE_CONFIG[storeId];
    const cap = PRODUCTION_LIMIT[storeId];
    const rows = rowsFrom(`tmp/captures/${name}`, config, cap === Infinity ? 200 : cap);
    if (rows.length > 0) captures.push({ file: name, storeId, rows });
  }
} catch {
  /* no captures on this machine */
}

/** Hand-classified verdicts, exactly as `corpus:real` reads them. */
const truth = new Map<string, "accept" | "reject">();
try {
  for (const line of readFileSync("scripts/real-corpus-truth.tsv", "utf8").split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const [id, store, key, verdict] = line.split("\t");
    if (verdict === "accept" || verdict === "reject") truth.set(`${id}\t${store}\t${key}`, verdict);
  }
} catch {
  /* no truth file */
}
const classify = (id: string, store: string, title: string) =>
  truth.get(`${id}\t${store}\t${normalize(title)}`) ?? "unclassified";

console.log(`# captures: ${captures.length}  products: ${PRODUCTS.length}`);
console.log("# catalogue run passes (basePrice, baseModel); ephemeral run passes (undefined, undefined)\n");

interface Diff {
  id: string;
  store: StoreId;
  product: string;
  catalogue: string | null;
  ephemeral: string;
  price: number;
  guard: "base-model" | "price-sanity" | "both";
  verdict: string;
}

const diffs: Diff[] = [];
let cells = 0;
let cataloguePriced = 0;
let ephemeralPriced = 0;
let derivedPriced = 0;
let closedByDerived = 0;
const lostVsCatalogue: string[] = [];

for (const capture of captures) {
  const config = STORE_SCRAPE_CONFIG[capture.storeId];
  for (const product of PRODUCTS) {
    cells += 1;
    const asCatalogue = explainSelection(
      capture.rows,
      config,
      product.name,
      product.basePrice,
      product.baseModel,
      product.category,
    );
    // Exactly what /api/ai-prices passes: category only.
    const asEphemeral = explainSelection(
      capture.rows,
      config,
      product.name,
      undefined,
      undefined,
      product.category,
    );
    // The proposed fix: the same ephemeral call, plus a token derived from the
    // name itself. No reference price — that half stays starved.
    const derived = modelToken(product.name);
    const asDerived = explainSelection(
      capture.rows,
      config,
      product.name,
      undefined,
      derived,
      product.category,
    );
    if (asCatalogue.chosen) cataloguePriced += 1;
    if (asEphemeral.chosen) ephemeralPriced += 1;
    if (asDerived.chosen) derivedPriced += 1;
    // Does the derived token cost a cell the catalogue run itself priced? This
    // is the only direction that can make things worse, so it is counted
    // whether or not the cell diverged.
    if (asCatalogue.chosen && asDerived.chosen?.name !== asCatalogue.chosen.name) {
      lostVsCatalogue.push(
        `${product.name}\t${capture.storeId}\t${derived ?? "(no token)"}\t${asCatalogue.chosen.name}`,
      );
    }
    if (!asEphemeral.chosen) continue;
    if (asCatalogue.chosen?.name === asEphemeral.chosen.name) continue;
    if (asDerived.chosen?.name !== asEphemeral.chosen.name) closedByDerived += 1;

    // Which of the two fields alone reproduces the catalogue verdict?
    const withModel = explainSelection(
      capture.rows,
      config,
      product.name,
      undefined,
      product.baseModel,
      product.category,
    );
    const withRef = explainSelection(
      capture.rows,
      config,
      product.name,
      product.basePrice,
      undefined,
      product.category,
    );
    const modelFixes = withModel.chosen?.name !== asEphemeral.chosen.name;
    const refFixes = withRef.chosen?.name !== asEphemeral.chosen.name;

    diffs.push({
      id: product.id,
      store: capture.storeId,
      product: product.name,
      catalogue: asCatalogue.chosen?.name ?? null,
      ephemeral: asEphemeral.chosen.name,
      price: asEphemeral.chosen.price,
      guard: modelFixes && refFixes ? "both" : modelFixes ? "base-model" : "price-sanity",
      verdict: classify(product.id, capture.storeId, asEphemeral.chosen.name),
    });
  }
}

console.log("=".repeat(96));
console.log(
  `CELLS  ${cells} (product × capture)  ·  catalogue priced ${cataloguePriced}  ·  ephemeral priced ${ephemeralPriced}`,
);
console.log(
  `DERIVED   ${derivedPriced} priced with a derived required token  ·  closes ${closedByDerived} of the diverged cells` +
    `  ·  cells lost vs the catalogue run: ${lostVsCatalogue.length}`,
);
for (const line of lostVsCatalogue.slice(0, 20)) console.log(`   LOST  ${line}`);
console.log(
  `DIVERGED  ${diffs.length} cells where the ephemeral run picked a row the catalogue run did not` +
    ` (${((100 * diffs.length) / Math.max(1, cataloguePriced)).toFixed(2)}% of priced cells)\n`,
);

const by = <K extends keyof Diff>(field: K) => {
  const counts = new Map<string, number>();
  for (const d of diffs) counts.set(String(d[field]), (counts.get(String(d[field])) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1]);
};
console.log("by guard:   " + by("guard").map(([k, n]) => `${k} ${n}`).join(" · "));
console.log("by verdict: " + by("verdict").map(([k, n]) => `${k} ${n}`).join(" · "));
console.log("by store:   " + by("store").map(([k, n]) => `${k} ${n}`).join(" · "));

// Distinct rows, because one wrong row on a 50-row page is met by many products
// and a raw cell count is dominated by page size — the ranking lesson CLAUDE.md
// records for `audit:vocab`.
const distinctRows = new Set(diffs.map((d) => `${d.store}|${d.ephemeral}`));
const distinctProducts = new Set(diffs.map((d) => d.id));
console.log(
  `distinct: ${distinctRows.size} rows · ${distinctProducts.size} products\n`,
);

const show = Number(process.env.SHOW ?? 40);
console.log(`showing ${Math.min(show, diffs.length)} of ${diffs.length}\n`);
console.log(["product", "store", "guard", "truth", "price", "ephemeral picked", "catalogue picked"].join("\t"));
for (const d of diffs.slice(0, show)) {
  console.log(
    [d.product, d.store, d.guard, d.verdict, d.price, d.ephemeral, d.catalogue ?? "(none)"].join("\t"),
  );
}
