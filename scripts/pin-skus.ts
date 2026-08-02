/**
 * Which SKUs can be pinned from evidence already on disk, and which cannot.
 *
 *   npm run --silent pin:skus              # the report
 *   npm run pin:skus -- --write            # append the pinnable ones
 *   npm run pin:skus -- --show amazon      # every candidate for one store
 *
 * **A pin is the structural fix for the largest class of empty cell.** Two
 * thirds of empty cells are the store's own search not surfacing the product
 * (`audit:probes`), and no matcher change reaches those: the correct row is not
 * on the page to be matched. A known SKU calls the product page directly, so
 * every search-path failure mode — the row past the cap, the accessory flood,
 * the store reading `WD` as "water dispenser" — becomes structurally impossible.
 *
 * **Fetches nothing.** `discover:skus` searches each store once per product,
 * which is 681 requests across four stores and the fastest way to get banned.
 * Every capture already on disk was paid for once; this reads them again for
 * free. That is also why the yield is bounded by what happens to be captured
 * rather than by the catalogue — see the "unreachable" line in the report.
 *
 * ## What makes a row pinnable
 *
 * The bar is deliberately higher than "the matcher accepted it", because a
 * wrong pin is strictly worse than no pin: an empty cell is honest, while a pin
 * silently sends every future fetch to the wrong product page and no search
 * result can ever correct it. Four conditions, all required:
 *
 *  - **The production path chose it.** `explainSelection` is the same function
 *    the fetcher calls, at the same per-store row cap, so a pin is the row the
 *    pipeline would have picked — not a row some looser diagnostic liked.
 *  - **`confidence === "high"`.** The listing positively stated brand, family
 *    and a model code. `medium` is shown to shoppers under «تطابق محتمل», which
 *    is an honest hedge on a price and not a basis for a permanent identity.
 *  - **`exactVariant`.** A relaxed-pass row is the right model in the wrong
 *    capacity. Pinning it would freeze the wrong configuration forever.
 *  - **No conflict.** Two captures naming two different SKUs for one
 *    (product × store) means the evidence disagrees with itself, and the tie
 *    cannot be broken from disk. Those are reported as manual, never guessed.
 *
 * `externalId` comes from `config.extractId` over the row's own href, so it is
 * always read off a real URL — the constraint `store-skus.ts` states. A
 * fabricated SKU is a hard 404 for a shopper; `undefined` degrades to a search.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { PRODUCTS } from "../src/lib/products.ts";
import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import type { RawCandidate, StoreScrapeConfig } from "../src/lib/scrape/storeSelectors.ts";
import { explainSelection, htmlCandidateRows } from "../src/lib/scrape/priceFetcher.ts";
import { STORE_SKUS } from "../src/lib/data/store-skus.ts";
import { DISCOVERED_SKUS } from "../src/lib/data/discovered-skus.ts";
import { normalize } from "../src/lib/search.ts";
import type { StoreId } from "../src/lib/types.ts";

/**
 * The hand-classified verdicts `corpus:real` measures against.
 *
 * **This is the guard that matters most here**, and `confidence` is not a
 * substitute for it. A `high`-confidence row has stated a brand, a family and a
 * code — it has *not* been checked against the query by anybody. The first run
 * of this report offered to pin amazon's `Sony Alpha A7 III` as `philips-243v7-24`
 * and noon's `Colorful RTX 4070` as two different graphics cards, all at `high`.
 *
 * A wrong pin is the worst outcome this script can produce: it is permanent,
 * invisible, and it defeats the search path that would otherwise have
 * self-corrected. So a row a human has already marked `reject` is never
 * pinnable, whatever the matcher and the confidence rule think of it.
 */
const truth = new Map<string, "accept" | "reject">();
for (const line of readFileSync("scripts/real-corpus-truth.tsv", "utf8").split(/\r?\n/)) {
  if (!line.trim() || line.startsWith("#")) continue;
  const [pid, store, key, verdict] = line.split("\t");
  if (verdict === "accept" || verdict === "reject") truth.set(`${pid}|${store}|${key}`, verdict);
}

const STORES: StoreId[] = ["amazon", "jarir", "noon", "extra"];

/**
 * The per-store row cap the fetcher actually applies. Reading past it would
 * report pins the pipeline could never have produced — the same reason
 * `diag:selection` keeps this list rather than parsing everything.
 */
const PRODUCTION_LIMIT: Record<StoreId, number> = {
  amazon: 12,
  jarir: 50,
  noon: Number.POSITIVE_INFINITY,
  extra: 50,
  aliexpress: Number.POSITIVE_INFINITY,
};

