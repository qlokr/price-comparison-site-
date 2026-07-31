/**
 * Where the next defect probably is, ranked — instead of one screenshot at a time.
 *
 *   npm run report:suspicion                    # captures only, no network
 *   CACHE_BACKEND=redis npm run report:suspicion   # ...plus whatever cells are warm
 *
 * Every defect this project has recorded was found the same way: somebody saw a
 * price, thought it looked wrong, and spent a day proving it. That works and it
 * does not scale, because the signal was always sitting in data we already had.
 * Four patterns cover every one of them, and each is computable from captured
 * pages alone:
 *
 *  • **empty-but-close** — rows came back, none was accepted, and at least one
 *    missed by a hair. Every over-rejection in CLAUDE.md has this signature:
 *    the `Wi-Fi` iPads at 0.57 against a 0.65 floor, the `Logitech G` wheel
 *    held by one letter, the `43"` Hisense.
 *  • **lone-survivor** — one store priced it and the others parsed rows and
 *    rejected every one. Stock varies between stores; a matcher rule does not,
 *    so cross-store asymmetry on the same product points at the rule.
 *  • **price-outlier** — an accepted price far from the same product's accepted
 *    prices elsewhere. This is the shape of the `Galaxy A36 at 1025` and the
 *    `8.58 SAR parts listing`, seen without needing a reference price.
 *  • **rule-dominance** — one rule accounting for a disproportionate share of
 *    rejections. `5G` neutered `model-number` across 24 phones and
 *    `standaloneLetters` rejected against every lettered sub-brand; both would
 *    have announced themselves here as a rule firing far above its weight.
 *
 * Ranked by **products affected**, so a systemic rule failure sorts above a
 * one-off. That ordering is the whole point: a list sorted by severity puts the
 * single most dramatic wrong price on top, and the single most dramatic wrong
 * price is usually the one somebody already knows about.
 */
import { readFileSync, readdirSync } from "node:fs";
import { PRODUCTS } from "../src/lib/products.ts";
import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import { explainSelection, htmlCandidateRows } from "../src/lib/scrape/priceFetcher.ts";
import { readManyPrices } from "../src/lib/scrape/priceCache.ts";
import { matchesToken, tokenizeForMatch } from "../src/lib/scrape/tokenVariants.ts";
import { normalize } from "../src/lib/search.ts";
import type { StoreId } from "../src/lib/types.ts";

const STORES: StoreId[] = ["amazon", "jarir", "noon", "extra"];

/** The score floor the matcher is actually running with. */
const MIN_SCORE = Number(process.env.SEARCH_MIN_SCORE ?? 0.65);
/** "Close" — a rejected row within this of the floor is a near miss, not a no. */
const CLOSE = 0.1;

interface Capture {
  file: string;
  storeId: StoreId;
  rows: Array<{ name: string; [k: string]: unknown }>;
}

const captures: Capture[] = [];
try {
  for (const file of readdirSync("tmp/captures")) {
    const storeId = STORES.find((s) => file.startsWith(s));
    if (!storeId) continue;
    const config = STORE_SCRAPE_CONFIG[storeId];
    const raw = readFileSync(`tmp/captures/${file}`, "utf8");
    const rows = config.jsonSearch
      ? config.jsonSearch.extract(JSON.parse(raw))
      : config.extractFromHtml
        ? config.extractFromHtml(raw)
        : htmlCandidateRows(raw, config, 200);
    if (rows.length > 0)
      captures.push({ file: `tmp/captures/${file}`, storeId, rows: rows.map((r) => ({ ...r })) });
  }
} catch {
  // reported below
}

interface Suspicion {
  pattern: string;
  key: string;
  products: Set<string>;
  detail: string[];
  /** Secondary sort within a pattern — how bad the worst instance is. */
  severity: number;
}

const suspicions: Suspicion[] = [];

// ===========================================================================
// Pass 1: every (product × capture) pair through the production selection path.
// ===========================================================================

interface Cell {
  pid: string;
  store: StoreId;
  file: string;
  chosen: { price: number; name: string } | null;
  /** Rows that got far enough to be evidence about *this* product at all. */
  nearMisses: Array<{ score: number; reject: string; name: string; price: number | null }>;
}

