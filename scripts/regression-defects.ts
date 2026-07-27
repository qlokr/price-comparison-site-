/**
 * Before/after harness for the four defects in the "one page" report.
 *
 *   npm run regress:defects
 *
 * Runs offline against captured fixtures — the evidence rows from the
 * "Apple iPhone 16 256GB" render, plus the catalogue search queries CLAUDE.md
 * pins. Prints one table, so the same command before and after a change
 * produces a diffable record rather than a recollection.
 */
import { fetchStorePrice, parseSearchHtml } from "../src/lib/scrape/priceFetcher.ts";
import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import { withOffers } from "../src/lib/pricing.ts";
import { cachedOffersFor } from "../src/lib/scrape/cachedOffers.ts";
import { clearPriceCache, writePrice } from "../src/lib/scrape/priceCache.ts";
import { runSearch } from "../src/lib/search.ts";
import type { Product, StoreOffer } from "../src/lib/types.ts";
import type { ScrapedOffer } from "../src/lib/scrape/types.ts";

const QUERY = "Apple iPhone 16 256GB";

/** Amazon's row from the report: a 128GB unit answering a 256GB query at 3,020. */
const AMAZON_128 = `<div data-component-type="s-search-result">
  <h2><a class="a-link-normal" href="/dp/B0D128AAAA"><span>Apple iPhone 16 (128 GB) - Ultramarine</span></a></h2>
  <div class="a-price"><span class="a-price-whole">3,020</span><span class="a-price-fraction">00</span></div>
  <span class="a-price a-text-price"><span class="a-offscreen">SAR 3,799.00</span></span>
</div>`;

/** Jarir's row: the genuine 256GB at 3,599. */
const JARIR_256 = `<div data-component-type="s-search-result">
  <h2><a class="a-link-normal" href="/dp/B0D256BBBB"><span>Apple iPhone 16 256GB Black</span></a></h2>
  <div class="a-price"><span class="a-price-whole">3,599</span><span class="a-price-fraction">00</span></div>
</div>`;

/**
 * AliExpress's row: a graded unit that calls itself "new" and states its grade
 * as a percentage. No token in `CONDITION_TERMS` appears anywhere in it.
 */
const ALI_97 = `<div class="search-item-card-wrapper-gallery">
  <a href="/item/1005099887766.html" title="هاتف iPhone 16 الأصلي الجديد بنسبة 97% 256GB"></a>
  <div class="multi--price-sale--U-S0jtj">3,467.00 ر.س</div>
</div>`;

const rows: Array<{ case: string; value: string }> = [];
const record = (name: string, value: unknown) =>
  rows.push({ case: name, value: value === undefined ? "undefined" : String(value) });

// --- defect 3: condition ---------------------------------------------------
const ali = parseSearchHtml(ALI_97, STORE_SCRAPE_CONFIG.aliexpress, QUERY);
record("D3 aliexpress 97%-graded row", ali ? `ACCEPTED @ ${ali.price}` : "rejected");

// --- defect 2: cheapest across capacities ----------------------------------
const amazon = parseSearchHtml(AMAZON_128, STORE_SCRAPE_CONFIG.amazon, QUERY);
const jarir = parseSearchHtml(JARIR_256, STORE_SCRAPE_CONFIG.amazon, QUERY);

record("D2 amazon 128GB row", amazon ? `${amazon.price} exactVariant=${amazon.exactVariant}` : "rejected");
record("D2 jarir 256GB row", jarir ? `${jarir.price} exactVariant=${jarir.exactVariant}` : "rejected");
record(
  "D2 variant detail on the 128GB row",
  amazon && "variantCapacity" in amazon ? (amazon as { variantCapacity?: string }).variantCapacity : "(no field)",
);