function rowsFrom(file: string, config: StoreScrapeConfig, limit: number): RawCandidate[] {
  const raw = readFileSync(`tmp/captures/${file}`, "utf8");
  if (config.jsonSearch) return config.jsonSearch.extract(JSON.parse(raw)).slice(0, limit);
  if (config.extractFromHtml) return config.extractFromHtml(raw).slice(0, limit);
  return htmlCandidateRows(raw, config, limit);
}

interface Candidate {
  pid: string;
  store: StoreId;
  sku: string;
  title: string;
  confidence: string;
  exactVariant: boolean;
  pass: string;
  file: string;
}

const candidates: Candidate[] = [];
let pages = 0;

for (const file of readdirSync("tmp/captures").sort()) {
  const store = STORES.find((s) => file.startsWith(s));
  if (!store) continue;
  const config = STORE_SCRAPE_CONFIG[store];
  const cap = PRODUCTION_LIMIT[store];
  const rows = rowsFrom(file, config, cap === Number.POSITIVE_INFINITY ? 200 : cap);
  if (rows.length === 0) continue;
  pages += 1;

  for (const product of PRODUCTS) {
    const trace = explainSelection(
      rows,
      config,
      product.name,
      product.basePrice,
      product.baseModel,
      product.category,
    );
    const chosen = trace.chosen;
    if (!chosen?.externalId) continue;
    candidates.push({
      pid: product.id,
      store,
      sku: chosen.externalId,
      title: chosen.name.replace(/\s+/g, " ").trim(),
      confidence: chosen.confidence ?? "unknown",
      exactVariant: chosen.exactVariant,
      pass: trace.pass,
      file,
    });
  }
}

// ---------------------------------------------------------------------------

const alreadyPinned = (pid: string, store: StoreId) =>
  Boolean(STORE_SKUS[pid]?.[store] ?? DISCOVERED_SKUS[pid]?.[store]?.sku);

/** (product × store) -> every SKU the captures propose for it. */
const byCell = new Map<string, Candidate[]>();
for (const c of candidates) {
  const key = `${c.pid}|${c.store}`;
  (byCell.get(key) ?? byCell.set(key, []).get(key)!).push(c);
}

type Reason =
  | "pinnable"
  | "unverified"
  | "hand-rejected"
  | "already-pinned"
  | "conflict"
  | "low-confidence"
  | "variant";
const verdicts = new Map<string, { reason: Reason; pick: Candidate; skus: string[] }>();

for (const [key, group] of byCell) {
  const skus = [...new Set(group.map((c) => c.sku))];
  const pick = group[0];
  const verdictOf = (c: Candidate) => truth.get(`${c.pid}|${c.store}|${normalize(c.title)}`);
  let reason: Reason;
  if (alreadyPinned(pick.pid, pick.store)) reason = "already-pinned";
  else if (skus.length > 1) reason = "conflict";
  else if (group.some((c) => verdictOf(c) === "reject")) reason = "hand-rejected";
  else if (!group.some((c) => c.exactVariant && c.pass === "exact")) reason = "variant";
  else if (!group.some((c) => c.confidence === "high" && c.exactVariant && c.pass === "exact")) {
    reason = "low-confidence";
  } else if (!group.some((c) => verdictOf(c) === "accept")) reason = "unverified";
  else reason = "pinnable";
  const best = group.find((c) => c.confidence === "high" && c.exactVariant) ?? pick;
  verdicts.set(key, { reason, pick: best, skus });
}

const of = (reason: Reason) => [...verdicts.values()].filter((v) => v.reason === reason);
const pinnable = of("pinnable");

// ---------------------------------------------------------------------------

const w = (n: number, pad = 6) => String(n).padStart(pad);

console.log("=".repeat(94));
console.log("SKU PINNING — what can be pinned from evidence already on disk");
console.log("=".repeat(94));
console.log(
  `read ${pages} captures, ${candidates.length} (product × store × page) rows the production ` +
    `path chose\nno store was contacted — every number replays from tmp/captures\n`,
);

console.log("store      cells  pinnable  unverif  hand-rej  already  conflict  low-conf  variant");
const line = (label: string, rows: Array<{ reason: Reason }>) => {
  const count = (r: Reason) => rows.filter((v) => v.reason === r).length;
  console.log(
    label.padEnd(11) +
      w(rows.length, 5) +
      w(count("pinnable"), 10) +
      w(count("unverified"), 9) +
      w(count("hand-rejected"), 10) +
      w(count("already-pinned"), 9) +
      w(count("conflict"), 10) +
      w(count("low-confidence"), 10) +
      w(count("variant"), 9),
  );
};
for (const store of STORES) {
  line(store, [...verdicts.entries()].filter(([k]) => k.endsWith(`|${store}`)).map(([, v]) => v));
}
line("TOTAL", [...verdicts.values()]);
console.log(
  `\npinnable   = production path chose it, confidence high, exact variant, and a human\n` +
    `             classified that exact title as a match in real-corpus-truth.tsv\n` +
    `unverified = same, but nobody has classified the title. Auto-pinning these would\n` +
    `             pin the matcher's own verdict, which is the mistake cell-truth.tsv\n` +
    `             and real-corpus-truth.tsv both exist to prevent. Classify, then pin.\n` +
    `hand-rejected = a human marked this exact title wrong. Never pinnable.`,
);

