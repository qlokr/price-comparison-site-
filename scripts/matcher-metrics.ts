/**
 * The four numbers that must not move when the change is tooling.
 *
 *   npm run --silent metrics:matcher
 *
 * Every other script here reports one facet. This prints all four in one block
 * so "nothing moved" is a single diff rather than four remembered figures:
 *
 *  • **self-match** — products that match their own name. A drop here is empty
 *    cells on products four stores sell.
 *  • **corpus wrong** — the generated corpus's sibling conflations.
 *  • **coverage** — real captured rows the matcher accepts, and the (product ×
 *    store) cells that get a price from them.
 *  • **per-store wrong rate** — of the accepted real rows, how many are the
 *    wrong SKU, by store, against the hand-classified truth file.
 *
 * Deliberately imports nothing but the public matcher entry points, so it runs
 * unchanged against an older checkout — which is what makes a genuine
 * before/after possible rather than a re-run of the same code.
 */
import { readFileSync, readdirSync } from "node:fs";
import { PRODUCTS } from "../src/lib/products.ts";
import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import { htmlCandidateRows, scoreMatch, trustsBrandField } from "../src/lib/scrape/priceFetcher.ts";
import { BRAND_TOKENS, matchesToken, tokenizeForMatch } from "../src/lib/scrape/tokenVariants.ts";
import { normalize } from "../src/lib/search.ts";
import type { StoreId } from "../src/lib/types.ts";

const STORES: StoreId[] = ["amazon", "jarir", "noon", "extra"];
const STORE_SUFFIX = "Midnight Black";

// --- self-match -------------------------------------------------------------

let selfOk = 0;
const selfFailures: string[] = [];
for (const product of PRODUCTS) {
  const r = scoreMatch(product.name, `${product.name} ${STORE_SUFFIX}`, { baseModel: product.baseModel });
  if (r.reject) selfFailures.push(`${product.id} (${r.reject.split(":")[0]})`);
  else selfOk += 1;
}

// --- generated corpus -------------------------------------------------------

function sibling(product: (typeof PRODUCTS)[number]) {
  const own = new Set(tokenizeForMatch(product.name));
  let best: (typeof PRODUCTS)[number] | null = null;
  let bestShared = 0;
  for (const other of PRODUCTS) {
    if (other.id === product.id) continue;
    if (other.brand !== product.brand || other.category !== product.category) continue;
    const shared = tokenizeForMatch(other.name).filter((t) => own.has(t)).length;
    if (shared > bestShared || (shared === bestShared && best && other.id < best.id)) {
      best = other;
      bestShared = shared;
    }
  }
  return bestShared > 0 ? best : null;
}

let corpusCases = 0;
let corpusWrong = 0;
for (const product of PRODUCTS) {
  corpusCases += 1;
  if (scoreMatch(product.name, `${product.name} ${STORE_SUFFIX}`, { baseModel: product.baseModel }).reject) corpusWrong += 1;
  const peer = sibling(product);
  if (!peer) continue;
  corpusCases += 1;
  if (!scoreMatch(product.name, peer.name, { baseModel: product.baseModel }).reject) corpusWrong += 1;
}

// --- real captured rows -----------------------------------------------------

const truth = new Map<string, string>();
try {
  for (const line of readFileSync("scripts/real-corpus-truth.tsv", "utf8").split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("#")) continue;
    const [pid, store, key, v] = line.split("\t");
    truth.set(`${pid}|${store}|${key}`, v);
  }
} catch {
  /* no truth file yet */
}

/**
 * The case filter, and it must be **the gate's** filter.
 *
 * This was the name-or-brand test alone, which is what `corpus:real` used
 * before it was widened — and keeping the old one here made the two tools
 * disagree in exactly the place it mattered. A row stating only a rival brand,
 * or amazon's brand-in-a-separate-field titles, carries neither the product's
 * `baseModel` nor its brand word, so it never became a case: the panel rule
 * removed two wrong amazon rows that the gate counted and this file could not
 * see, and reported amazon unchanged on a commit that moved it 25 -> 23.
 *
 * That is the same class as the eight diagnostics that handed the matcher less
 * than production does, one level out: a tool measuring a *narrower population*
 * than the gate reports a smaller number and reads as "nothing moved". Kept in
 * step with `corpus-real.ts` by hand, which is a real cost — the alternative is
 * exporting it, and it is small enough that duplication with this note is the
 * cheaper of the two.
 */
const CASE_TOKEN_OVERLAP = 3;

