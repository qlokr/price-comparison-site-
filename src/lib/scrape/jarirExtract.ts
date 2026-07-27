import type { RawCandidate } from "./storeSelectors";

/**
 * Reads a Jarir **product page** for the one thing its search API does not
 * publish: the discount.
 *
 * The Constructor.io search endpoint returns a single `price` field and nothing
 * else — verified across 30 products, and across all 47 metadata keys, there is
 * no sale/original/RRP anywhere. So a discounted Jarir item looked like a
 * full-price one next to Amazon and noon, which both show their strike-through.
 *
 * The product page embeds the pair we need:
 *
 *   "regular_price":3299,"final_price":3299
 *
 * `final_price` is what the shopper pays; `regular_price` is the pre-discount
 * figure. When they are equal there is no discount, and nothing is shown.
 *
 * Regex rather than a parser because the payload is a fragment of a much larger
 * inline object, not a standalone JSON document — and this module is reachable
 * from server components via `storeSelectors.ts`, which is no place for a
 * parser dependency.
 */

function readNumber(html: string, key: string): number | undefined {
  const match = new RegExp(`"${key}"\\s*:\\s*("?)(\\d+(?:\\.\\d+)?)\\1`).exec(html);
  if (!match) return undefined;
  const value = Number(match[2]);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

export interface JarirProductPage {
  price: number;
  wasPrice?: number;
  inStock: boolean;
}

export function extractJarirProduct(html: string): JarirProductPage | null {
  // `jarir_final_price` and `final_price` agree in practice; either is the
  // amount charged. `regular_price` alone would be the pre-discount figure.
  const price = readNumber(html, "final_price") ?? readNumber(html, "jarir_final_price");
  if (price === undefined) return null;

  const regular = readNumber(html, "regular_price");

  return {
    price,
    // Only a genuinely higher figure is a discount. Equal values are the
    // common case and must not render as "was 3299, now 3299".
    wasPrice: regular !== undefined && regular > price ? regular : undefined,
    // `is_in_stock` is the authoritative flag; `stock_status` is a display code.
    inStock: !/"is_in_stock"\s*:\s*false/.test(html),
  };
}

/** Shape used by the shared candidate matcher. */
export function jarirProductCandidate(html: string, name: string, sku: string): RawCandidate | null {
  const parsed = extractJarirProduct(html);
  if (!parsed) return null;

  return {
    name,
    price: parsed.price,
    wasPrice: parsed.wasPrice,
    externalId: sku,
    inStock: parsed.inStock,
  };
}
