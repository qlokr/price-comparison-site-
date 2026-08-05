/**
 * Phase 0: is a per-row **brand** field reachable from each store's SEARCH
 * response, using only captures already on disk? Contacts nothing.
 *
 * The question is not "does a brand appear in the title" — the matcher already
 * reads that, softly, and that is exactly what let an unbranded Hisense row
 * confirm Samsung. It is whether the store publishes the manufacturer as a
 * *field*, separately from the title, and whether that field names the
 * **manufacturer** or the **seller**. On a marketplace those differ, and a
 * field that is authoritative on one store is misleading on another.
 *
 *   npm run audit:brandfield             # matrix + 10 examples per store
 *   npm run audit:brandfield -- --all    # every row
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import * as cheerio from "cheerio";

const CAPTURES = join(process.cwd(), "tmp", "captures");
const LIMIT = process.argv.includes("--all") ? Number.MAX_SAFE_INTEGER : 10;

interface Row {
  title: string;
  brand?: string;
  seller?: string;
  file: string;
}

const trim = (s: string) => s.replace(/\s+/g, " ").trim();

/* ── amazon: the brand byline ────────────────────────────────────────────
 * storeSelectors.ts already records the split as a *trap* for name
 * extraction — "<h2> holds only the brand ('ASUS') and the real title lives
 * in the link beside it". That same split is the brand field.
 */
function amazonRows(html: string, file: string): Row[] {
  const $ = cheerio.load(html);
  const out: Row[] = [];
  $("div[data-component-type='s-search-result']").each((_, el) => {
    const row = $(el);
    const title = trim(
      row.find("a.s-line-clamp-4, a.s-line-clamp-3, a.s-line-clamp-2").first().text(),
    );
    if (!title) return;
    const h2 = trim(row.find("h2").first().text());
    // When amazon has no registered brand for a listing it renders the title
    // in the <h2> instead. Equality is the tell, and it is absence, not a
    // different value — so it stays silent rather than conflicting.
    out.push({ title, brand: h2 && h2 !== title ? h2 : undefined, file });
  });
  return out;
}

/* ── noon: the flight payload's `hits` array ─────────────────────────────
 * noon's ld+json ItemList carries names and SKUs and no brand. The React
 * Flight payload embedded in the same page carries a `hits` array where every
 * row has `brand` **and** `store_name` — manufacturer and seller as two
 * separate fields, which is the distinction Phase 0 exists to check.
 *
 * Not JSON: minified JS with `$R[n]=` back-references, so it is read by regex
 * the same way `noonExtract.ts` reads the DOM.
 */
const STR = '"(?:[^"\\\\]|\\\\.)*"';
const NOON_HIT = new RegExp(
  `sku:"([NZ][A-Z0-9]{6,})",sku_config:"[^"]*",brand:(null|\\$R\\[\\d+\\]=${STR}|${STR}),` +
    `name:(?:\\$R\\[\\d+\\]=)?(${STR})`,
  "g",
);
const unref = (s: string) => JSON.parse(s.replace(/^\$R\[\d+\]=/, "")) as string;

function noonRows(html: string, file: string): Row[] {
  const out: Row[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(NOON_HIT)) {
    if (seen.has(m[1])) continue;
    seen.add(m[1]);
    const tail = html.slice(m.index, m.index + 6000);
    out.push({
      title: unref(m[3]),
      brand: m[2] === "null" ? undefined : unref(m[2]),
      seller: /store_name:(?:\$R\[\d+\]=)?"([^"]*)"/.exec(tail)?.[1],
      file,
    });
  }
  return out;
}

/* ── jarir ──────────────────────────────────────────────────────────────── */
function jarirRows(payload: any, file: string): Row[] {
  return (payload?.response?.results ?? []).map((r: any) => ({
    title: trim(r?.value ?? ""),
    brand: r?.data?.metadata?.brand || undefined,
    file,
  }));
}

/* ── extra ──────────────────────────────────────────────────────────────── */
function extraRows(payload: any, file: string): Row[] {
  return (payload?.response?.products ?? []).map((p: any) => ({
    title: trim(p?.nameEn ?? ""),
    brand: p?.brandEn ?? p?.brand ?? undefined,
    seller: p?.soldBy ?? undefined,
    file,
  }));
}

