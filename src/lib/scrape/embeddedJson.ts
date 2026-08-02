import type { RawCandidate } from "./storeSelectors";

/**
 * Finds products inside JSON embedded in an HTML page.
 *
 * Modern storefronts render client-side but still ship their data in the
 * document — Next.js in `__NEXT_DATA__`, Nuxt in `window.__NUXT__`. Reading
 * that is far better than scraping the rendered DOM: the field names are stable
 * across redesigns, where CSS class names are not (AliExpress ships hashed ones
 * that change every deploy).
 *
 * The walker is deliberately **shape-agnostic**. Rather than encoding one
 * store's schema — which would be a guess that silently rots — it looks for
 * objects that have a product-shaped combination of fields, wherever they sit
 * in the tree. That survives a store reorganising its payload, and it is the
 * only honest option for a store whose response cannot be inspected first.
 */

/** Field names stores actually use, in rough order of preference. */
const NAME_KEYS = ["name", "title", "product_title", "productName", "displayName", "value"];
const PRICE_KEYS = ["sale_price", "salePrice", "price", "final_price", "finalPrice", "offer_price", "amount"];
const ID_KEYS = ["sku", "id", "productId", "product_id", "asin", "nid"];
const URL_KEYS = ["url", "link", "productUrl", "permalink", "slug"];
const IMAGE_KEYS = ["image_url", "imageUrl", "image", "thumbnail", "img"];

/** A price can be a number, a numeric string, or `{ value: … }`. */
function readPrice(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return value;
  if (typeof value === "string") {
    const parsed = Number(value.replace(/[^\d.]/g, ""));
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  if (value && typeof value === "object") {
    for (const key of ["value", "amount", "price"]) {
      const nested = (value as Record<string, unknown>)[key];
      const parsed = readPrice(nested);
      if (parsed !== undefined) return parsed;
    }
  }
  return undefined;
}

function readString(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number") return String(value);
  }
  return undefined;
}

/**
 * True when an object looks like a product listing rather than, say, a
 * breadcrumb or a banner. Requiring a name *and* a plausible price is what
 * keeps navigation entries and tracking payloads out of the results.
 */
function asCandidate(record: Record<string, unknown>): RawCandidate | undefined {
  const name = readString(record, NAME_KEYS);
  if (!name || name.length < 6) return undefined;

  let price: number | undefined;
  for (const key of PRICE_KEYS) {
    if (key in record) {
      price = readPrice(record[key]);
      if (price !== undefined) break;
    }
  }
  if (price === undefined) return undefined;

  // A bare id with no name/price context is not a product row.
  const externalId = readString(record, ID_KEYS);
  const url = readString(record, URL_KEYS);
  if (!externalId && !url) return undefined;

  return {
    name,
    price,
    url,
    externalId,
    imageUrl: readString(record, IMAGE_KEYS),
  };
}

/** Walks any JSON value, collecting everything product-shaped. */
export function findProductsInJson(payload: unknown, limit = 24): RawCandidate[] {
  const found: RawCandidate[] = [];
  const seen = new Set<string>();
  // Iterative, not recursive: these payloads are deep and a stack overflow on a
  // store's marketing blob would take down the whole fetch.
  const stack: unknown[] = [payload];

  while (stack.length > 0 && found.length < limit) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;

    if (Array.isArray(node)) {
      for (const entry of node) stack.push(entry);
      continue;
    }

    const record = node as Record<string, unknown>;
    const candidate = asCandidate(record);
    if (candidate) {
      const key = `${candidate.externalId ?? ""}|${candidate.name}`;
      if (!seen.has(key)) {
        seen.add(key);
        found.push(candidate);
      }
    }

    for (const value of Object.values(record)) {
      if (value && typeof value === "object") stack.push(value);
    }
  }

  return found;
}

/**
 * Extracts and parses a `<script>` payload by id, e.g. `__NEXT_DATA__`.
 * Returns `undefined` rather than throwing — a missing or malformed blob is a
 * normal outcome when a store changes its framework.
 */
export function readEmbeddedJson(html: string, scriptId: string): unknown {
  const pattern = new RegExp(
    `<script[^>]*id=["']${scriptId}["'][^>]*>([\\s\\S]*?)</script>`,
    "i",
  );
  const match = pattern.exec(html);
  if (!match) return undefined;

  try {
    return JSON.parse(match[1]);
  } catch {
    // We found the script tag and could not read it — that is a store redesign
    // or a truncated body, not an absent field, and the two are worth telling
    // apart. Silent here means every price from this store vanishes with no
    // trace in the log, which is how noon's moved markup cost two
    // investigations.
    console.warn(`[scrape] ${scriptId} found but unparseable (${match[1].length} chars)`);
    return undefined;
  }
}

/**
 * Last resort for stores that inline JSON into a variable assignment rather
 * than a typed script tag (`window.__NUXT__ = {...}`).
 */
export function readAssignedJson(html: string, variable: string): unknown {
  const index = html.indexOf(variable);
  if (index === -1) return undefined;

  const start = html.indexOf("{", index);
  if (start === -1) return undefined;

  // Balance braces to find the end of the literal; string-aware so a `}` inside
  // a product name does not truncate the payload.
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < html.length; i += 1) {
    const char = html[i];

    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;

    if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(html.slice(start, i + 1));
        } catch {
          // Balanced braces that are not JSON: the assignment we were told to
          // read has changed shape. Same reasoning as above — an empty result
          // with no log is indistinguishable from the store having no data.
          console.warn(`[scrape] balanced JSON block unparseable (${i + 1 - start} chars)`);
          return undefined;
        }
      }
    }
  }

  return undefined;
}
