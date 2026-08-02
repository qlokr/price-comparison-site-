/**
 * Phase 0 of the category-wide coverage audit: what the captures actually
 * cover, per catalogue category, and where the real-title corpus is least
 * informed rather than merely least captured.
 *
 *   npm run --silent audit:coverage
 *
 * Reads `tmp/captures/` and `scripts/real-corpus-truth.tsv` only. No network,
 * no store request, no cache read — every number here replays from disk.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { PRODUCTS } from "../src/lib/products.ts";
import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import { htmlCandidateRows, scoreMatch, trustsBrandField } from "../src/lib/scrape/priceFetcher.ts";
import { matchesToken, tokenizeForMatch } from "../src/lib/scrape/tokenVariants.ts";
import { normalize } from "../src/lib/search.ts";
import type { Category, StoreId } from "../src/lib/types.ts";

const STORES: StoreId[] = ["amazon", "jarir", "noon", "extra"];
const CATEGORIES: Category[] = [
  "smartphones", "laptops", "tablets", "headphones", "monitors", "keyboards",
  "mice", "gaming", "wearables", "cameras", "components", "storage", "tv",
  "home", "accessories",
];

const truth = new Map<string, "accept" | "reject">();
for (const line of readFileSync("scripts/real-corpus-truth.tsv", "utf8").split(/\r?\n/)) {
  if (!line.trim() || line.startsWith("#")) continue;
  const [id, store, title, verdict] = line.split("\t");
  if (verdict === "accept" || verdict === "reject") truth.set(`${id}|${store}|${title}`, verdict);
}

/**
 * The same gate `corpus:real` uses: a row is a *candidate* for a product only
 * if it names it. Without it every product meets every row and the matrix is
 * 681 × 546 noise.
 */
function namesTheProduct(title: string, product: (typeof PRODUCTS)[number]): boolean {
  const tokens = new Set(tokenizeForMatch(title));
  const text = normalize(title);
  const identity = tokenizeForMatch(product.name).filter((t) => t.length > 1);
  const hits = identity.filter((t) => matchesToken(t, tokens, text)).length;
  return identity.length > 0 && hits / identity.length >= 0.5;
}

/** Which store wrote a capture, and how many rows it holds. */
type Page = { file: string; store: StoreId; rows: Array<{ name: string; brand?: string }>; bytes: number };
const pages: Page[] = [];
for (const file of readdirSync("tmp/captures").sort()) {
  const store = STORES.find((s) => file.startsWith(s));
  if (!store) continue;
  const config = STORE_SCRAPE_CONFIG[store];
  const raw = readFileSync(`tmp/captures/${file}`, "utf8");
  const parsed = config.jsonSearch
    ? config.jsonSearch.extract(JSON.parse(raw))
    : config.extractFromHtml
      ? config.extractFromHtml(raw)
      : htmlCandidateRows(raw, config, 200);
  pages.push({
    file,
    store,
    rows: parsed.filter((r, i, all) => all.findIndex((o) => o.name === r.name) === i),
    bytes: statSync(`tmp/captures/${file}`).size,
  });
}

type Cell = { candidates: number; accepted: number; classified: number; wrong: number };
const blank = (): Cell => ({ candidates: 0, accepted: 0, classified: 0, wrong: 0 });

const byCategory = new Map<string, Cell>();
const byCategoryStore = new Map<string, Cell>();
/** Products with at least one candidate row anywhere — "has any evidence". */
const seen = new Map<string, Set<string>>();
const acceptedProducts = new Map<string, Set<string>>();
/** rule -> category -> products it rejected a candidate row for. */
const rejectRule = new Map<string, Map<string, Set<string>>>();
/** Which pages hold rows for a category at all. */
const pagesFor = new Map<string, Set<string>>();

