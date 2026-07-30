/**
 * Phase 0: why a cheaper correct row was passed over, and why a stocked product
 * shows no price — measured as a population, not as anecdotes.
 *
 *   npm run --silent diag:selection > tmp/j1/phase0.txt
 *
 * Input is captured store pages only: no store is contacted. A page is a real
 * multi-row corpus — noon returns 50 `plp-product-box` blocks for a broad query
 * — so one capture answers hundreds of catalogue queries, and every row on it
 * genuinely was on that store's shelf at capture time.
 *
 * The generated corpus (`corpus:matcher`) cannot see any of this: it prints one
 * title per product, so "two rows for the same product at different prices" is
 * structurally absent from it. That is the whole class Symptom B lives in.
 *
 * Prints "showing N of M" everywhere. Truncated output has misled three
 * diagnoses in this project.
 */
import { readFileSync, readdirSync } from "node:fs";
import { PRODUCTS } from "../src/lib/products.ts";
import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import type { RawCandidate, StoreScrapeConfig } from "../src/lib/scrape/storeSelectors.ts";
import { explainSelection, htmlCandidateRows } from "../src/lib/scrape/priceFetcher.ts";
import type { StoreId } from "../src/lib/types.ts";

/** Captured pages, discovered by filename so a new capture needs no edit. */
interface Capture {
  file: string;
  storeId: StoreId;
  rows: RawCandidate[];
}

const STORES: StoreId[] = ["amazon", "jarir", "noon", "extra"];

/**
 * Rows off a capture, by whichever path the app itself would take for that
 * store — `jsonSearch` for Jarir, `extractFromHtml` for noon, markup for
 * Amazon. A diagnostic that parses differently from the app measures the
 * diagnostic; that has cost this project two investigations.
 *
 * `limit` is deliberately generous here and *not* the production cap: Phase 0d
 * asks whether a correct row sits beyond the cap, which cannot be answered by a
 * tool that also stops at it. Rows past the production cap are flagged, never
 * silently mixed in.
 */
function rowsFrom(file: string, config: StoreScrapeConfig, limit: number): RawCandidate[] {
  const raw = readFileSync(file, "utf8");
  if (config.jsonSearch) return config.jsonSearch.extract(JSON.parse(raw)).slice(0, limit);
  if (config.extractFromHtml) return config.extractFromHtml(raw).slice(0, limit);
  return htmlCandidateRows(raw, config, limit);
}

/**
 * Only `tmp/captures`. `try:store` overwrites `tmp/<store>-search.html` on every
 * run, so reading `tmp` directly counts whichever probe happened to be last —
 * and counts it twice once it has also been copied here under a real name.
 */
const CAPTURE_DIRS = ["tmp/captures"];
const captures: Capture[] = [];
for (const dir of CAPTURE_DIRS) {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    continue;
  }
  for (const name of names) {
    if (!/\.(html|json)$/.test(name)) continue;
    const storeId = STORES.find((s) => name.startsWith(s));
    if (!storeId) continue;
    const config = STORE_SCRAPE_CONFIG[storeId];
    const rows = rowsFrom(`${dir}/${name}`, config, 200);
    if (rows.length > 0) captures.push({ file: `${dir}/${name}`, storeId, rows });
  }
}

/** The production row cap per store, for Phase 0d. */
const PRODUCTION_LIMIT: Record<StoreId, number> = {
  amazon: 12,
  jarir: 50,
  noon: Number.POSITIVE_INFINITY,
  extra: 50,
  aliexpress: Number.POSITIVE_INFINITY,
};

console.log("=".repeat(96));
console.log("CAPTURES");
console.log("=".repeat(96));
for (const c of captures) {
  const cap = PRODUCTION_LIMIT[c.storeId];
  console.log(
    `  ${c.file.padEnd(34)} store=${c.storeId.padEnd(7)} rows=${String(c.rows.length).padStart(3)}` +
      `  production cap=${cap === Number.POSITIVE_INFINITY ? "none" : cap}` +
      `  beyond cap=${Math.max(0, c.rows.length - cap)}`,
  );
}
if (captures.length === 0) {
  console.log("  (none — nothing to measure)");
  process.exit(0);
}

