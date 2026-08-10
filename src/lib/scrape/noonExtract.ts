import type { RawCandidate } from "./storeSelectors";

/**
 * Pulls products out of a noon search page.
 *
 * noon needs its own extractor because its data is split across two places and
 * neither alone is enough:
 *
 *  - **Names and SKUs** are clean in the `application/ld+json` `ItemList`, but
 *    it carries **no prices**.
 *  - **Prices** are in the rendered DOM, inside `data-qa="plp-product-box"`
 *    blocks, but the surrounding class names are build-hashed
 *    (`_productPrice_1g0br_27`) and change on every deploy.
 *
 * So the price is matched back to the product by **SKU from the href**, which
 * is the one stable identifier in the markup. Attribute selectors match the
 * semantic part of the hashed class and ignore the hash.
 *
 * Deliberately regex-based rather than Cheerio: this module is imported by
 * `storeSelectors.ts`, which server components pull in for
 * `enabledScrapeStores()`, and a parser dependency has no business travelling
 * that far.
 */

/** noon SKUs look like `N70105548V` / `Z1A2B3C4D`. */
const SKU_IN_HREF = /\/([NZ][A-Z0-9]{6,})\/p\//i;

interface LdListItem {
  name?: string;
  url?: string;
}

/** Clean names keyed by SKU, from the structured-data block. */
function namesFromLdJson(html: string): Map<string, LdListItem> {
  const names = new Map<string, LdListItem>();

  for (const match of html.matchAll(
    /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,
  )) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(match[1]);
    } catch {
      // noon's markup has moved twice already, and each time the symptom was
      // prices quietly going to zero rather than anything erroring. A skipped
      // ld+json block is the earliest visible sign of the third time.
      console.warn(`[scrape] noon ld+json block unparseable (${match[1].length} chars)`);
      continue;
    }

    const list = parsed as { "@type"?: string; itemListElement?: LdListItem[] };
    if (list["@type"] !== "ItemList" || !Array.isArray(list.itemListElement)) continue;

    for (const item of list.itemListElement) {
      const sku = item.url ? SKU_IN_HREF.exec(item.url)?.[1] : undefined;
      if (sku && item.name) names.set(sku.toUpperCase(), item);
    }
  }

  return names;
}

/**
 * The store's own brand value per SKU, out of the React Flight payload.
 *
 * noon's `ld+json` ItemList carries names and SKUs and **no brand**, and the
 * rendered card carries no brand attribute either — but the Flight payload the
 * page hydrates from holds a `hits` array where every row has `brand` and,
 * separately, `store_name`. Manufacturer and seller as two distinct fields is
 * exactly the distinction a brand rule needs, and noon is the only store here
 * that publishes both.
 *
 * It is minified JS, not JSON — `$R[n]=` back-references, unquoted keys — so
 * this reads it by regex the same way the prices above are read out of hashed
 * markup. Anchored on the `sku`/`sku_config`/`brand` triple rather than on a
 * bare `brand:`, because the word appears 21 times on a page in facets and
 * nav pills that have nothing to do with a row.
 *
 * `brand:null` is common (176 of 477 captured rows) and stays `undefined` —
 * absence is silence, the same rule every conflict guard follows.
 */
const NOON_STRING = '"(?:[^"\\\\]|\\\\.)*"';
const NOON_HIT = new RegExp(
  `sku:"([NZ][A-Z0-9]{6,})",sku_config:"[^"]*",brand:(null|\\$R\\[\\d+\\]=${NOON_STRING}|${NOON_STRING})`,
  "g",
);

function brandsFromFlight(html: string): Map<string, string> {
  const brands = new Map<string, string>();
  for (const match of html.matchAll(NOON_HIT)) {
    if (match[2] === "null") continue;
    try {
      brands.set(match[1].toUpperCase(), JSON.parse(match[2].replace(/^\$R\[\d+\]=/, "")));
    } catch {
      // Same class of silent failure as the ld+json block above: we found the
      // marker and could not use it, which is a redesign rather than a gap.
      console.warn(`[scrape] noon brand value unparseable for ${match[1]}`);
    }
  }
  return brands;
}

/**
 * Reads the first price inside a hashed-class section, by semantic prefix.
 *
 * noon's class names are `_sellingPrice_1o2w0_13`, `_amount_1o2w0_59`,
 * `_oldPrice_1o2w0_85` — a stable word plus a build hash that changes on
 * deploy. Matching the prefix and ignoring the hash is what survives.
 *
 * Two traps, both of which silently returned the wrong number once:
 *
 *  - **The hash contains digits.** Reading from the marker rather than from
 *    after the tag closes matched the "1" in `1g0br` instead of the price.
 *  - **React hydration comments sit between the tag and the number**
 *    (`<span class="…"><!-- --> <!-- -->3799</span>`), so a single inline regex
 *    finds nothing. Isolate the section, strip comments and tags, then read.
 */
function priceAfterMarker(block: string, marker: string, window = 400): number | undefined {
  const at = block.indexOf(marker);
  if (at === -1) return undefined;

  const tagEnd = block.indexOf(">", at);
  if (tagEnd === -1) return undefined;

  const section = block
    .slice(tagEnd + 1, tagEnd + window)
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]*>/g, " ");

  const match = /(\d[\d,]*(?:\.\d+)?)/.exec(section);
  if (!match) return undefined;

  const value = Number(match[1].replace(/,/g, ""));
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

