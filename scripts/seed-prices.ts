/**
 * Fills the price cache with synthetic offers, for measuring render latency.
 *
 *   npm run seed:prices -- "iPhone 16" 20
 *
 * Local measurement tool, not a data source. It exists because the render path
 * needs a *warm* cache to be measured against, and warming it for real means 80
 * live requests through a rate limiter that paces amazon at 9s — minutes of
 * waiting, and pointless load on four stores, to answer a question about our
 * own render path.
 *
 * The prices it writes are obviously synthetic (they end in .01) so a seeded
 * cache can never be mistaken for real data in a screenshot. Everything else —
 * key derivation, TTLs, the JSON shape — goes through the real `writePrice`, so
 * what lands in Redis is byte-identical to what a live fetch would store.
 */
import { searchProducts } from "../src/lib/data-source.ts";
import { writePrice } from "../src/lib/scrape/priceCache.ts";
import { STORE_IDS } from "../src/lib/stores.ts";

const query = process.argv[2] ?? "iPhone 16";
const limit = Number(process.argv[3] ?? 20);

const { items } = await searchProducts({ query, limit, offset: 0 });
if (items.length === 0) {
  console.log(`no products matched "${query}" — nothing seeded`);
  process.exit(1);
}

const startedAt = Date.now();
let written = 0;

for (const item of items) {
  const base = item.product.basePrice;
  for (const [index, storeId] of STORE_IDS.entries()) {
    // Spread the four stores apart so a cheapest-badge is visible.
    const price = Math.round(base * (0.92 + index * 0.04)) + 0.01;
    await writePrice(storeId, item.product.name, {
      storeId,
      name: item.product.name,
      price,
      currency: "SAR",
      sourcePrice: price,
      sourceCurrency: "SAR",
      url: `https://example.invalid/${item.product.id}`,
      inStock: true,
      exactVariant: true,
      scrapedAt: Date.now(),
    });
    written += 1;
  }
}

console.log(
  `seeded ${written} entries for ${items.length} products in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
);
process.exit(0);