for (const page of pages) {
  for (const product of PRODUCTS) {
    for (const row of page.rows) {
      const title = row.name;
      if (!namesTheProduct(title, product)) continue;
      const c = product.category;
      const cell = byCategory.get(c) ?? blank();
      const cs = byCategoryStore.get(`${c}|${page.store}`) ?? blank();
      cell.candidates += 1;
      cs.candidates += 1;
      (seen.get(c) ?? seen.set(c, new Set()).get(c)!).add(product.id);
      (pagesFor.get(c) ?? pagesFor.set(c, new Set()).get(c)!).add(page.file);

      // The brand field, gated exactly as `explainSelection` gates it. A
      // diagnostic that hands the matcher less than production does measures
      // the diagnostic.
      const result = scoreMatch(
        product.name,
        title,
        true,
        product.baseModel,
        trustsBrandField(page.store) ? row.brand : undefined,
      );
      const expected = truth.get(`${product.id}|${page.store}|${normalize(title)}`);
      if (result.reject) {
        const rule = result.reject.split(":")[0];
        const perCat = rejectRule.get(rule) ?? rejectRule.set(rule, new Map()).get(rule)!;
        (perCat.get(c) ?? perCat.set(c, new Set()).get(c)!).add(product.id);
      } else {
        cell.accepted += 1;
        cs.accepted += 1;
        (acceptedProducts.get(c) ?? acceptedProducts.set(c, new Set()).get(c)!).add(product.id);
        if (expected) {
          cell.classified += 1;
          cs.classified += 1;
          if (expected === "reject") {
            cell.wrong += 1;
            cs.wrong += 1;
          }
        }
      }
      byCategory.set(c, cell);
      byCategoryStore.set(`${c}|${page.store}`, cs);
    }
  }
}

const productsIn = (c: string) => PRODUCTS.filter((p) => p.category === c).length;

console.log("=".repeat(100));
console.log("CAPTURES ON DISK");
console.log("=".repeat(100));
console.log("file                              store    rows    KB");
for (const p of pages) {
  console.log(
    `${p.file.padEnd(34)}${p.store.padEnd(9)}${String(p.rows.length).padStart(4)}${String(Math.round(p.bytes / 1024)).padStart(7)}`,
  );
}
console.log(`showing ${pages.length} of ${pages.length} pages, ${pages.reduce((n, p) => n + p.rows.length, 0)} distinct rows`);

console.log();
console.log("=".repeat(100));
console.log("COVERAGE PER CATEGORY  (pages = captures holding any row that names a product in it)");
console.log("=".repeat(100));
console.log("category      products  pages  stores                  cand  accepted  products-with-a-row  classified  wrong");
for (const c of CATEGORIES) {
  const cell = byCategory.get(c) ?? blank();
  const files = pagesFor.get(c) ?? new Set();
  const stores = [...new Set([...files].map((f) => STORES.find((s) => f.startsWith(s))!))].sort();
  console.log(
    c.padEnd(14) +
      String(productsIn(c)).padStart(8) +
      String(files.size).padStart(7) +
      "  " +
      (stores.join(",") || "—").padEnd(22) +
      String(cell.candidates).padStart(6) +
      String(cell.accepted).padStart(10) +
      String(acceptedProducts.get(c)?.size ?? 0).padStart(21) +
      String(cell.classified).padStart(12) +
      String(cell.wrong).padStart(7),
  );
}

console.log();
console.log("=".repeat(100));
console.log("CATEGORY x STORE — accepted rows (wrong)");
console.log("=".repeat(100));
console.log("category      " + STORES.map((s) => s.padStart(12)).join(""));
for (const c of CATEGORIES) {
  const cells = STORES.map((s) => byCategoryStore.get(`${c}|${s}`));
  console.log(
    c.padEnd(14) +
      cells
        .map((cell) => (cell && cell.candidates ? `${cell.accepted}(${cell.wrong})` : "—"))
        .map((s) => s.padStart(12))
        .join(""),
  );
}

console.log();
console.log("=".repeat(100));
console.log("RULE x CATEGORY — products whose candidate rows a rule rejects");
console.log("=".repeat(100));
const ranked = [...rejectRule.entries()]
  .map(([rule, perCat]) => ({
    rule,
    total: new Set([...perCat.values()].flatMap((s) => [...s])).size,
    perCat,
  }))
  .sort((a, b) => b.total - a.total);
console.log("rule                products  top categories");
for (const r of ranked) {
  const top = [...r.perCat.entries()]
    .sort((a, b) => b[1].size - a[1].size)
    .slice(0, 5)
    .map(([c, s]) => `${c}=${s.size}`)
    .join(" ");
  console.log(r.rule.padEnd(20) + String(r.total).padStart(8) + "  " + top);
}
console.log(`showing ${ranked.length} of ${ranked.length} rules`);