interface Finding {
  pid: string;
  store: StoreId;
  file: string;
  chosenPrice: number;
  chosenScore: number;
  chosenName: string;
  cheaperPrice: number;
  cheaperScore: number;
  cheaperName: string;
  tierFloor: number;
  pass: string;
}

const tierLosses: Finding[] = [];
/** Rejections of a row cheaper than the winner, grouped by rule (Phase 0b). */
const cheaperRejects = new Map<string, Array<{ pid: string; store: StoreId; price: number; chosen: number; name: string }>>();
/** Every rejecting rule, by how many products it blocks entirely (Phase 0c). */
const blockingRules = new Map<string, Set<string>>();
/** Products with rows on a page but no accepted row anywhere (Phase 0c class 1). */
const allRejected: Array<{ pid: string; store: StoreId; rows: number; rules: string[] }> = [];
/** Correct rows sitting past the production cap (Phase 0d). */
const beyondCap: Array<{ pid: string; store: StoreId; index: number; price: number; name: string }> = [];

let probed = 0;
let withCandidates = 0;
let selected = 0;
let multiAccepted = 0;

for (const capture of captures) {
  const config = STORE_SCRAPE_CONFIG[capture.storeId];
  const cap = PRODUCTION_LIMIT[capture.storeId];
  const inCap = capture.rows.slice(0, cap === Number.POSITIVE_INFINITY ? undefined : cap);

  for (const product of PRODUCTS) {
    probed += 1;
    const trace = explainSelection(
      inCap,
      config,
      product.name,
      product.basePrice,
      product.baseModel,
      product.category,
    );

    const accepted = trace.verdicts.filter((v) => v.reject === null && v.price !== null);
    // A page that contains nothing resembling the product is silence, not a
    // defect — every capture is a page for some *other* query. Only rows that
    // got past the required token are evidence about this product at all.
    const nearMisses = trace.verdicts.filter((v) => !/^base-model|^low-score|^empty name/.test(v.reject ?? ""));
    if (nearMisses.length === 0) continue;
    withCandidates += 1;

    if (trace.chosen) {
      selected += 1;
      if (accepted.length > 1) multiAccepted += 1;

      const buyable = accepted.filter((v) => v.inStock);
      const pool = buyable.length > 0 ? buyable : accepted;
      const cheapest = pool.reduce((a, b) => (b.price! < a.price! ? b : a));

      if (cheapest.price! < trace.chosen.price - 0.01) {
        tierLosses.push({
          pid: product.id,
          store: capture.storeId,
          file: capture.file,
          chosenPrice: trace.chosen.price,
          chosenScore: pool.find((v) => v.name === trace.chosen!.name)?.score ?? 0,
          chosenName: trace.chosen.name,
          cheaperPrice: cheapest.price!,
          cheaperScore: cheapest.score,
          cheaperName: cheapest.name,
          tierFloor: trace.tierFloor ?? 0,
          pass: trace.pass,
        });
      }

      for (const v of trace.verdicts) {
        if (v.reject && v.price !== null && v.price < trace.chosen.price) {
          const rule = v.reject.split(":")[0];
          if (!cheaperRejects.has(rule)) cheaperRejects.set(rule, []);
          cheaperRejects.get(rule)!.push({
            pid: product.id,
            store: capture.storeId,
            price: v.price,
            chosen: trace.chosen.price,
            name: v.name,
          });
        }
      }
    } else {
      const rules = [...new Set(nearMisses.map((v) => (v.reject ?? "?").split(":")[0]))];
      allRejected.push({ pid: product.id, store: capture.storeId, rows: nearMisses.length, rules });
      for (const rule of rules) {
        if (!blockingRules.has(rule)) blockingRules.set(rule, new Set());
        blockingRules.get(rule)!.add(product.id);
      }
    }

    // Phase 0d: does the product's own row sit past the production cap?
    if (cap !== Number.POSITIVE_INFINITY && capture.rows.length > cap) {
      const beyond = explainSelection(
        capture.rows.slice(cap),
        config,
        product.name,
        product.basePrice,
        product.baseModel,
        product.category,
      );
      if (beyond.chosen && !trace.chosen) {
        const index = capture.rows.findIndex((r) => r.name === beyond.chosen!.name);
        beyondCap.push({
          pid: product.id,
          store: capture.storeId,
          index,
          price: beyond.chosen.price,
          name: beyond.chosen.name,
        });
      }
    }
  }
}

