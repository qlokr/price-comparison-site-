import { loadEnvLocal } from "./env-local.ts";
/**
 * The real-cell census, re-run against a **frozen** snapshot instead of the
 * live cache — per store, so a rule change can be judged store by store.
 *
 *   npm run --silent census:frozen -- tmp/calib/baseline-cells.tsv
 *
 * `census:cells` reads Redis, and the price cache turns over every 12 hours. A
 * calibration that measures "before" and "after" against a moving cache cannot
 * tell a rule change from a cache eviction — the 2026-07-29 truth snapshot had
 * already aged out by the time this task started, which is how 7 correct
 * rejections were first reported as over-rejections. So the corpus is pinned to
 * a file, and only the matcher varies between runs.
 *
 * Input is whatever `census:cells` wrote: product, store, truth, price, ratio,
 * verdict, rule, title. Only the query/title pair and the *hand* truth are read
 * back — the stored verdict is recomputed, never trusted.
 */
import { readFileSync } from "node:fs";

import { PRODUCTS } from "../src/lib/products.ts";
import { capacityPasses, scoreMatch } from "../src/lib/scrape/priceFetcher.ts";
import type { StoreId } from "../src/lib/types.ts";

// Plain `node` does not read `.env.local`; the price cache key is prefixed by
// PRICE_CACHE_KEY_PREFIX, so without this the cache reads as empty. See env-local.ts.
loadEnvLocal();

const file = process.argv[2] ?? "tmp/calib/baseline-cells.tsv";

/** Hand-classified ground truth — never the matcher's own verdict. */
const truth = new Map<string, string>();
for (const line of readFileSync("scripts/cell-truth.tsv", "utf8").split(/\r?\n/)) {
  if (!line.trim() || line.startsWith("#")) continue;
  const [id, store, verdict] = line.split("\t");
  if (id && store && verdict) truth.set(`${id}|${store}`, verdict.trim());
}

const byId = new Map(PRODUCTS.map((p) => [p.id, p]));
interface Row {
  store: StoreId;
  productId: string;
  title: string;
  price: number;
}
const rows: Row[] = [];
for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
  const cols = line.split("\t");
  if (cols.length !== 8 || cols[0] === "product") continue;
  rows.push({ productId: cols[0], store: cols[1] as StoreId, price: Number(cols[3]), title: cols[7] });
}

type Tally = { cells: number; accepted: number; wrongShown: number; overRejected: number; variants: number };
const blank = (): Tally => ({ cells: 0, accepted: 0, wrongShown: 0, overRejected: 0, variants: 0 });
const perStore = new Map<string, Tally>();
const detail: string[] = [];

for (const row of rows) {
  const product = byId.get(row.productId);
  if (!product) continue;
  const verdict = truth.get(`${row.productId}|${row.store}`) ?? "right";
  const relaxable = capacityPasses(product.category).includes(false);
  const result = scoreMatch(product.name, row.title, { requireCapacity: relaxable ? verdict !== "variant" : true, baseModel: product.baseModel });

  const tally = perStore.get(row.store) ?? blank();
  tally.cells += 1;
  if (verdict === "variant") tally.variants += 1;
  if (!result.reject) {
    tally.accepted += 1;
    if (verdict === "wrong") {
      tally.wrongShown += 1;
      detail.push(`  WRONG-SHOWN ${row.store} ${row.productId} @ ${row.price} — ${row.title.slice(0, 88)}`);
    }
  } else if (verdict === "right" || verdict === "variant") {
    tally.overRejected += 1;
    detail.push(
      `  OVER-REJECT ${row.store} ${row.productId} @ ${row.price} — ${result.reject.split(":")[0]} — ${row.title.slice(0, 74)}`,
    );
  }
  perStore.set(row.store, tally);
}

const pct = (n: number, d: number) => (d === 0 ? "  —  " : `${((n / d) * 100).toFixed(1)}%`);
console.log(`corpus: ${file} — showing ${rows.length} of ${rows.length} cells\n`);
console.log("store    cells  accepted  coverage   wrong-shown   wrong-rate   over-rejected");
const total = blank();
for (const store of [...perStore.keys()].sort()) {
  const t = perStore.get(store)!;
  for (const k of Object.keys(total) as Array<keyof Tally>) total[k] += t[k];
  console.log(
    `${store.padEnd(8)} ${String(t.cells).padStart(5)}  ${String(t.accepted).padStart(8)}  ` +
      `${pct(t.accepted, t.cells).padStart(7)}   ${String(t.wrongShown).padStart(11)}   ` +
      `${pct(t.wrongShown, t.accepted).padStart(9)}   ${String(t.overRejected).padStart(13)}`,
  );
}
console.log(
  `${"ALL".padEnd(8)} ${String(total.cells).padStart(5)}  ${String(total.accepted).padStart(8)}  ` +
    `${pct(total.accepted, total.cells).padStart(7)}   ${String(total.wrongShown).padStart(11)}   ` +
    `${pct(total.wrongShown, total.accepted).padStart(9)}   ${String(total.overRejected).padStart(13)}`,
);
if (detail.length > 0) {
  console.log(`\nshowing ${detail.length} of ${detail.length} flagged cells:`);
  for (const line of detail) console.log(line);
}