// ── run ───────────────────────────────────────────────────────────────────
const byStore: Record<string, Row[]> = { amazon: [], noon: [], jarir: [], extra: [] };
const extraFacets: string[] = [];
const extraFields = new Set<string>();

for (const f of readdirSync(CAPTURES)) {
  const store = f.split("-")[0];
  if (!(store in byStore)) continue;
  const raw = readFileSync(join(CAPTURES, f), "utf8");
  if (store === "amazon") byStore.amazon.push(...amazonRows(raw, f));
  else if (store === "noon") byStore.noon.push(...noonRows(raw, f));
  else if (store === "jarir") byStore.jarir.push(...jarirRows(JSON.parse(raw), f));
  else {
    const p = JSON.parse(raw);
    byStore.extra.push(...extraRows(p, f));
    const asked = p?.searchMetaData?.queryParams?.fields;
    if (asked) extraFields.add(asked);
    for (const facet of p?.facets?.text?.list ?? []) {
      if (!/brand|sold|seller/i.test(facet.facetName ?? "")) continue;
      const values: string[] = (facet.values ?? []).filter((_: unknown, i: number) => i % 2 === 0);
      const line = `${facet.facetName} ("${facet.displayName}", ${values.length} values) -> ${values.slice(0, 12).join(", ")}`;
      // Keep the richest capture's list: a one-brand page proves nothing.
      const at = extraFacets.findIndex((l) => l.startsWith(facet.facetName));
      if (at === -1) extraFacets.push(line);
      else if (line.length > extraFacets[at].length) extraFacets[at] = line;
    }
  }
}

console.log("=== Phase 0 — per-row brand field, captures only, zero requests ===\n");
console.log("store    rows  branded    rate   seller field  brand==seller");
for (const [store, rows] of Object.entries(byStore)) {
  const branded = rows.filter((r) => r.brand);
  const hasSeller = rows.some((r) => r.seller);
  const sameAsSeller = branded.filter(
    (r) => r.seller && r.brand!.toLowerCase().replace(/\s+store$/, "") === r.seller.toLowerCase().replace(/\s+store$/, ""),
  ).length;
  const rate = rows.length ? ((branded.length / rows.length) * 100).toFixed(1) + "%" : "—";
  console.log(
    `${store.padEnd(8)} ${String(rows.length).padStart(4)}  ${String(branded.length).padStart(7)}  ${rate.padStart(6)}` +
      `   ${(hasSeller ? "yes" : "no").padEnd(12)}  ${hasSeller ? sameAsSeller : "n/a"}`,
  );
}

for (const [store, rows] of Object.entries(byStore)) {
  const branded = rows.filter((r) => r.brand);
  console.log(`\n--- ${store}: showing ${Math.min(LIMIT, branded.length)} of ${branded.length} branded rows`);
  for (const r of branded.slice(0, LIMIT)) {
    const seller = r.seller ? ` (seller: ${r.seller.slice(0, 20)})` : "";
    console.log(`  [${r.brand!.padEnd(14)}] ${r.title.slice(0, 78)}${seller}`);
  }
  const bare = rows.filter((r) => !r.brand);
  if (bare.length) {
    console.log(`  unbranded: ${bare.length} of ${rows.length}`);
    for (const r of bare.slice(0, 4)) console.log(`  [${"—".padEnd(14)}] ${r.title.slice(0, 78)}`);
  }
  // A brand equal to the seller's own store name is the marketplace hazard.
  const suspect = branded.filter(
    (r) => r.seller && r.brand!.toLowerCase().replace(/\s+store$/, "") === r.seller.toLowerCase().replace(/\s+store$/, ""),
  );
  if (suspect.length) {
    console.log(`  brand == seller name (${suspect.length}):`);
    for (const r of suspect.slice(0, 6)) console.log(`  [${r.brand!.padEnd(14)}] ${r.title.slice(0, 70)}`);
  }
}