export function extractNoonProducts(html: string): RawCandidate[] {
  const names = namesFromLdJson(html);
  const brands = brandsFromFlight(html);
  const found: RawCandidate[] = [];
  const seen = new Set<string>();

  // Each product card starts at this marker; slicing between markers keeps a
  // card's price from being attributed to its neighbour.
  const blocks = html.split('data-qa="plp-product-box"');

  /**
   * No cap. There used to be a `found.length >= 16` break here, and it was the
   * *sole* reason noon returned about 15 candidates per search — not the
   * `ld+json` coverage the docs blamed for it. Measured on a real 1.05 MB
   * capture: 50 `plp-product-box` blocks, all 50 carrying a SKU, a DOM title
   * and a price, against 15 `ld+json` ItemList entries. The cap was written to
   * match the structured data back when names came from it; names have come
   * from the DOM `title` attribute since, and the ceiling outlived its reason.
   *
   * The page is its own bound — noon renders one search page — and every row
   * costs one `scoreMatch` over pure functions. Two thirds of what noon offered
   * was being thrown away before any rule saw it.
   */
  for (const block of blocks.slice(1)) {
    const sku = SKU_IN_HREF.exec(block)?.[1]?.toUpperCase();
    if (!sku || seen.has(sku)) continue;

    /**
     * Price, from the row's own price container.
     *
     * Scoped to `data-qa="plp-product-box-price"` first, so a number from a
     * neighbouring badge or a "was" row cannot be picked up by accident, and
     * so the *current* price is read before the struck one — they are
     * siblings, and reading the block top-down would otherwise be a coin flip
     * the day noon reorders them.
     *
     *   <div data-qa="plp-product-box-price">
     *     <div class="_sellingPrice_1o2w0_13">
     *       <span class="_currency_…"></span>
     *       <strong class="_amount_1o2w0_59">2,299</strong>   ← what you pay
     *     </div>
     *     <div class="_preReductionRow_1o2w0_74">
     *       <span class="_oldPrice_1o2w0_85 strikeThrough">2,999</span>
     *
     * The old chain read `_productPrice`, which noon no longer emits at all
     * (0 occurrences in a 465 KB response) — that is the whole of why noon
     * returned no prices. `_amount` inside `_sellingPrice` is the replacement;
     * `data-qa` is preferred over both because it is a semantic attribute
     * rather than a build artefact and has outlived two class renames.
     */
    const priceSection = block.indexOf('data-qa="plp-product-box-price"');
    const scope = priceSection === -1 ? block : block.slice(priceSection, priceSection + 1200);

    const price =
      priceAfterMarker(scope, "_sellingPrice") ??
      priceAfterMarker(scope, "_amount") ??
      priceAfterMarker(scope, "_productPrice");
    if (price === undefined) continue;

    /**
     * The struck-through original, when the item is discounted.
     *
     * `_sellingPrice` is already the *discounted* figure, so the price above is
     * what the shopper pays; this only adds the "was" so the saving is visible.
     * Renamed by noon from `_preReductionPrice` to `_preReductionRow` /
     * `_oldPrice`, which is why discounts stopped appearing — the price was
     * still right, the discount silently vanished.
     */
    const wasPrice =
      priceAfterMarker(scope, "_oldPrice") ??
      priceAfterMarker(scope, "strikeThrough") ??
      priceAfterMarker(scope, "_preReductionPrice");

    /**
     * Name, preferring the row's own `data-qa` title.
     *
     * The `ld+json` ItemList is cleaner but is not always emitted for every
     * row on the page, and joining by SKU then drops the row entirely. The
     * `plp-product-box-name` title attribute is present on every rendered row
     * and carries the same string noon displays.
     */
    const fromDomTitle = new RegExp(
      `data-qa="plp-product-box-name"[^>]*title="([^"]+)"`,
    ).exec(block)?.[1];
    const fromLd = names.get(sku);
    const fromImage = /data-qa="productImagePLP_([^"]+)"/.exec(block)?.[1];
    const name = fromDomTitle ?? fromLd?.name ?? fromImage;
    if (!name) continue;

    /**
     * The row's product photo.
     *
     * noon was the one enabled store returning **no image at all** — 0 of 679
     * captured rows — because this extractor is the store's real path (the CSS
     * selectors in `storeSelectors.ts` are only ever a fallback and for noon
     * match nothing) and it simply never read one. Every noon-priced product
     * therefore rendered the generated tile, which looks exactly like "no
     * photo exists" rather than "nobody wrote the four lines".
     *
     * **Keyed on the `/p/` path, not on a class and not on the SKU**, and all
     * three were measured over the 18 captures on disk:
     *
     *   f.nooncdn.com/p/    679/679  100.0%   <- this
     *   _productImage class 661/679   97.3%
     *   sku inside the URL  457/679   67.3%
     *
     * The SKU looks like the natural key — this file already joins names and
     * prices on it — and it would have silently dropped a third of the rows.
     * The hashed class is the trap CLAUDE.md already records twice: noon has
     * renamed those at least twice, which is why prices and then discounts
     * vanished. A path prefix is a routing convention, not a build artefact.
     *
     * The `/p/` prefix is also what excludes the **placeholder**: the first
     * `<img>` inside every image section is
     * `/s/app/com/noon/images/media-placeholder.svg`, so "first image in the
     * block" would have returned a grey SVG for every row on the page and
     * looked like it was working.
     */
    const imageUrl = /src="(https:\/\/f\.nooncdn\.com\/p\/[^"]+)"/.exec(block)?.[1];

    seen.add(sku);
    found.push({
      name,
      brand: brands.get(sku),
      imageUrl,
      price,
      // Only kept when it is genuinely higher — a "was" price at or below the
      // selling price is a rendering artefact, not a discount.
      wasPrice: wasPrice && wasPrice > price ? wasPrice : undefined,
      url: fromLd?.url ?? `https://www.noon.com/saudi-en/${sku}/p/`,
      externalId: sku,
    });
  }

  return found;
}
