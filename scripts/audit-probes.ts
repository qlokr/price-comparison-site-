/**
 * What an empty cell actually means, on the pages we asked *for that product*.
 *
 *   npm run --silent audit:probes
 *
 * `diag:empty` states that "the store does not carry it" is not decidable from
 * a capture. That is true of an arbitrary capture and **false of a probe** — a
 * page fetched with this product's own query. There the returned rows are
 * evidence about the *search*, not just about the catalogue:
 *
 *   - a page of same-brand near-neighbours means the store understood the query
 *     and does not stock this SKU. Nothing here can fix that.
 *   - a page of unrelated stock means the store's search did not parse what we
 *     sent. eXtra answered `WD Blue SN580 NVMe SSD 1TB` with a Tefal steam iron,
 *     an air purifier and four MacBooks — every one of them *blue*. That is
 *     ours to fix, in `buildSearchUrl`, and no matcher change touches it.
 *
 * The split is printed with its evidence — brand hits, identity-token overlap,
 * and the top rows — so the judgement stays visible rather than hidden behind a
 * threshold.
 */
import { readFileSync, readdirSync } from "node:fs";
import { PRODUCTS } from "../src/lib/products.ts";
import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import { htmlCandidateRows, scoreMatch, trustsBrandField } from "../src/lib/scrape/priceFetcher.ts";
import { tokenizeForMatch } from "../src/lib/scrape/tokenVariants.ts";
import { ACCESSORY_TERMS } from "../src/lib/search.ts";
import type { StoreId } from "../src/lib/types.ts";

const STORES: StoreId[] = ["amazon", "jarir", "noon", "extra"];

/**
 * Captures whose filename is not a product id, mapped by hand.
 *
 * Every capture written by `capture:pages` is named `<store>-<product-id>`, so
 * this covers only the older probes taken through `try:store`, whose slug came
 * from the query text. Best-effort and stated as such: a wrong mapping here
 * shows up as a probe whose own product does not match its own page, which is
 * exactly the thing this tool reports, so it cannot hide.
 */
const LEGACY: Record<string, string> = {
  "amazon-airpodspro2": "airpods-pro-2-usbc",
  "amazon-apple-watch-11": "apple-watch-series-11-46",
  "amazon-echoshow8": "amazon-echo-show-8",
  "amazon-galaxy-s25": "galaxy-s25-128",
  "amazon-hyperx-cloud3": "hyperx-cloud-iii-wireless",
  "extra-cloud3": "hyperx-cloud-iii-wireless",
  "extra-iphone-16": "iphone-16-128",
  "extra-macbook-air-13-m4": "macbook-air-13-m4",
  "extra-mx-master-3s": "logitech-mx-master-3s",
  "extra-ps5-pro": "ps5-pro-2tb",
  "extra-qn90d-65": "samsung-qn90d-65",
  "jarir-apple-watch-11": "apple-watch-series-11-46",
  "jarir-odyssey": "samsung-odyssey-g7-32",
  "noon-ankerprime-cases": "anker-prime-powerbank-20000",
  "noon-galaxy-s25": "galaxy-s25-128",
  "noon-hyperx-cloud3": "hyperx-cloud-iii-wireless",
  "noon-rtx4070": "gpu-rtx-4070-12gb",
};

type Probe = {
  store: StoreId;
  product: (typeof PRODUCTS)[number];
  rows: Array<{ name: string; brand?: string }>;
  accepted: number;
  brandHits: number;
  /** Rows sharing two or more identity tokens with the query. */
  relatedHits: number;
  /**
   * Rows that name an accessory type.
   *
   * The dimension the brand/identity split misses entirely: amazon's page for
   * `AirPods Pro 2` is 100% on-topic and 0% AirPods — 46 rows of cases, ear
   * hooks and replacement tips. amazon stocks the earbuds; its search ranked
   * the accessories above them for our query. That is a third cause, and it is
   * the one query construction can actually move.
   */
  accessoryHits: number;
};

