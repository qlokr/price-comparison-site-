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
import { htmlCandidateRows, scoreMatch } from "../src/lib/scrape/priceFetcher.ts";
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
  rows: string[];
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
  const rows = [...new Set(parsed.map((r) => r.name))];

  const brand = tokenizeForMatch(product.brand);
  /** Identity tokens worth counting — brand and one-character noise dropped. */
  const identity = tokenizeForMatch(product.name).filter(
    (t) => t.length > 2 && !brand.includes(t),
  );

  probes.push({
    store,
    product,
    rows,
    accepted: rows.filter((r) => !scoreMatch(product.name, r, true, product.baseModel).reject).length,
    brandHits: rows.filter((r) => {
      const t = new Set(tokenizeForMatch(r));
      return brand.some((b) => t.has(b));
    }).length,
    relatedHits: rows.filter((r) => {
      const t = new Set(tokenizeForMatch(r));
      return identity.filter((token) => t.has(token)).length >= 2;
    }).length,
    accessoryHits: rows.filter((r) =>
      tokenizeForMatch(r).some(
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
console.log();
console.log("(d2)/(d3) detail — what the store returned instead, and what we sent:");
for (const p of [...offTopic, ...flood]) {
  console.log(`\n  ${p.store} · ${p.product.id} · sent «${p.product.name}»`);
  for (const row of p.rows.slice(0, 4)) console.log(`      ${row.replace(/\s+/g, " ").slice(0, 92)}`);
  console.log(`      showing ${Math.min(4, p.rows.length)} of ${p.rows.length}`);
}