const show = <T,>(label: string, all: T[], n: number, fmt: (t: T) => string) => {
  console.log(`\n${"=".repeat(96)}\n${label}\n${"=".repeat(96)}`);
  console.log(`showing ${Math.min(n, all.length)} of ${all.length}`);
  for (const item of all.slice(0, n)) console.log(fmt(item));
};

console.log(
  `\nprobed ${probed} (product × capture) pairs; ${withCandidates} had a row that got past the ` +
    `required token; ${selected} produced a price; ${multiAccepted} had more than one accepted row.`,
);

show(
  "0a — SYMPTOM B: a row every rule accepts, cheaper than the row selected",
  tierLosses.sort((a, b) => b.chosenPrice - b.cheaperPrice - (a.chosenPrice - a.cheaperPrice)),
  40,
  (f) =>
    `  ${f.pid} @ ${f.store} (${f.pass} pass, tier floor ${f.tierFloor.toFixed(3)})\n` +
    `      shown   ${f.chosenPrice.toFixed(2).padStart(9)}  score ${f.chosenScore.toFixed(3)}  ${f.chosenName.slice(0, 78)}\n` +
    `      cheaper ${f.cheaperPrice.toFixed(2).padStart(9)}  score ${f.cheaperScore.toFixed(3)}  ${f.cheaperName.slice(0, 78)}\n` +
    `      separated by: ${f.cheaperScore < f.tierFloor ? "TIER (score below floor)" : "nothing — same tier, price already won"}`,
);
console.log(
  `\n  products affected: ${new Set(tierLosses.map((f) => f.pid)).size}` +
    `  of ${new Set(
      captures.flatMap(() => []),
    ).size + multiAccepted} multi-accepted (product × capture) pairs`,
);
const byTier = tierLosses.filter((f) => f.cheaperScore < f.tierFloor);
console.log(`  attributable to the tier boundary: ${byTier.length} of ${tierLosses.length}`);

show(
  "0b — SYMPTOM B, second candidate: a cheaper row REJECTED, by rule",
  [...cheaperRejects.entries()].sort((a, b) => b[1].length - a[1].length),
  12,
  ([rule, hits]) => {
    const products = new Set(hits.map((h) => h.pid)).size;
    const sample = hits[0];
    return (
      `  ${rule.padEnd(22)} rows=${String(hits.length).padStart(4)}  products=${String(products).padStart(3)}\n` +
      `      e.g. ${sample.pid} @ ${sample.store}: ${sample.price.toFixed(2)} rejected, ${sample.chosen.toFixed(2)} shown\n` +
      `           ${sample.name.slice(0, 84)}`
    );
  },
);

show(
  "0c — SYMPTOM A class (1): rows returned, ALL rejected — rules by products blocked",
  [...blockingRules.entries()].sort((a, b) => b[1].size - a[1].size),
  20,
  ([rule, pids]) => `  ${rule.padEnd(24)} products=${String(pids.size).padStart(4)}   e.g. ${[...pids].slice(0, 3).join(", ")}`,
);
console.log(`\n  (product × capture) pairs with rows but no price: ${allRejected.length}`);

show(
  // Deliberately not "a correct row": the tool cannot know that, and saying so
  // would invite the conclusion that raising the cap is free. Every hit here
  // needs reading — on the captures in hand all three are a `Fit Pro` earbud
  // answering a phone query, which is a *coverage* defect the cap is masking.
  "0d — a row that WOULD have won beyond the production cap (hand-read each)",
  beyondCap,
  20,
  (b) => `  ${b.pid} @ ${b.store}: row ${b.index + 1} at ${b.price.toFixed(2)} — ${b.name.slice(0, 76)}`,
);