const probes: Probe[] = [];

for (const file of readdirSync("tmp/captures").sort()) {
  const store = STORES.find((s) => file.startsWith(s));
  if (!store) continue;
  const stem = file.replace(/\.(json|html)$/, "");
  const id = LEGACY[stem] ?? stem.slice(store.length + 1);
  const product = PRODUCTS.find((p) => p.id === id);
  if (!product) {
    console.log(`# unmapped capture, skipped: ${file}`);
    continue;
  }

  const config = STORE_SCRAPE_CONFIG[store];
  const raw = readFileSync(`tmp/captures/${file}`, "utf8");
  const parsed = config.jsonSearch
    ? config.jsonSearch.extract(JSON.parse(raw))
    : config.extractFromHtml
      ? config.extractFromHtml(raw)
      : htmlCandidateRows(raw, config, 200);
  const seenRow = new Set<string>();
  const rows = parsed.filter((r) => !seenRow.has(r.name) && seenRow.add(r.name));

  const brand = tokenizeForMatch(product.brand);
  /** Identity tokens worth counting — brand and one-character noise dropped. */
  const identity = tokenizeForMatch(product.name).filter(
    (t) => t.length > 2 && !brand.includes(t),
  );

  probes.push({
    store,
    product,
    rows,
    // Passes the store's brand field, gated as `explainSelection` gates it.
    accepted: rows.filter(
      (r) =>
        !scoreMatch(
          product.name,
          r.name,
          true,
          product.baseModel,
          trustsBrandField(store) ? r.brand : undefined,
        ).reject,
    ).length,
    brandHits: rows.filter((r) => {
      const t = new Set(tokenizeForMatch(r.name));
      return brand.some((b) => t.has(b));
    }).length,
    relatedHits: rows.filter((r) => {
      const t = new Set(tokenizeForMatch(r.name));
      return identity.filter((token) => t.has(token)).length >= 2;
    }).length,
    accessoryHits: rows.filter((r) =>
      tokenizeForMatch(r.name).some(
        (t) => ACCESSORY_TERMS.has(t) || (t.endsWith("s") && ACCESSORY_TERMS.has(t.slice(0, -1))),
      ),
    ).length,
  });
}

const empty = probes.filter((p) => p.accepted === 0);
const share = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(0)}%` : "—");

console.log("=".repeat(104));
console.log(`PROBES — showing ${probes.length} of ${probes.length}; ${empty.length} produced no accepted row`);
console.log("=".repeat(104));
console.log("store   product                          rows  acc  brand%  related%  acc-rows%  verdict");
for (const p of [...probes].sort((a, b) => a.accepted - b.accepted)) {
  const brandShare = p.rows.length ? p.brandHits / p.rows.length : 0;
  const relShare = p.rows.length ? p.relatedHits / p.rows.length : 0;
  const accShare = p.rows.length ? p.accessoryHits / p.rows.length : 0;
  const verdict =
    p.accepted > 0
      ? "priced"
      : p.rows.length === 0
        ? "(e) nothing parsed"
        : accShare >= 0.5 && p.product.family === "device"
          ? "(d3) ACCESSORY FLOOD — search ranked accessories over the device"
          : brandShare >= 0.5 || relShare >= 0.5
            ? "(d1) on-topic page — store does not stock it"
            : "(d2) OFF-TOPIC page — the store's search missed our query";
  console.log(
    p.store.padEnd(8) +
      p.product.id.padEnd(33) +
      String(p.rows.length).padStart(4) +
      String(p.accepted).padStart(5) +
      share(p.brandHits, p.rows.length).padStart(8) +
      share(p.relatedHits, p.rows.length).padStart(10) +
      share(p.accessoryHits, p.rows.length).padStart(11) +
      "  " +
      verdict,
  );
}

const flood = empty.filter(
  (p) => p.rows.length > 0 && p.product.family === "device" && p.accessoryHits / p.rows.length >= 0.5,
);
const offTopic = empty.filter(
  (p) =>
    p.rows.length > 0 &&
    !flood.includes(p) &&
    p.brandHits / p.rows.length < 0.5 &&
    p.relatedHits / p.rows.length < 0.5,
);
console.log();
console.log(
  `empty cells: ${empty.length} of ${probes.length} probes · ` +
    `(d1) store does not stock it: ${empty.length - offTopic.length - flood.length} · ` +
    `(d2) store's search missed our query: ${offTopic.length} · ` +
    `(d3) accessories ranked over the device: ${flood.length}`,
);
/**
 * Store-search coverage: of the products we actually asked a store about, on
 * how many did its own search surface the thing at all?
 *
 * **The denominator is probes, not the catalogue, and the difference is the
 * whole honesty of this table.** "What fraction of 681 products does amazon's
 * search surface" is not answerable from disk and not answerable without ~2700
 * requests. What *is* answerable is the same question over the products
 * somebody has already probed, and that is what this reports. A category with
 * one probe has a coverage of 0% or 100% and neither number means anything —
 * the `probes` column is there so nobody reads a rate off a sample of one.
 *
 * `surfaced` counts a probe with at least one accepted row, which is the
 * shopper-visible outcome: a price appeared. It therefore folds the matcher in
 * — a page that held the product and lost it to a guard counts as not
 * surfaced. That is deliberate. The (d1/d2/d3) split above is where the cause
 * is separated; this table is the headline number.
 */
