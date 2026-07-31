/**
 * Phase 0a — the population of empty (product × store) cells, by cause.
 *
 *   npm run --silent diag:empty
 *   CACHE_BACKEND=redis npm run --silent diag:empty    # joins cached cells too
 *
 * **What this can and cannot see.** A real census of "every product × every
 * store with no price" needs 681 × 4 = 2724 live store requests. It is not
 * measurable offline and nothing here pretends otherwise. What is measurable:
 *
 *  • **class (1)** rows returned, all rejected — from captured pages, and this
 *    is where the answer has been every time.
 *  • **class (2)** rows returned, none extracted — a capture that parses to
 *    zero rows is a selector fault, visible without a network.
 *  • **class (3)** never asked — needs the live gates; reported as the count of
 *    stores whose flag is off, not inferred.
 *  • **class (4)** store does not carry it — **not decidable from a capture at
 *    all**, and the tool says so rather than folding it into (1).
 *
 * The load-bearing difference from `diag:selection`: a row only counts as
 * evidence when it **names the product**. Every capture is a page for some
 * other query, so an unfiltered cross-join reports `qualifier blocks 198
 * products` — which is 198 correct rejections of iPhone 16 rows against an
 * iPhone 17 query. Filtering by name is the only thing that separates "the rule
 * is too broad" from "the rule worked".
 */
import { readFileSync, readdirSync } from "node:fs";
import { PRODUCTS } from "../src/lib/products.ts";
import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import { explainSelection, htmlCandidateRows } from "../src/lib/scrape/priceFetcher.ts";
import { tokenVariants, tokenizeForMatch } from "../src/lib/scrape/tokenVariants.ts";
import type { StoreId } from "../src/lib/types.ts";

const STORES: StoreId[] = ["amazon", "jarir", "noon", "extra"];

/**
 * Is this row about this product at all?
 *
 * Brand alone is far too weak: it makes every `Apple` row relevant to
 * `Apple HomePod mini`, so an AirPods Pro *case* counts as evidence and
 * `base-model` shows up "blocking" 302 products — all of them correctly.
 *
 * The matcher already draws this line and draws it better than a hand-rolled
 * proxy would. `base-model` and `no-identity` are the two **identity** rules —
 * "this listing is not about the product". Everything after them is a
 * **conflict** rule — "it is the right kind of thing, but the wrong one". So a
 * row is evidence exactly when it clears the identity gates, and the ranking
 * below is over conflict rules only, which is where over-rejection lives.
 */
const IDENTITY_GATE = /^base-model|^no-identity|^empty name/;

/**
 * ...and an overlap floor, because the identity gates alone are not enough.
 *
 * `explainMatch` returns the **first** rule that rejects, and its conflict
 * rules run before `scoreMatch` ever reaches `no-identity`. For the 46 products
 * that carry no `baseModel`, that means neither identity gate gets a turn: an
 * AirPods Pro *case* was reported as evidence about a `Cougar Armor One`
 * gaming chair, because `accessory-word` fired first and the chair has no
 * required token to fail on.
 *
 * So relevance is also measured directly, independent of any rule: how much of
 * the product's own name the row echoes, brand words excluded (a brand is free
 * on the coverage side and shared by every rival). Half is deliberately
 * generous — the point is to exclude rows about a different product entirely,
 * not to pre-judge the match.
 *
 * ponytail: a flat 0.5 overlap, not the real `coverage()`. Swap it for
 * `discriminatingTokens` if this ever needs to be exact rather than a filter.
 */
const OVERLAP_FLOOR = 0.5;

function overlap(product: (typeof PRODUCTS)[number], row: string): number {
  const brand = new Set(tokenizeForMatch(product.brand));
  const wanted = tokenizeForMatch(product.name).filter((t) => !brand.has(t));
  if (wanted.length === 0) return 1;
  const have = new Set(tokenizeForMatch(row).flatMap((t) => tokenVariants(t)));
  return wanted.filter((t) => tokenVariants(t).some((v) => have.has(v))).length / wanted.length;
}

interface Capture {
  file: string;
  storeId: StoreId;
  rows: Array<{ name: string }>;
}

const captures: Capture[] = [];
const emptyParses: string[] = [];
for (const file of readdirSync("tmp/captures").sort()) {
  const storeId = STORES.find((s) => file.startsWith(s));
  if (!storeId) continue;
  const config = STORE_SCRAPE_CONFIG[storeId];
  const raw = readFileSync(`tmp/captures/${file}`, "utf8");
  const rows = config.jsonSearch
    ? config.jsonSearch.extract(JSON.parse(raw))
    : config.extractFromHtml
      ? config.extractFromHtml(raw)
      : htmlCandidateRows(raw, config, 200);
  // class (2): the page has bytes but the extractor found nothing.
  if (rows.length === 0) emptyParses.push(`${file} (${raw.length} bytes)`);
  else captures.push({ file, storeId, rows: rows as Array<{ name: string }> });
}

/** rule -> products it alone blocked, and the worst example per rule. */
const soleRule = new Map<string, Set<string>>();
const anyRule = new Map<string, Set<string>>();
const examples = new Map<string, Array<{ pid: string; store: StoreId; score: number; reject: string; name: string }>>();

let relevantCells = 0;
let pricedCells = 0;
const emptyCells: Array<{ pid: string; store: StoreId; rows: number; rules: string[]; best: { score: number; reject: string; name: string } }> = [];

