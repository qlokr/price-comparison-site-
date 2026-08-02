/** Throwaway: Phase 0 noon extraction census. Delete after reporting. */
import { readFileSync } from "node:fs";
import { extractNoonProducts } from "../src/lib/scrape/noonExtract.ts";

const html = readFileSync("tmp/noon-search.html", "utf8");
const SKU_IN_HREF = /\/([NZ][A-Z0-9]{6,})\/p\//i;

const blocks = html.split('data-qa="plp-product-box"').slice(1);
let withSku = 0, withDomTitle = 0, withPriceSection = 0, withAmount = 0;
const skus = new Set<string>();
for (const block of blocks) {
  const sku = SKU_IN_HREF.exec(block)?.[1]?.toUpperCase();
  if (sku) { withSku += 1; skus.add(sku); }
  if (/data-qa="plp-product-box-name"[^>]*title="([^"]+)"/.exec(block)) withDomTitle += 1;
  const at = block.indexOf('data-qa="plp-product-box-price"');
  if (at !== -1) withPriceSection += 1;
  const scope = at === -1 ? block : block.slice(at, at + 1200);
  if (scope.includes("_sellingPrice") || scope.includes("_amount")) withAmount += 1;
}

// ld+json ItemList reach
let ldNames = 0;
for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
  try {
    const p = JSON.parse(m[1]) as { "@type"?: string; itemListElement?: unknown[] };
    if (p["@type"] === "ItemList" && Array.isArray(p.itemListElement)) ldNames += p.itemListElement.length;
  } catch { /* not JSON */ }
}

const out = extractNoonProducts(html);
console.log(`capture bytes           ${html.length}`);
console.log(`plp-product-box blocks  ${blocks.length}`);
console.log(`  with SKU in href      ${withSku}   (distinct ${skus.size})`);
console.log(`  with DOM title attr   ${withDomTitle}`);
console.log(`  with price section    ${withPriceSection}`);
console.log(`  with _sellingPrice/_amount in scope  ${withAmount}`);
console.log(`ld+json ItemList items  ${ldNames}`);
console.log(`extractNoonProducts()   ${out.length}   <- hard cap in code: found.length >= 16`);
// Whole titles, and the count. A truncated title has invented three defects in
// this project that did not exist — see CLAUDE.md, "Never conclude anything
// from a truncated title".
console.log(`\nextracted rows (showing ${out.length} of ${out.length}):`);
for (const o of out) console.log(`  ${o.price}  ${o.name}`);
