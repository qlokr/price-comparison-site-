/**
 * Single-request diagnostic against one real store.
 *
 *   SCRAPE_AMAZON=1 npm run try:store -- amazon "iphone 16 pro"
 *
 * This is the tool for the question "do my selectors actually work on the live
 * site?", which neither `test:scrape` (fixtures) nor `test:pipeline` (local
 * server) can answer — both prove the plumbing, not that a store's real markup
 * still matches `storeSelectors.ts`.
 *
 * It makes **one** request, honours robots.txt and the store's opt-in flag, and
 * saves the HTML to `tmp/` so you can grep for the class names when a selector
 * has gone stale. Re-running it in a loop is the thing not to do — that is what
 * turns a rate-limit into a ban.
 *
 * The output distinguishes the three failure modes that look identical in the
 * UI but need completely different fixes:
 *   • blocked      — a CAPTCHA / bot-check page came back instead of results
 *   • no items     — the `item` selector matched nothing (markup changed)
 *   • no match     — items parsed, but none passed the product-name guard
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import * as cheerio from "cheerio";

import { looksBlocked, parseSearchHtml, parseSearchJson, pickFromCandidates, scoreMatch, trustsBrandField } from "../src/lib/scrape/priceFetcher.ts";

/**
 * Why a row was or was not accepted, with the score that decided it.
 *
 * The score is the half that used to be invisible: a rejection now says
 * *how close* the row came, which is what makes `SEARCH_MIN_SCORE` tunable
 * from real data instead of guesswork.
 */
/**
 * `statedBrand` is not optional decoration here. This is the tool people run to
 * ask *why a product on the store shows no price*, so it has to hand the
 * matcher exactly what `explainSelection` hands it — the store's own brand
 * field included, gated on the same per-store trust. A verdict printed from
 * less evidence than production uses is the "diagnostic measures the
 * diagnostic" failure that has cost this project four investigations.
 */
function printVerdict(query: string, name: string, statedBrand?: string): void {
  const exact = scoreMatch(query, name, { baseModel: catalogueBaseModel, statedBrand: statedBrand });
  if (!exact.reject) {
    console.log(`     accept: score ${exact.score.toFixed(2)} (exact configuration)`);
    return;
  }
  const relaxed = scoreMatch(query, name, { requireCapacity: false, baseModel: catalogueBaseModel, statedBrand: statedBrand });
  if (!relaxed.reject) {
    console.log(`     accept: score ${relaxed.score.toFixed(2)} (different configuration)`);
    return;
  }
  console.log(`     reject: ${exact.reject}  ·  score ${exact.score.toFixed(2)}`);
}
import { catalogueProduct } from "../src/lib/scrape/tokenVariants.ts";
import { browserHeaders, canFetch } from "../src/lib/scrape/robots.ts";
import { STORE_SCRAPE_CONFIG, isStoreScrapingEnabled } from "../src/lib/scrape/storeSelectors.ts";
import type { StoreId } from "../src/lib/types.ts";
import type { PriceProvenance, ScrapedOffer } from "../src/lib/scrape/types.ts";

/**
 * Where the price came from and what was thrown away to get it.
 *
 * The AliExpress 8.58 SAR badge and the "only Amazon shows discounts" report
 * both cost a full investigation because a price arrived with no record of how
 * it had been chosen. Printing it here makes the next one a one-command
 * question instead.
 */
function printProvenance(offer: ScrapedOffer): void {
  const p: PriceProvenance | undefined = offer.provenance;
  if (!p) {
    console.log("  provenance : (none — cached before provenance was tracked)");
    return;
  }
  console.log("  provenance :");
  console.log(`    rawText       : ${JSON.stringify(p.rawText)}`);
  console.log(`    parsedValue   : ${p.parsedValue}`);
  console.log(`    selectorUsed  : ${p.selectorUsed}`);
  console.log(`    sourcePage    : ${p.sourcePage}`);
  console.log(`    priceType     : ${p.priceType}`);
  console.log(
    `    struckSkipped : ${p.strikethroughRejected.length > 0 ? p.strikethroughRejected.join(" | ") : "(none)"}`,
  );
  console.log(`    reference     : ${p.referencePrice ?? "(not supplied)"}`);
  console.log(
    `    sanityRatio   : ${p.sanityRatio !== undefined ? p.sanityRatio.toFixed(3) : "(n/a)"}`,
  );
}

