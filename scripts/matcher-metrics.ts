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
import { matchesToken, tokenizeForMatch } from "../src/lib/scrape/tokenVariants.ts";
import { normalize } from "../src/lib/search.ts";
import type { StoreId } from "../src/lib/types.ts";

const STORES: StoreId[] = ["amazon", "jarir", "noon", "extra"];
const STORE_SUFFIX = "Midnight Black";

// --- self-match -------------------------------------------------------------

let selfOk = 0;
const selfFailures: string[] = [];
for (const product of PRODUCTS) {
  const r = scoreMatch(product.name, `${product.name} ${STORE_SUFFIX}`, true, product.baseModel);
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
  if (scoreMatch(product.name, `${product.name} ${STORE_SUFFIX}`, true, product.baseModel).reject) corpusWrong += 1;
  const peer = sibling(product);
  if (!peer) continue;
  corpusCases += 1;
  if (!scoreMatch(product.name, peer.name, true, product.baseModel).reject) corpusWrong += 1;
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

function namesTheProduct(row: string, product: (typeof PRODUCTS)[number]): boolean {
  const tokens = new Set(tokenizeForMatch(row));
  const text = normalize(row);
  if (product.baseModel && matchesToken(product.baseModel, tokens, text)) return true;
  return tokenizeForMatch(product.brand).some((t) => tokens.has(t));
}

const perStore = new Map<StoreId, { cases: number; accepted: number; wrong: number; classified: number }>();
const cells = new Set<string>();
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

  if (!perStore.has(storeId)) perStore.set(storeId, { cases: 0, accepted: 0, wrong: 0, classified: 0 });
  const stat = perStore.get(storeId)!;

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
      if (scoreMatch(product.name, row.name, true, product.baseModel, stated).reject) continue;

      realAccepted += 1;
      stat.accepted += 1;
      cells.add(`${product.id}|${storeId}`);
      const verdict = truth.get(key);
      if (verdict) {
        stat.classified += 1;
        if (verdict === "reject") stat.wrong += 1;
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
console.log(`${"store".padEnd(10)} ${"cases".padStart(7)} ${"accepted".padStart(9)} ${"classified".padStart(11)} ${"wrong".padStart(6)}  wrong-rate`);
for (const store of STORES) {
  const s = perStore.get(store);
  if (!s) continue;
  console.log(
    `${store.padEnd(10)} ${String(s.cases).padStart(7)} ${String(s.accepted).padStart(9)} ` +
      `${String(s.classified).padStart(11)} ${String(s.wrong).padStart(6)}  ${pct(s.wrong, s.classified)}`,
  );
}
const totals = [...perStore.values()].reduce(
  (a, b) => ({ cases: a.cases + b.cases, accepted: a.accepted + b.accepted, wrong: a.wrong + b.wrong, classified: a.classified + b.classified }),
  { cases: 0, accepted: 0, wrong: 0, classified: 0 },
);
console.log(
  `${"ALL".padEnd(10)} ${String(totals.cases).padStart(7)} ${String(totals.accepted).padStart(9)} ` +
    `${String(totals.classified).padStart(11)} ${String(totals.wrong).padStart(6)}  ${pct(totals.wrong, totals.classified)}`,
);