/**
 * The denominator that matters. A cell is only *reachable* from disk if some
 * capture holds a row for it; the rest cannot be pinned by any amount of
 * re-reading, and saying so is the difference between "we pinned what we could"
 * and "we pinned 3% of the catalogue".
 */
const grid = PRODUCTS.length * STORES.length;
const pinnedProducts = new Set(pinnable.map((v) => v.pick.pid));
console.log();
console.log("=".repeat(94));
console.log("WHAT REMAINS MANUAL");
console.log("=".repeat(94));
console.log(`full grid                ${w(grid)}  (${PRODUCTS.length} products × ${STORES.length} stores)`);
console.log(`reachable from captures  ${w(verdicts.size)}  a capture holds a chosen row for this cell`);
console.log(`  of which pinnable      ${w(pinnable.length)}  covering ${pinnedProducts.size} distinct products`);
console.log(
  `unreachable from disk    ${w(grid - verdicts.size)}  no capture names the product — needs ` +
    `discover:skus (a request per cell) or a human`,
);
console.log(
  `\nCaptures are the bound, not the matcher: ${pages} pages were taken for ~${pages} queries, ` +
    `so\nthe reachable set is roughly "products someone already probed". Pinning the whole\n` +
    `catalogue is a ${grid}-request spend and a ban-risk decision, not a code change.`,
);

for (const [label, reason] of [
  ["HAND-REJECTED — a human marked this title wrong; pinning it would make it permanent", "hand-rejected"],
  ["CONFLICT — two captures, two SKUs; the tie cannot be broken from disk", "conflict"],
  ["LOW CONFIDENCE — chosen but the title did not state brand/family/code", "low-confidence"],
  ["VARIANT — right model, wrong capacity; pinning would freeze it", "variant"],
  ["UNVERIFIED — classify these in real-corpus-truth.tsv and they become pinnable", "unverified"],
] as const) {
  const rows = of(reason);
  if (rows.length === 0) continue;
  console.log(`\n--- ${label} (${rows.length}) ---`);
  for (const v of rows) {
    console.log(`  ${v.pick.pid.padEnd(30)} ${v.pick.store.padEnd(8)} ${v.skus.join(" / ")}`);
    console.log(`      « ${v.pick.title} »`);
  }
}

const show = process.argv[process.argv.indexOf("--show") + 1];
if (process.argv.includes("--show")) {
  const rows = pinnable.filter((v) => !show || v.pick.store === show);
  console.log(`\n--- PINNABLE (showing ${rows.length} of ${pinnable.length}) ---`);
  for (const v of rows) {
    console.log(
      `  ${v.pick.pid.padEnd(30)} ${v.pick.store.padEnd(8)} ${v.pick.sku.padEnd(24)} ${v.pick.confidence}`,
    );
    console.log(`      « ${v.pick.title} »`);
  }
}

/**
 * Written to the **discovered** file, never to `store-skus.ts`.
 *
 * These are machine-derived, and the whole point of the two-file split is that
 * a guessed id is never confused with one a human opened the page to verify.
 * `skuFor` already prefers the hand-entered map, so a bad row here is
 * correctable by one line in the curated file.
 */
if (process.argv.includes("--write")) {
  const merged: Record<string, Record<string, unknown>> = JSON.parse(JSON.stringify(DISCOVERED_SKUS));
  const today = new Date().toISOString().slice(0, 10);
  for (const v of pinnable) {
    (merged[v.pick.pid] ??= {})[v.pick.store] = {
      sku: v.pick.sku,
      matchedName: v.pick.title,
      exact: v.pick.exactVariant,
      at: today,
    };
  }
  const header = readFileSync("src/lib/data/discovered-skus.ts", "utf8").split(
    "export const DISCOVERED_SKUS",
  )[0];
  writeFileSync(
    "src/lib/data/discovered-skus.ts",
    `${header}export const DISCOVERED_SKUS: Record<string, Partial<Record<StoreId, DiscoveredEntry>>> = ${JSON.stringify(merged, null, 2)};\n`,
    "utf8",
  );
  console.log(`\nwrote ${pinnable.length} pins to src/lib/data/discovered-skus.ts`);
}