function namesTheProduct(row: string, product: (typeof PRODUCTS)[number]): boolean {
  const tokens = new Set(tokenizeForMatch(row));
  const text = normalize(row);
  if (product.baseModel && matchesToken(product.baseModel, tokens, text)) return true;
  if (tokenizeForMatch(product.brand).some((t) => tokens.has(t))) return true;

  // Brand tokens excluded so this is reachable only by non-brand evidence;
  // single characters excluded because `Q60D` splits to `q`,`60`,`d`.
  const identity = tokenizeForMatch(product.name).filter((t) => t.length > 1 && !BRAND_TOKENS.has(t));
  return (
    identity.length >= CASE_TOKEN_OVERLAP &&
    identity.filter((t) => tokens.has(t)).length >= CASE_TOKEN_OVERLAP
  );
}

const perStore = new Map<
  StoreId,
  { cases: number; accepted: number; wrong: number; classified: number; reachableWrong: number; reachableClassified: number }
>();

/** Production's per-store row cap. Only amazon's differs from what this file reads. */
const PRODUCTION_LIMIT: Record<StoreId, number> = {
  amazon: 12,
  jarir: Number.POSITIVE_INFINITY,
  noon: Number.POSITIVE_INFINITY,
  extra: Number.POSITIVE_INFINITY,
  aliexpress: Number.POSITIVE_INFINITY,
};
const cells = new Set<string>();
/** Classified verdicts grouped per (product x store) cell — see the note below. */
const cellVerdicts = new Map<string, { right: number; wrong: number }>();
let realCases = 0;
let realAccepted = 0;
let titles = 0;
let pages = 0;

let files: string[] = [];
try {
  files = readdirSync("tmp/captures").sort();
} catch {
  /* no captures */
}

for (const file of files) {
  const storeId = STORES.find((s) => file.startsWith(s));
  if (!storeId) continue;
  const config = STORE_SCRAPE_CONFIG[storeId];
  const raw = readFileSync(`tmp/captures/${file}`, "utf8");
  const rows = config.jsonSearch
    ? config.jsonSearch.extract(JSON.parse(raw))
    : config.extractFromHtml
      ? config.extractFromHtml(raw)
      : htmlCandidateRows(raw, config, 200);
  if (rows.length === 0) continue;
  pages += 1;
  titles += rows.length;

  if (!perStore.has(storeId)) perStore.set(storeId, { cases: 0, accepted: 0, wrong: 0, classified: 0, reachableWrong: 0, reachableClassified: 0 });
  const stat = perStore.get(storeId)!;

  /**
   * The rows a shopper can actually reach, which is **not** the rows this
   * corpus reads.
   *
   * Production calls `htmlCandidateRows(html, config)` and takes the default
   * `HTML_CANDIDATE_LIMIT` of 12; this file passes 200, deliberately, so the
   * corpus can see rows the cap hides. The two answer different questions and
   * both are worth having — but reporting only the corpus number overstates
   * what is live, and reporting only the reachable number hides what a raised
   * cap would import. On the amazon TV page, 6 of the 8 wrong rows sit past
   * row 12.
   *
   * Only amazon differs: noon's extractor is uncapped and jarir/extra are
   * bounded by their own API page size, so for those stores the two counts are
   * the same by construction.
   */
  const reachable = new Set(rows.slice(0, PRODUCTION_LIMIT[storeId]).map((r) => normalize(r.name)));

  const seen = new Set<string>();
  for (const product of PRODUCTS) {
    for (const row of rows) {
      if (!namesTheProduct(row.name, product)) continue;
      const key = `${product.id}|${storeId}|${normalize(row.name)}`;
      if (seen.has(key)) continue;
      seen.add(key);

      realCases += 1;
      stat.cases += 1;
      // Gated on store trust exactly as `explainSelection` gates it. A
      // diagnostic that does not reproduce the app's request measures the
      // diagnostic — this one read titles only, and reported no change at all
      // on a commit the real-corpus gate scored at 31 fewer wrong rows.
      const stated = trustsBrandField(storeId) ? row.brand : undefined;
      if (scoreMatch(product.name, row.name, { baseModel: product.baseModel, statedBrand: stated }).reject) continue;

      realAccepted += 1;
      stat.accepted += 1;
      cells.add(`${product.id}|${storeId}`);
      const verdict = truth.get(key);
      if (verdict) {
        stat.classified += 1;
        if (verdict === "reject") stat.wrong += 1;
        if (reachable.has(normalize(row.name))) {
          stat.reachableClassified += 1;
          if (verdict === "reject") stat.reachableWrong += 1;
        }
        /**
         * The same verdicts re-aggregated per **cell**, which is the number a
         * shopper experiences.
         *
         * The row rate is diluted by page shape: noon returns eight colourways
         * of one Galaxy Watch, so eight correct rows counts eight times while
         * a product with one wrong row counts once. Per (product x store) cell
         * each product counts exactly once per store.
         *
         * A cell is **wrong** only when *every* classified row in it is wrong.
         * One correct row means the selection path has something right to pick,
         * so calling the cell wrong would blame the matcher for a page that
         * also carried the answer. Pure re-aggregation — no new evidence.
         */
        const cell = `${product.id}|${storeId}`;
        const seenCell = cellVerdicts.get(cell) ?? { right: 0, wrong: 0 };
        if (verdict === "reject") seenCell.wrong += 1;
        else seenCell.right += 1;
        cellVerdicts.set(cell, seenCell);
      }
    }
  }
}