/**
 * Is this row evidence about this product, or a coincidence?
 *
 * Every capture is a page for some *other* query, so cross-joining 681 products
 * against 478 rows produces mostly noise — and the noise scores. The first cut
 * of this report ranked `iphone-16-pro-max-512: priced only at extra; amazon
 * rejected all` at the top, where the amazon capture is a Galaxy S25 page, and
 * offered `FortuneMore Echo Show 8 Screen Protector` at 0.600 as a near miss for
 * an Apple MagSafe case. Both are the report measuring itself.
 *
 * A row counts only when it names the thing: the product's required token, or
 * its brand. That is deliberately the *weakest* possible relevance test — it
 * must not encode any matching rule, or the report can only ever find defects
 * in rules it already agrees with.
 */
function namesTheProduct(row: string, product: (typeof PRODUCTS)[number]): boolean {
  const tokens = new Set(tokenizeForMatch(row));
  const text = normalize(row);
  if (product.baseModel && matchesToken(product.baseModel, tokens, text)) return true;
  return tokenizeForMatch(product.brand).some((t) => tokens.has(t));
}

const cells: Cell[] = [];
/** rule -> products it blocked entirely, for the dominance pattern. */
const blocking = new Map<string, Set<string>>();
let rejectionsCounted = 0;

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

    /**
     * A page for some *other* query is silence, not a defect. Only rows that
     * got past the required token and the score floor's obvious cases are
     * evidence — otherwise every capture reports 681 empty cells and the
     * ranking is meaningless.
     */
    const nearMisses = trace.verdicts
      .filter((v) => !/^base-model|^empty name/.test(v.reject ?? ""))
      .filter((v) => namesTheProduct(v.name, product))
      .map((v) => ({ score: v.score, reject: v.reject ?? "", name: v.name, price: v.price }));
    if (nearMisses.length === 0) continue;

    cells.push({
      pid: product.id,
      store: capture.storeId,
      file: capture.file,
      chosen: trace.chosen ? { price: trace.chosen.price, name: trace.chosen.name } : null,
      nearMisses,
    });

    if (!trace.chosen) {
      for (const rule of new Set(nearMisses.map((v) => v.reject.split(":")[0]).filter(Boolean))) {
        if (!blocking.has(rule)) blocking.set(rule, new Set());
        blocking.get(rule)!.add(product.id);
      }
    }
    rejectionsCounted += nearMisses.filter((v) => v.reject).length;
  }
}

// ===========================================================================
// A. EMPTY BUT CLOSE
// ===========================================================================

const closeCells = new Map<string, { pid: string; store: StoreId; rows: number; best: Cell["nearMisses"][number]; only: string | null }>();
for (const cell of cells) {
  if (cell.chosen) continue;
  const best = cell.nearMisses.reduce((a, b) => (b.score > a.score ? b : a));

  // Either signature counts: a score within `CLOSE` of the floor, or a row that
  // cleared the floor and died on exactly one conflict rule.
  const nearFloor = best.score >= MIN_SCORE - CLOSE && best.score < MIN_SCORE;
  const oneRule = cell.nearMisses.filter((v) => v.score >= MIN_SCORE && v.reject && !/^low-score/.test(v.reject));
  const soleRule =
    oneRule.length > 0 && new Set(oneRule.map((v) => v.reject.split(":")[0])).size === 1
      ? oneRule[0].reject.split(":")[0]
      : null;
  if (!nearFloor && !soleRule) continue;

  const key = `${cell.pid}|${cell.store}`;
  const prior = closeCells.get(key);
  if (!prior || best.score > prior.best.score) {
    closeCells.set(key, { pid: cell.pid, store: cell.store, rows: cell.nearMisses.length, best, only: soleRule });
  }
}

// Grouped by the rule that did it, because that is the actionable unit — one
// rule over-firing on 12 products is one fix.
const closeByRule = new Map<string, typeof closeCells extends Map<string, infer V> ? V[] : never>();
for (const entry of closeCells.values()) {
  const rule = entry.only ?? entry.best.reject.split(":")[0] ?? "low-score";
  if (!closeByRule.has(rule)) closeByRule.set(rule, []);
  closeByRule.get(rule)!.push(entry);
}
for (const [rule, entries] of closeByRule) {
  suspicions.push({
    pattern: "empty-but-close",
    key: rule,
    products: new Set(entries.map((e) => e.pid)),
    severity: Math.max(...entries.map((e) => e.best.score)),
    detail: entries
      .sort((a, b) => b.best.score - a.best.score)
      .slice(0, 4)
      .map(
        (e) =>
          `${e.pid} @ ${e.store}: ${e.rows} rows, best ${e.best.score.toFixed(3)} ` +
          `(floor ${MIN_SCORE}) held by ${e.best.reject.slice(0, 70)}\n         « ${e.best.name.slice(0, 92)} »`,
      ),
  });
}