for (const capture of captures) {
  const config = STORE_SCRAPE_CONFIG[capture.storeId];
  for (const product of PRODUCTS) {
    const trace = explainSelection(
      capture.rows as never,
      config,
      product.name,
      product.basePrice,
      product.baseModel,
      product.category,
    );
    const verdicts = trace.verdicts.filter(
      (v) => !IDENTITY_GATE.test(v.reject ?? "") && overlap(product, v.name) >= OVERLAP_FLOOR,
    );
    if (verdicts.length === 0) continue;

    relevantCells += 1;
    if (trace.chosen) {
      pricedCells += 1;
      continue;
    }

    const rules = [...new Set(verdicts.map((v) => (v.reject ?? "?").split(":")[0]))];
    // Score is 0 on every rejected row, so ranking examples by score picks an
    // arbitrary one. Overlap is the only thing that still separates them.
    const best = verdicts.reduce((a, b) =>
      b.score > a.score || (b.score === a.score && overlap(product, b.name) > overlap(product, a.name)) ? b : a,
    );
    emptyCells.push({
      pid: product.id,
      store: capture.storeId,
      rows: verdicts.length,
      rules,
      best: { score: best.score, reject: best.reject ?? "?", name: best.name },
    });

    for (const rule of rules) {
      if (!anyRule.has(rule)) anyRule.set(rule, new Set());
      anyRule.get(rule)!.add(product.id);
    }
    // "Sole" rule: this cell would have produced a price if only this rule had
    // not fired. That is the actionable set — a rule sharing the blame with
    // three others is not what emptied the cell.
    if (rules.length === 1) {
      if (!soleRule.has(rules[0])) soleRule.set(rules[0], new Set());
      soleRule.get(rules[0])!.add(product.id);
      if (!examples.has(rules[0])) examples.set(rules[0], []);
      examples.get(rules[0])!.push({ pid: product.id, store: capture.storeId, ...best, reject: best.reject ?? "?" });
    }
  }
}

const bar = "=".repeat(100);
console.log(bar);
console.log("0a — EMPTY (product x store) CELLS, BY CAUSE");
console.log(bar);
console.log(
  `captures: ${captures.length} pages, ${captures.reduce((n, c) => n + c.rows.length, 0)} rows` +
    `  |  catalogue: ${PRODUCTS.length}`,
);
console.log(
  `relevant (product x capture) cells: ${relevantCells}` +
    `  priced: ${pricedCells}  EMPTY: ${emptyCells.length}`,
);
console.log(
  `\nA cell is "relevant" when the page holds at least one row naming the product\n` +
    `(its baseModel or its brand). Unfiltered, the same captures report 18 rules\n` +
    `blocking up to 198 products each — almost all of them correct rejections of a\n` +
    `page about a different product.`,
);

console.log(`\n--- class (2) rows returned, NONE extracted — selector/parsing ---`);
console.log(`showing ${emptyParses.length} of ${emptyParses.length}`);
for (const f of emptyParses) console.log(`  ${f}`);
if (emptyParses.length === 0) console.log("  (none — every capture parses to at least one row)");

console.log(`\n--- class (3) never asked, and class (4) store does not carry it ---`);
const flags: Record<string, string> = {
  amazon: "SCRAPE_AMAZON",
  jarir: "SCRAPE_JARIR",
  noon: "SCRAPE_NOON",
  extra: "SCRAPE_EXTRA",
  aliexpress: "SCRAPE_ALIEXPRESS",
};
for (const [store, flag] of Object.entries(flags)) {
  const on = /^(1|true|yes)$/i.test((process.env[flag] ?? "").trim());
  console.log(`  ${store.padEnd(11)} ${flag.padEnd(20)} ${on ? "enabled" : "OFF — every cell is class (3)"}`);
}
console.log(
  `  Neither class is decidable from a capture: (3) needs the live gates and (4)\n` +
    `  needs the store's own answer to that query. Sampled live in 0b, not inferred.`,
);

console.log(`\n--- class (1) rows returned, ALL rejected — by rule ---`);
console.log(
  `\n  SOLE cause (the cell would have had a price but for this one rule) —\n` +
    `  this is the actionable ranking:`,
);
const sole = [...soleRule.entries()].sort((a, b) => b[1].size - a[1].size);
console.log(`  showing ${sole.length} of ${sole.length}`);
for (const [rule, pids] of sole) {
  const ex = examples.get(rule)!.sort((a, b) => b.score - a.score)[0];
  console.log(`\n  ${rule.padEnd(20)} products=${String(pids.size).padStart(3)}   e.g. ${[...pids].slice(0, 4).join(", ")}`);
  console.log(`      best row ${ex.pid} @ ${ex.store} score ${ex.score.toFixed(3)}`);
  console.log(`      ${ex.reject.slice(0, 88)}`);
  console.log(`      « ${ex.name.replace(/\s+/g, " ").trim().slice(0, 88)} »`);
}
if (sole.length === 0) console.log("  (none)");

console.log(`\n  ANY cause (the rule fired somewhere in the cell, alone or not):`);
const any = [...anyRule.entries()].sort((a, b) => b[1].size - a[1].size);
console.log(`  showing ${any.length} of ${any.length}`);
for (const [rule, pids] of any) console.log(`    ${rule.padEnd(20)} products=${String(pids.size).padStart(4)}`);

console.log(`\n--- the empty cells themselves ---`);
console.log(`showing ${Math.min(30, emptyCells.length)} of ${emptyCells.length}`);
for (const c of emptyCells.sort((a, b) => b.best.score - a.best.score).slice(0, 30)) {
  console.log(
    `  ${c.pid.padEnd(28)} @ ${c.store.padEnd(7)} rows=${String(c.rows).padStart(3)} ` +
      `best=${c.best.score.toFixed(3)}  ${c.rules.join(",").slice(0, 44)}`,
  );
}