const [storeArg, ...queryParts] = process.argv.slice(2);
const query = queryParts.join(" ").trim() || "iphone 16 pro";

if (!storeArg || !(storeArg in STORE_SCRAPE_CONFIG)) {
  console.error(
    `usage: npm run try:store -- <${Object.keys(STORE_SCRAPE_CONFIG).join("|")}> "<query>"`,
  );
  process.exit(2);
}

const storeId = storeArg as StoreId;
const config = STORE_SCRAPE_CONFIG[storeId];

/**
 * The catalogue entry this query names, when it names one.
 *
 * Without it this tool ran a **different matcher** from the app: no required
 * token, no reference price for the sanity floor, no category floor. A row the
 * app rejects on `base-model` printed here as an ordinary accept — the same
 * class of lie as sending different headers, and this file already carries the
 * scar from that one. A diagnostic that does not reproduce the app's request
 * measures the diagnostic.
 */
const catalogueProductRef = catalogueProduct(query);
const catalogueBaseModel = catalogueProductRef?.baseModel;

console.log(`\nstore : ${storeId}`);
console.log(`query : ${query}`);
console.log(
  catalogueProductRef
    ? `product: ${catalogueProductRef.id} · baseModel="${catalogueBaseModel ?? ""}" · ref ${catalogueProductRef.basePrice} SAR`
    : "product: (not a catalogue name — no required token, no price floor)",
);

if (!isStoreScrapingEnabled(storeId)) {
  console.error(
    `\n✗ ${config.envFlag} is not set.\n` +
      `  This store is opt-in because its Terms of Service restrict automated\n` +
      `  access. Set ${config.envFlag}=1 only for a store you have cleared.\n\n` +
      `  One-off:  ${config.envFlag}=1 npm run try:store -- ${storeId} "${query}"\n`,
  );
  process.exit(1);
}

const slug = query.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
// A JSON store is called on its search API, which may be a different host than
// its storefront (Jarir's runs on Constructor.io).
const url = config.jsonSearch
  ? config.jsonSearch.url.replaceAll("{query}", encodeURIComponent(query))
  : config.searchUrl
      .replaceAll("{query}", encodeURIComponent(query))
      .replaceAll("{querySlug}", slug);

console.log(`url   : ${url}`);

const decision = await canFetch(storeId, url);
if (!decision.allowed) {
  console.error(`\n✗ robots.txt: ${decision.reason}`);
  console.error("  Not fetching. This gate is not bypassable by design.\n");
  process.exit(1);
}
console.log(
  `robots: allowed${decision.crawlDelaySeconds ? ` (crawl-delay ${decision.crawlDelaySeconds}s)` : ""}`,
);

const startedAt = Date.now();
let response: Response;
try {
  // `browserHeaders()`, exactly as `priceFetcher.ts` sends them — not a
  // hand-rolled subset. This diagnostic used to send `userAgent()` (the
  // self-identifying string) plus three headers, while the app sent the
  // browser identity and the full `sec-fetch-*` family. noon silently drops
  // the former (robots.ts:100 — 3/3 timeouts vs 3/3 sub-300ms), so try:store
  // reported noon as unreachable while the app path worked fine. A diagnostic
  // that does not send what the app sends measures the diagnostic.
  response = await fetch(url, {
    headers: {
      ...browserHeaders(config.origin),
      accept: config.jsonSearch ? "application/json" : "text/html,application/xhtml+xml",
    },
    signal: AbortSignal.timeout(20_000),
  });
} catch (error) {
  console.error(`\n✗ request failed: ${error instanceof Error ? error.message : error}\n`);
  process.exit(1);
}

const html = await response.text();
const elapsed = Date.now() - startedAt;