const catOf = new Map<string, Probe[]>();
const storeOf = new Map<string, Probe[]>();
for (const p of probes) {
  (catOf.get(p.product.category) ?? catOf.set(p.product.category, []).get(p.product.category)!).push(p);
  (storeOf.get(p.store) ?? storeOf.set(p.store, []).get(p.store)!).push(p);
}
const rate = (rows: Probe[]) => {
  const ok = rows.filter((r) => r.accepted > 0).length;
  return `${`${ok}/${rows.length}`.padEnd(6)}${share(ok, rows.length).padStart(4)}`;
};

console.log();
console.log("=".repeat(104));
console.log("STORE-SEARCH COVERAGE — of products probed, how many did the store surface");
console.log("=".repeat(104));
console.log("store     probed  surfaced");
for (const store of STORES) {
  const rows = storeOf.get(store) ?? [];
  if (rows.length === 0) {
    console.log(`${store.padEnd(10)}${String(0).padStart(6)}  (never probed)`);
    continue;
  }
  console.log(`${store.padEnd(10)}${String(rows.length).padStart(6)}  ${rate(rows)}`);
}
console.log(`${"ALL".padEnd(10)}${String(probes.length).padStart(6)}  ${rate(probes)}`);

console.log();
console.log("category        probes  surfaced   stores");
const cats = [...catOf.entries()].sort((a, b) => b[1].length - a[1].length);
for (const [cat, rows] of cats) {
  console.log(
    cat.padEnd(16) +
      String(rows.length).padStart(6) +
      "  " +
      rate(rows).padEnd(11) +
      [...new Set(rows.map((r) => r.store))].sort().join(","),
  );
}
console.log(`showing ${cats.length} of ${cats.length} categories with a probe`);
const unprobed = [...new Set(PRODUCTS.map((p) => p.category))].filter((c) => !catOf.has(c));
console.log(
  `${unprobed.length} categories have NO probe at all and therefore no coverage number: ` +
    `${unprobed.join(", ") || "(none)"}`,
);

console.log();
console.log("(d2)/(d3) detail — what the store returned instead, and what we sent:");
for (const p of [...offTopic, ...flood]) {
  console.log(`\n  ${p.store} · ${p.product.id} · sent «${p.product.name}»`);
  for (const row of p.rows.slice(0, 4)) console.log(`      ${row.name.replace(/\s+/g, " ").slice(0, 92)}`);
  console.log(`      showing ${Math.min(4, p.rows.length)} of ${p.rows.length}`);
}