// ---------------------------------------------------------------------------

const pct = (n: number, d: number) => (d === 0 ? "—" : `${((n / d) * 100).toFixed(1)}%`);

console.log("=".repeat(84));
console.log("MATCHER METRICS");
console.log("=".repeat(84));
console.log(`self-match          ${selfOk}/${PRODUCTS.length}  (${pct(selfOk, PRODUCTS.length)})`);
if (selfFailures.length > 0) {
  console.log(`                    showing ${Math.min(10, selfFailures.length)} of ${selfFailures.length}: ${selfFailures.slice(0, 10).join(", ")}`);
}
console.log(`corpus (generated)  cases=${corpusCases} wrong=${corpusWrong}`);
console.log(
  `corpus (real)       cases=${realCases} accepted=${realAccepted} ` +
    `from ${titles} titles on ${pages} captured pages`,
);
console.log(`coverage            ${cells.size} (product x store) cells produced a price`);
console.log("");
console.log(
  `${"store".padEnd(10)} ${"cases".padStart(7)} ${"accepted".padStart(9)} ${"classified".padStart(11)} ` +
    `${"wrong".padStart(6)}  ${"wrong-rate".padEnd(11)}${"reachable".padStart(9)}  reachable-rate`,
);
for (const store of STORES) {
  const s = perStore.get(store);
  if (!s) continue;
  console.log(
    `${store.padEnd(10)} ${String(s.cases).padStart(7)} ${String(s.accepted).padStart(9)} ` +
      `${String(s.classified).padStart(11)} ${String(s.wrong).padStart(6)}  ${pct(s.wrong, s.classified).padEnd(11)}` +
      `${`${s.reachableWrong}/${s.reachableClassified}`.padStart(9)}  ${pct(s.reachableWrong, s.reachableClassified)}`,
  );
}
const totals = [...perStore.values()].reduce(
  (a, b) => ({
    cases: a.cases + b.cases,
    accepted: a.accepted + b.accepted,
    wrong: a.wrong + b.wrong,
    classified: a.classified + b.classified,
    reachableWrong: a.reachableWrong + b.reachableWrong,
    reachableClassified: a.reachableClassified + b.reachableClassified,
  }),
  { cases: 0, accepted: 0, wrong: 0, classified: 0, reachableWrong: 0, reachableClassified: 0 },
);
console.log(
  `${"ALL".padEnd(10)} ${String(totals.cases).padStart(7)} ${String(totals.accepted).padStart(9)} ` +
    `${String(totals.classified).padStart(11)} ${String(totals.wrong).padStart(6)}  ${pct(totals.wrong, totals.classified).padEnd(11)}` +
    `${`${totals.reachableWrong}/${totals.reachableClassified}`.padStart(9)}  ${pct(totals.reachableWrong, totals.reachableClassified)}`,
);
/**
 * The two columns answer different questions and neither subsumes the other.
 * `wrong-rate` is over every captured row, which is what the real corpus and
 * its gate measure; `reachable-rate` is over the rows production's own cap
 * lets a shopper see. Only amazon can differ — see `PRODUCTION_LIMIT`.
 */
{
  let wrongCells = 0;
  let rightCells = 0;
  for (const v of cellVerdicts.values()) {
    if (v.right === 0 && v.wrong > 0) wrongCells += 1;
    else if (v.right > 0) rightCells += 1;
  }
  const total = wrongCells + rightCells;
  console.log(
    `
per-CELL (product x store, each counted once): ${wrongCells} wrong of ${total} classified` +
      `  =  ${pct(wrongCells, total)}`,
  );
  console.log(
    `  a cell is wrong only when EVERY classified row in it is wrong; one correct row
` +
      `  means the page carried the answer. This is the rate a shopper experiences —
` +
      `  the row rate above is diluted by pages that return eight colourways of one product.`,
  );
}

console.log(
  `
wrong-rate is over all captured rows (amazon read at 200); reachable-rate is over
` +
    `production's own cap (amazon HTML_CANDIDATE_LIMIT=12). Report both — a wrong row past
` +
    `the cap is not a live wrong price, and a raised cap would import it.`,
);