// JSON stores short-circuit every HTML heuristic: there is no bot-check page to
// sniff and no selector to have gone stale, only a shape that parses or doesn't.
if (config.jsonSearch) {
  console.log(
    `http  : ${response.status} · ${(html.length / 1024).toFixed(1)} KB · ${elapsed}ms (JSON API)`,
  );

  // Saved like the HTML path, and for the same reason: the row listing below
  // truncates each title for readability, so re-testing a rule against what the
  // store *actually* sent would otherwise cost another live request.
  mkdirSync(resolve("tmp"), { recursive: true });
  const jsonDump = resolve("tmp", `${storeId}-search.json`);
  writeFileSync(jsonDump, html);
  console.log(`saved : ${jsonDump}`);

  let payload: unknown;
  try {
    payload = JSON.parse(html);
  } catch {
    console.error("\n✗ response was not JSON — the search API may have changed.\n");
    process.exit(1);
  }

  const rows = config.jsonSearch.extract(payload);
  console.log(`rows  : ${rows.length} extracted`);

  const picked = parseSearchJson(
    payload,
    config,
    query,
    catalogueProductRef?.basePrice,
    catalogueBaseModel,
    catalogueProductRef?.category,
  );
  if (!picked) {
    console.log(`\n✗ NO MATCH — ${rows.length} rows returned, none accepted. showing every row:\n`);
    for (const [index, row] of rows.entries()) {
      console.log(`  ${index + 1}. ${row.name.slice(0, 76)}`);
      console.log(`     price : ${row.price}${row.brand ? `  ·  brand field: ${row.brand}` : ""}`);
      // The specific rule that rejected it. "No price" on its own is
      // undebuggable — every guard produces the same empty cell.
      printVerdict(query, row.name, trustsBrandField(storeId) ? row.brand : undefined);
    }
    console.log(
      "\n  If every row is a different product, the store simply does not carry\n" +
        "  this one. If a row IS the product, the named rule above is too strict.\n",
    );
    process.exit(1);
  }

  console.log("\n✓ PARSED\n");
  console.log(`  name       : ${picked.name}`);
  console.log(`  price      : ${picked.price} SAR`);
  console.log(`  variant    : ${picked.exactVariant ? "exact" : "different configuration"}`);
  console.log(`  externalId : ${picked.externalId ?? "(none)"}`);
  console.log(`  url        : ${picked.url}`);
  printProvenance(picked);
  console.log();
  // No process.exit here: the keep-alive socket is still open and forcing exit
  // trips a libuv assertion on Windows. Letting node drain exits cleanly.
}