// ===========================================================================
// B. LONE SURVIVOR — one store priced it, the others rejected every row.
// ===========================================================================

const byProduct = new Map<string, Cell[]>();
for (const cell of cells) {
  if (!byProduct.has(cell.pid)) byProduct.set(cell.pid, []);
  byProduct.get(cell.pid)!.push(cell);
}

const lone: Array<{ pid: string; priced: StoreId; empty: StoreId[]; rules: string[] }> = [];
for (const [pid, group] of byProduct) {
  const stores = new Map<StoreId, Cell[]>();
  for (const cell of group) {
    if (!stores.has(cell.store)) stores.set(cell.store, []);
    stores.get(cell.store)!.push(cell);
  }
  if (stores.size < 2) continue;

  const priced = [...stores].filter(([, c]) => c.some((x) => x.chosen));
  /**
   * "Rejected every row" only counts when the store had a row that **cleared
   * the score floor** and died on a conflict rule. Without that the pattern
   * fires on every store whose capture simply does not stock the product,
   * which is a stock fact and precisely what this pattern claims not to be.
   */
  const empty = [...stores].filter(
    ([, c]) =>
      c.every((x) => !x.chosen) &&
      c.some((x) => x.nearMisses.some((v) => v.score >= MIN_SCORE && v.reject && !/^low-score/.test(v.reject))),
  );
  if (priced.length !== 1 || empty.length === 0) continue;

  lone.push({
    pid,
    priced: priced[0][0],
    empty: empty.map(([s]) => s),
    rules: [
      ...new Set(
        empty.flatMap(([, c]) =>
          c.flatMap((x) =>
            x.nearMisses
              .filter((v) => v.score >= MIN_SCORE && v.reject && !/^low-score/.test(v.reject))
              .map((v) => v.reject.split(":")[0]),
          ),
        ),
      ),
    ].filter(Boolean),
  });
}

const loneByRule = new Map<string, typeof lone>();
for (const hit of lone) {
  for (const rule of hit.rules) {
    if (!loneByRule.has(rule)) loneByRule.set(rule, []);
    loneByRule.get(rule)!.push(hit);
  }
}
for (const [rule, hits] of loneByRule) {
  suspicions.push({
    pattern: "lone-survivor",
    key: rule,
    products: new Set(hits.map((h) => h.pid)),
    severity: hits.length,
    detail: hits
      .slice(0, 4)
      .map((h) => `${h.pid}: priced only at ${h.priced}; ${h.empty.join(", ")} parsed rows and rejected all`),
  });
}

// ===========================================================================
// C. PRICE OUTLIER — same product, accepted prices that disagree across stores.
// ===========================================================================

/**
 * Cached cells join in here when there are any. A capture is one store's page,
 * so cross-store disagreement is mostly visible through the cache — but the
 * cache is empty far more often than not (12h TTL), and a tool that only works
 * on a warm cache is a tool nobody runs. Captures alone still catch the case
 * where two captures of *different* stores both answer one product.
 */
const acceptedPrices = new Map<string, Array<{ store: string; price: number; name: string }>>();
for (const cell of cells) {
  if (!cell.chosen) continue;
  if (!acceptedPrices.has(cell.pid)) acceptedPrices.set(cell.pid, []);
  acceptedPrices.get(cell.pid)!.push({ store: cell.store, price: cell.chosen.price, name: cell.chosen.name });
}

let cachedCells = 0;
if (process.env.CACHE_BACKEND === "redis") {
  const pairs = PRODUCTS.flatMap((p) => (["amazon", "jarir", "noon"] as const).map((s) => ({ storeId: s, query: p.name })));
  const hits = await readManyPrices(pairs);
  for (const [index, hit] of hits.entries()) {
    if (!hit?.entry.offer) continue;
    cachedCells += 1;
    const product = PRODUCTS.find((p) => p.name === pairs[index].query)!;
    if (!acceptedPrices.has(product.id)) acceptedPrices.set(product.id, []);
    acceptedPrices.get(product.id)!.push({
      store: `${pairs[index].storeId}(cache)`,
      price: hit.entry.offer.price,
      name: hit.entry.offer.name,
    });
  }
}

