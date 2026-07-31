/**
 * How many catalogue products could show a price on the home strip right now,
 * and which store supplies it.
 *
 *   CACHE_BACKEND=redis npm run diag:priced
 *
 * "Qualifies" is deliberately the *same* test the card renders on — a non-null
 * `bestOffer` from `withOffers` — rather than "some cache entry exists". A row
 * that is out of stock, a different capacity, refurbished or `low` confidence
 * is a real cache hit and still shows no price, so counting entries would
 * report a strip that is fuller than the one a shopper sees.
 */
import { withOffers } from "../src/lib/pricing.ts";
import { PRODUCTS } from "../src/lib/products.ts";
import { cachedOffersForMany } from "../src/lib/scrape/cachedOffers.ts";
import { STORE_IDS } from "../src/lib/stores.ts";

const offers = await cachedOffersForMany([...PRODUCTS]);

let qualify = 0;
let anyEntry = 0;
const perStore = new Map<string, { available: number; usable: number; best: number }>(
  STORE_IDS.map((id) => [id, { available: 0, usable: 0, best: 0 }]),
);

for (const product of PRODUCTS) {
  const list = offers.get(product.id) ?? [];
  const { bestOffer } = withOffers(product, list);
  if (list.some((o) => o.available)) anyEntry += 1;
  if (bestOffer) {
    qualify += 1;
    perStore.get(bestOffer.storeId)!.best += 1;
  }
  for (const offer of list) {
    if (!offer.available) continue;
    const row = perStore.get(offer.storeId)!;
    row.available += 1;
    if ((offer.confidence ?? "high") !== "low") row.usable += 1;
  }
}

console.log(`catalogue: ${PRODUCTS.length} products`);
console.log(`products with any cached price at all: ${anyEntry}`);
console.log(`products that QUALIFY for the strip (bestOffer non-null): ${qualify}`);
console.log("\nper store");
for (const [id, row] of perStore) {
  console.log(
    `  ${id.padEnd(11)} available=${String(row.available).padStart(3)}  showable=${String(row.usable).padStart(3)}  is-cheapest=${String(row.best).padStart(3)}`,
  );
}