if (!config.jsonSearch) {

console.log(`http  : ${response.status} · ${(html.length / 1024).toFixed(1)} KB · ${elapsed}ms`);

mkdirSync(resolve("tmp"), { recursive: true });
const dump = resolve("tmp", `${storeId}-search.html`);
writeFileSync(dump, html);
console.log(`saved : ${dump}`);

// Bot-check pages return 200 with a normal-looking body, so status alone is
// not enough to tell "blocked" from "no results".
const blocked = looksBlocked(html);

const $ = cheerio.load(html);
const itemCount = $(config.selectors.item).length;

console.log(`items : ${itemCount} matched \`${config.selectors.item}\``);

if (blocked) {
  console.log(
    `\n✗ BLOCKED — the store returned a bot-check or empty page, not results.\n` +
      `  ${(html.length / 1024).toFixed(1)} KB is far too small for a search page.\n\n` +
      `  This usually means you have been throttled after several requests. It\n` +
      `  often clears on its own after a while — wait, then try once more.\n` +
      `  Do NOT loop retries: that is how a soft throttle becomes a hard ban.\n\n` +
      `  If it persists, the store is declining automated access. The answer is\n` +
      `  not a better user-agent; it is an official feed, a partner API, or a\n` +
      `  curated database (README: "Going live with real prices").\n`,
  );
  process.exit(1);
}

/**
 * The store's dedicated extractor, where it has one — this is what the app
 * actually runs (`priceFetcher.ts`, "Embedded JSON first").
 *
 * Reported before the `NO ITEMS` check below, because for a store like noon
 * the CSS selectors are a fallback that never fires: this script used to
 * declare "NO ITEMS — the result-container selector matched nothing" and exit,
 * for a page whose extractor was returning rows perfectly well. It measured a
 * code path the app does not take.
 */
const extractedRows = config.extractFromHtml?.(html) ?? [];
if (config.extractFromHtml) {
  console.log(`rows  : ${extractedRows.length} extracted by extractFromHtml()`);
  if (extractedRows.length === 0) {
    console.log(
      `\n✗ NO ROWS — ${storeId}'s extractor found nothing in a page that parsed.\n` +
        `  This is the path the app uses; the CSS selectors below are only a\n` +
        `  fallback. Open the saved HTML and check the markers the extractor\n` +
        `  looks for, then fix it rather than the selectors.\n`,
    );
    process.exit(1);
  }
}

if (itemCount === 0 && extractedRows.length === 0) {
  console.log(
    `\n✗ NO ITEMS — the result-container selector matched nothing.\n` +
      `  Either the page has no results, or the markup changed. Open the saved\n` +
      `  HTML and find the repeating product wrapper, then update\n` +
      `  STORE_SCRAPE_CONFIG.${storeId}.selectors.item in storeSelectors.ts.\n`,
  );
  process.exit(1);
}

// Same precedence as the app: extractor first, selectors second.
const offer =
  extractedRows.length > 0
    ? pickFromCandidates(
        extractedRows,
        config,
        query,
        catalogueProductRef?.basePrice,
        catalogueBaseModel,
        catalogueProductRef?.category,
      )
    : parseSearchHtml(
        html,
        config,
        query,
        catalogueProductRef?.basePrice,
        catalogueBaseModel,
        catalogueProductRef?.category,
      );

if (!offer && extractedRows.length > 0) {
  console.log(`\n✗ NO MATCH — ${extractedRows.length} extracted rows, none accepted. showing every row:\n`);
  for (const [index, row] of extractedRows.entries()) {
    console.log(`  ${index + 1}. ${row.name.slice(0, 76)}`);
    console.log(
      `     price : ${row.price}${row.wasPrice ? `  (was ${row.wasPrice})` : ""}` +
        `${row.brand ? `  ·  brand field: ${row.brand}` : ""}`,
    );
    printVerdict(query, row.name, trustsBrandField(storeId) ? row.brand : undefined);
  }
  console.log(
    "\n  If every row is a different product, the store simply does not carry\n" +
      "  this one. If a row IS the product, the named rule above is too strict.\n",
  );
  process.exit(1);
}

if (!offer) {
  // Show what the items *do* contain — that is what tells you which selector is
  // wrong rather than that "something" is wrong.
  //
  // Every row, never a sample. Twice in this project a diagnosis was drawn from
  // the first five rows of a list whose answer was in row eleven, so these
  // listings print in full and say how many they are printing.
  console.log(`\n✗ NO MATCH — ${itemCount} items parsed, none accepted. showing every item:\n`);
  $(config.selectors.item)
    .each((index, element) => {
      const $item = $(element);
      const name =
        config.selectors.name.map((s) => $item.find(s).first().text().trim()).find(Boolean) ??
        config.selectors.name.map((s) => $item.find(s).first().attr("title")).find(Boolean) ??
        "(name selector found nothing)";
      const price =
        config.selectors.price.map((s) => $item.find(s).first().text().trim()).find(Boolean) ??
        "(price selector found nothing)";
      console.log(`  ${index + 1}. name : ${String(name).slice(0, 74)}`);
      console.log(`     price: ${price}`);
      printVerdict(query, String(name));
    });
  console.log(
    `\n  If the names look right, the product-name guard rejected them (wrong\n` +
      `  model number, or an accessory). If they are blank, fix the name/price\n` +
      `  selectors in storeSelectors.ts.\n`,
  );
  process.exit(1);
}

console.log(`\n✓ PARSED\n`);
console.log(`  name       : ${offer.name}`);
console.log(`  price      : ${offer.price} SAR${offer.sourceCurrency !== "SAR" ? `  (from ${offer.sourcePrice} ${offer.sourceCurrency})` : ""}`);
console.log(`  in stock   : ${offer.inStock}`);
console.log(`  externalId : ${offer.externalId ?? "(none — links fall back to store search)"}`);
console.log(`  url        : ${offer.url}`);
console.log(`  image      : ${offer.imageUrl ?? "(none)"}`);
printProvenance(offer);
console.log();

}