const asOffer = (offer: ScrapedOffer | null, storeId: StoreOffer["storeId"]): StoreOffer =>
  offer
    ? {
        storeId,
        available: true,
        price: offer.price,
        wasPrice: offer.wasPrice,
        shipping: 0,
        total: offer.price,
        inStock: offer.inStock,
        deliveryDays: 0,
        rating: 0,
        reviewCount: 0,
        exactVariant: offer.exactVariant,
      }
    : { storeId, available: false };

const mix = withOffers({ id: "iphone-16-256", name: QUERY } as Product, [
  asOffer(amazon, "amazon"),
  asOffer(jarir, "jarir"),
]);
record("D2 cheapest badge lands on", mix.bestOffer ? `${mix.bestOffer.storeId} @ ${mix.bestOffer.total}` : "none");
record("D2 saving delta", mix.maxSaving);

// Only variants available: the badge must be withheld entirely.
const variantsOnly = withOffers({ id: "x", name: QUERY } as Product, [asOffer(amazon, "amazon")]);
record(
  "D2 variant-only set, cheapest badge",
  variantsOnly.bestOffer ? `${variantsOnly.bestOffer.storeId} @ ${variantsOnly.bestOffer.total}` : "none",
);

// --- defect 1: age in the server payload -----------------------------------
clearPriceCache();
const product = { id: "iphone-16-256", name: QUERY, basePrice: 3599 } as Product;
await writePrice("jarir", QUERY, {
  storeId: "jarir",
  name: "Apple iPhone 16 256GB Black",
  price: 3599,
  wasPrice: 3799,
  currency: "SAR",
  sourcePrice: 3599,
  sourceCurrency: "SAR",
  url: "https://www.jarir.com/x.html",
  inStock: true,
  exactVariant: true,
  scrapedAt: Date.now() - 21 * 3600 * 1000,
});
const serverOffers = await cachedOffersFor(product);
const jarirOffer = serverOffers.find((o) => o.storeId === "jarir")!;
record("D1 server payload keys", Object.keys(jarirOffer).sort().join(","));
record("D1 age present on first paint", "fetchedAt" in jarirOffer ? "yes" : "NO");
record("D4 wasPrice on the cached path", jarirOffer.available ? String(jarirOffer.wasPrice) : "n/a");

// --- search regression (CLAUDE.md's pinned table) --------------------------
for (const [query, expected] of [
  ["ايفون 16", 9],
  ["جراب ايفون", 7],
  ["شاحن", 13],
  ["rtx 4070", 6],
  ["لابتوب العاب", 26],
  ["سماعة بلوتوث", 59],
] as const) {
  const { matches } = runSearch(query, {});
  const families = new Set(matches.map((m) => m.family));
  record(
    `SEARCH "${query}"`,
    `${matches.length} (want ${expected}) families=${families.size}`,
  );
}

console.table(rows);

/**
 * Acceptance evidence 1 and 7: the two payloads, printed rather than described.
 *
 * The first is what the server renders the grid from before any interaction —
 * `cachedOffersForMany` → `StoreOffer`. The second is what `/api/prices` hands
 * the live grid, obtained through the real `fetchStorePrice` cache path. The
 * discount pair must be identical in both, or the same offer changes shape
 * between renders.
 */
process.env.SCRAPE_JARIR = "0";
const livePath = await fetchStorePrice("jarir", QUERY);

console.log("\n(1) initial server payload — no interaction, age present:");
console.log(JSON.stringify(jarirOffer, null, 2));

console.log("\n(7) discount fields, cached path vs live path:");
console.table([
  {
    path: "cached (StoreOffer → StoreCard)",
    price: jarirOffer.available ? jarirOffer.price : null,
    wasPrice: jarirOffer.available ? jarirOffer.wasPrice : null,
    ageMs: jarirOffer.available && jarirOffer.fetchedAt ? "present" : "absent",
  },
  {
    path: "live (/api/prices → LiveStoreCard)",
    price: livePath.offer?.price ?? null,
    wasPrice: livePath.offer?.wasPrice ?? null,
    ageMs: livePath.ageMs > 0 ? "present" : "absent",
  },
]);