const outliers: Array<{ pid: string; low: { store: string; price: number; name: string }; median: number; ratio: number }> = [];
for (const [pid, rows] of acceptedPrices) {
  if (rows.length < 2) continue;
  const sorted = [...rows].sort((a, b) => a.price - b.price);
  const median = sorted[Math.floor(sorted.length / 2)].price;
  for (const row of rows) {
    const ratio = row.price / median;
    // Two-sided: the 8.58 parts listing is the low tail, the RTX-in-a-PC the high.
    if (ratio < 0.5 || ratio > 2) outliers.push({ pid, low: row, median, ratio });
  }
}
if (outliers.length > 0) {
  suspicions.push({
    pattern: "price-outlier",
    key: "cross-store disagreement",
    products: new Set(outliers.map((o) => o.pid)),
    severity: Math.max(...outliers.map((o) => Math.abs(Math.log(o.ratio)))),
    detail: outliers
      .sort((a, b) => Math.abs(Math.log(b.ratio)) - Math.abs(Math.log(a.ratio)))
      .slice(0, 6)
      .map(
        (o) =>
          `${o.pid} @ ${o.low.store}: ${o.low.price.toFixed(2)} is ${o.ratio.toFixed(2)}× the ` +
          `${o.median.toFixed(2)} the other stores agree on\n         « ${o.low.name.slice(0, 92)} »`,
      ),
  });
}

// ===========================================================================
// D. RULE DOMINANCE — one rule blocking far more products than the rest.
// ===========================================================================

const blockCounts = [...blocking.entries()].sort((a, b) => b[1].size - a[1].size);
const totalBlocked = blockCounts.reduce((sum, [, pids]) => sum + pids.size, 0);
for (const [rule, pids] of blockCounts) {
  const share = totalBlocked === 0 ? 0 : pids.size / totalBlocked;
  // A fifth of every blocked product is disproportionate with 20-odd rules in
  // play. `base-model` is filtered out above precisely because it legitimately
  // rejects almost every row on a page for a different product.
  if (share < 0.2) continue;
  suspicions.push({
    pattern: "rule-dominance",
    key: rule,
    products: pids,
    severity: share,
    detail: [
      `${rule} blocks ${pids.size} products entirely — ${(share * 100).toFixed(1)}% of all blocked ` +
        `(product × store) cells, against ${blockCounts.length} rules in play`,
      `e.g. ${[...pids].slice(0, 6).join(", ")}`,
    ],
  });
}

// ===========================================================================

console.log("=".repeat(100));
console.log("SUSPICION REPORT");
console.log("=".repeat(100));
console.log(
  `captures: ${captures.length} pages, ${captures.reduce((n, c) => n + c.rows.length, 0)} store rows` +
    `  |  catalogue: ${PRODUCTS.length}` +
    `  |  cached cells joined: ${cachedCells}${process.env.CACHE_BACKEND === "redis" ? "" : " (set CACHE_BACKEND=redis to include them)"}`,
);
console.log(
  `evidence-bearing (product × capture) cells: ${cells.length}, ` +
    `of which ${cells.filter((c) => c.chosen).length} produced a price; ${rejectionsCounted} row rejections examined`,
);
if (captures.length === 0) {
  console.log("\nNo captures in tmp/captures — nothing to measure. Copy a probe out of tmp/ first.");
  process.exit(0);
}

const ranked = suspicions.sort(
  (a, b) => b.products.size - a.products.size || b.severity - a.severity,
);

console.log(`\nshowing ${Math.min(20, ranked.length)} of ${ranked.length}, ranked by products affected\n`);
for (const [index, s] of ranked.slice(0, 20).entries()) {
  console.log(
    `${String(index + 1).padStart(3)}. ${s.pattern.padEnd(16)} ${s.key.padEnd(22)} ` +
      `products=${String(s.products.size).padStart(4)}`,
  );
  for (const line of s.detail) console.log(`       ${line}`);
  console.log("");
}

if (ranked.length > 20) {
  console.log(`(${ranked.length - 20} more, each affecting ${ranked[20].products.size} products or fewer)`);
}