if (extraFacets.length) {
  console.log("\n--- extra: the field exists, `fields` never asked for it");
  console.log(`  fields asked: ${[...extraFields].join(" | ")}`);
  for (const n of extraFacets) console.log(`  ${n.slice(0, 170)}`);
}

/**
 * `--impact`: what the field changes on the rows a shopper would actually see.
 *
 * The corpus gate answers accept/reject. This answers the other half — which
 * accepted rows the field *confirms*, and how many of those were previously
 * leaning on the `BRAND_EXCLUSIVE_TOKENS` inference that read `QLED` as
 * evidence of Samsung. Prints one line per (product, store, title) accepted
 * case, so a confidence claim can be checked against the title behind it.
 */
if (process.argv.includes("--impact")) {
  const { PRODUCTS } = await import("../src/lib/products.ts");
  const { STORE_SCRAPE_CONFIG } = await import("../src/lib/scrape/storeSelectors.ts");
  const { htmlCandidateRows, scoreMatch, trustsBrandField } = await import(
    "../src/lib/scrape/priceFetcher.ts"
  );
  const { BRAND_TOKENS, matchesToken, tokenizeForMatch } = await import(
    "../src/lib/scrape/tokenVariants.ts"
  );
  const { normalize } = await import("../src/lib/search.ts");

  // Same case filter as corpus:real — see the note there. Duplicated rather
  // than exported because the corpus owning its own filter is the point.
  const identityOf = (p: (typeof PRODUCTS)[number]) =>
    tokenizeForMatch(p.name).filter((t) => t.length > 1 && !BRAND_TOKENS.has(t));
  const isCase = (title: string, p: (typeof PRODUCTS)[number]) => {
    const tokens = new Set(tokenizeForMatch(title));
    if (p.baseModel && matchesToken(p.baseModel, tokens, normalize(title))) return true;
    if (tokenizeForMatch(p.brand).some((t) => tokens.has(t))) return true;
    const id = identityOf(p);
    return id.length >= 3 && id.filter((t) => tokens.has(t)).length >= 3;
  };

  const tally: Record<string, Record<string, number>> = {};
  const lines: string[] = [];
  const seen = new Set<string>();

  for (const f of readdirSync(CAPTURES).sort()) {
    const store = (["amazon", "jarir", "noon", "extra"] as const).find((s) => f.startsWith(s));
    if (!store) continue;
    const config = STORE_SCRAPE_CONFIG[store];
    const raw = readFileSync(join(CAPTURES, f), "utf8");
    const parsed = config.jsonSearch
      ? config.jsonSearch.extract(JSON.parse(raw))
      : config.extractFromHtml
        ? config.extractFromHtml(raw)
        : htmlCandidateRows(raw, config, 200);

    for (const product of PRODUCTS) {
      for (const row of parsed) {
        if (!isCase(row.name, product)) continue;
        const key = `${product.id}|${store}|${normalize(row.name)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const stated = trustsBrandField(store) ? row.brand : undefined;
        const withField = scoreMatch(product.name, row.name, { baseModel: product.baseModel, statedBrand: stated });
        if (withField.reject) continue;
        const without = scoreMatch(product.name, row.name, { baseModel: product.baseModel });
        tally[store] ??= {};
        const move =
          without.reject
            ? `rejected-without-field`
            : without.confidence === withField.confidence
              ? `same:${withField.confidence}`
              : `${without.confidence}->${withField.confidence}`;
        tally[store][move] = (tally[store][move] ?? 0) + 1;
        if (move !== `same:${withField.confidence}`) {
          lines.push(`  ${store}  ${move}  [${row.brand ?? "—"}]  ${row.name.slice(0, 70)}`);
        }
      }
    }
  }

  console.log("\n=== --impact: accepted cases, confidence with vs without the field ===");
  for (const [store, moves] of Object.entries(tally)) {
    console.log(`\n${store}`);
    for (const [move, n] of Object.entries(moves).sort((a, b) => b[1] - a[1])) {
      console.log(`  ${String(n).padStart(4)}  ${move}`);
    }
  }
  console.log(`\n--- moves (showing ${Math.min(30, lines.length)} of ${lines.length})`);
  for (const l of lines.slice(0, 30)) console.log(l);
}
