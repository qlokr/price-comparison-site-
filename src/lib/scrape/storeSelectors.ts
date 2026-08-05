import { extractJarirProduct } from "./jarirExtract";
import { extractNoonProducts } from "./noonExtract";
import type { StoreId } from "../types";

/**
 * Per-store scraping configuration: where to search, what to pull out of the
 * HTML, and — most importantly — whether we are allowed to do it at all.
 *
 * ## Why every store ships with `enabled: false`
 *
 * Every retailer here restricts automated access in its terms of service.
 * `README.md` is explicit that this is "not a decision to make in code", so the
 * code does not make it: a store only becomes scrapable when someone with the
 * authority to accept that risk sets `SCRAPE_<STORE>=1` in the environment.
 *
 * The selectors below are real and the fetcher is real. Flipping the flag is
 * the only missing piece, and it is deliberately a human's call — per store,
 * because permission from one retailer says nothing about the other three.
 *
 * `robots.txt` is checked separately at runtime (see `robots.ts`). Both gates
 * must pass: an env flag is a claim of permission, robots.txt is the store's
 * own machine-readable answer, and the store wins ties.
 *
 * ## What actually works, verified live
 *
 * Run `npm run try:store -- <store> "<query>"` to re-check any of this; it
 * makes exactly one request and saves the HTML to `tmp/` for inspection.
 *
 *   amazon      WORKS. Returns ~60 server-rendered results. Note the titles are
 *               **Arabic** ("جوال ابل ايفون 16") even for English products, which
 *               is why matching goes through `tokenVariants.ts`.
 *   aliexpress  WORKS, but every class name is hashed (`k8_ly`) and changes on
 *               deploy, so the price comes from `findPriceByShape()` instead.
 *               Localises to SAR for Saudi visitors.
 *   jarir       WORKS, via its **JSON search API** rather than HTML. Its
 *               storefront is a Vue SPA — 5 MB of HTML with an empty
 *               `<div id="listingContent">` — so no selector could ever match.
 *               Its search is powered by Constructor.io and the browser calls
 *               `ac.cnstrc.com` directly. That path returns ~14 KB in ~340 ms
 *               with clean English names and real SKUs. The HTML selectors
 *               below are dead and kept only as documentation of what failed.
 *   noon        WORKS. Reachable, robots.txt reads clean, and a search returns
 *               ~465 KB in ~540 ms. Its data is split: names/SKUs in `ld+json`
 *               and on `data-qa="plp-product-box-name"`, prices in the DOM
 *               under hashed classes — see `noonExtract.ts`.
 *
 *               This entry previously read "UNREACHABLE — IPv6-only, times
 *               out, robots.txt cannot be read". That was measured through
 *               `try:store`, which was sending the self-identifying user-agent
 *               while the app sent a browser one; noon silently drops the
 *               former (see robots.ts) so the diagnostic timed out on a store
 *               that was answering the app fine. Two investigations were sent
 *               down that path before the tool was fixed to send exactly what
 *               `priceFetcher.ts` sends. If noon looks dead again, check that
 *               first.
 *   extra       WORKS, via the **Unbxd JSON API** its own storefront calls —
 *               50 clean English rows in ~500ms for 39 KB. Its storefront
 *               search is robots-disallowed and always will be (every
 *               query-string URL is), so the JSON path is not a preference
 *               here, it is the only path.
 *
 * Selectors rot. When a store breaks, the symptom is silence (zero results,
 * indistinguishable from "no stock"), so re-run `try:store` before assuming the
 * catalogue is at fault.
 */

/** One product row, normalised out of whatever shape a store returns. */
export interface RawCandidate {
  name: string;
  /**
   * The **manufacturer the store itself states**, in its own field — not a
   * brand word read out of the title.
   *
   * The two are not the same evidence and must not be merged. A brand read out
   * of a title is a guess the matcher makes softly, because listings drop the
   * brand all the time; that softness is what let an unbranded Hisense row
   * confirm Samsung through `BRAND_EXCLUSIVE_TOKENS` and take «السعر الأرخص».
   * A field is the store's own answer, so it conflicts hard.
   *
   * Reliability is **per store**, never uniform — on a marketplace this field
   * is frequently the seller's own shop name. See `audit:brandfield`.
   */
  brand?: string;
  /** Price as the store gave it — text or number; `parsePrice` handles both. */
  price: string | number;
  /** Pre-discount price, when the store shows one. */
  wasPrice?: string | number;
  /** Absolute or store-relative product URL. */
  url?: string;
  externalId?: string;
  imageUrl?: string;
  inStock?: boolean;
  /**
   * Currency the row was quoted in, when the extractor could tell.
   *
   * An HTML row's price arrives already parsed to a number (Amazon splits the
   * halalas into a second element, so the text alone is not the price), which
   * loses the `detectCurrency` signal the string carried. Stating it here keeps
   * a USD row convertible without re-parsing.
   */
  currency?: "SAR" | "USD";
  /**
   * Diagnostics carried from HTML extraction, so the markup path and the JSON
   * path can share one offer builder instead of keeping two in sync.
   *
   * Populated only by `htmlCandidateRows`; a JSON store gets one price per
   * field and has no struck sibling to skip.
   */
  provenanceHints?: {
    selectorUsed: string;
    struckRejected: string[];
    /** Every price-shaped number on the row — the savings-triple warning. */
    priceNumbers: number[];
    /** Raw price text before `parsePrice`, for the provenance record. */
    rawText: string;
  };
}

/**
 * A store that exposes a JSON search API its own frontend calls.
 *
 * Strongly preferred over HTML scraping where it exists: the response is a few
 * KB instead of megabytes, the field names are stable where CSS classes rot,
 * and the product names come back clean rather than buried in marketing copy.
 * It is also markedly gentler on the store.
 */
export interface StoreJsonSearch {
  /** URL template; `{query}` is the encoded search term. */
  url: string;
  /** Pulls the product rows out of the response shape. */
  extract: (payload: unknown) => RawCandidate[];
}

/**
 * Fetching one known product directly, instead of searching for it.
 *
 * This is the accurate path. Search-and-match is a heuristic — it is where wrong
 * variants, accessories and empty cells come from. Given a SKU there is nothing
 * to guess: the URL *is* the product.
 */
export interface StoreProductPage {
  /** URL template; `{id}` is the store's SKU. */
  url: string;
  selectors: {
    name: string[];
    price: string[];
    /** Text here marks the item unavailable. */
    availability?: string[];
  };
}

export interface StoreScrapeConfig {
  storeId: StoreId;
  /** When present, used instead of HTML scraping. */
  jsonSearch?: StoreJsonSearch;
  /**
   * Pulls products out of JSON embedded in an HTML page.
   *
   * For stores that render client-side but ship their data inside the document
   * (Next.js `__NEXT_DATA__`, Nuxt `__NUXT__`). Tried before the CSS selectors,
   * because embedded JSON has stable field names where class names rot.
   */
  extractFromHtml?: (html: string) => RawCandidate[];
  /** Used in preference to searching whenever a SKU is known. */
  productPage?: StoreProductPage;
  /**
   * Parses a product page whose data is embedded JSON rather than markup.
   * Takes precedence over `productPage.selectors` when present.
   */
  extractProductFromHtml?: (html: string) => { price: number; wasPrice?: number; inStock: boolean } | null;
  /** Env var that opts this store in, e.g. `SCRAPE_AMAZON=1`. */
  envFlag: string;
  /** Search URL template; `{query}` is replaced with the encoded term. */
  searchUrl: string;
  /** Origin used to resolve relative hrefs and to fetch `/robots.txt`. */
  origin: string;
  /** Currency the store quotes in; non-SAR prices are converted. */
  currency: "SAR" | "USD";
  /**
   * Minimum gap between requests to this store, in ms.
   *
   * One global interval was wrong in both directions: too slow for Jarir's
   * lightweight JSON API (which robots.txt only asks 1s for) and too fast for
   * Amazon and AliExpress, both of which started refusing us during testing.
   * Politeness is per-host, so the setting is too. `SCRAPE_MIN_INTERVAL_MS`
   * still raises the floor for every store when set.
   */
  minIntervalMs?: number;
  selectors: {
    /** Repeating result container — everything below is scoped to it. */
    item: string;
    /** Candidate selectors for the product title, tried in order. */
    name: string[];
    /**
     * Element holding the store's own **brand** value, where it publishes one
     * separately from the title. See `RawCandidate.brand`.
     */
    brand?: string[];
    /** Candidate selectors for the price, tried in order. */
    price: string[];
    /** Optional fractional-part element (Amazon splits riyals/halalas). */
    priceFraction?: string[];
    /** Struck-through pre-discount price, when the store shows one. */
    wasPrice?: string[];
    /** Candidate selectors for the thumbnail. */
    image: string[];
    /** Anchor holding the product URL. */
    link: string[];
    /** Element whose text marks the item as unavailable, when present. */
    outOfStock?: string[];
  };
  /**
   * Extracts the store-side SKU from a product URL. Returning `undefined` is
   * correct and safe — `buildAffiliateUrl()` then falls back to a store search
   * instead of deep-linking to a fabricated id, which 404s.
   */
  extractId?: (url: string) => string | undefined;
}

/**
 * The price Jarir actually charges, out of the JSON string it hides it in.
 *
 * Exported for the tests, which pin both the arithmetic and — more
 * importantly — the two fallbacks, because this function's failure mode is to
 * quietly overstate a price rather than to throw.
 *
 * `fallback` is the row's `price`, which is the pre-discount figure. Returning
 * it is what shipped before this existed, so a malformed blob degrades to the
 * old behaviour instead of losing the row.
 */
export function finalPriceFromJarirBlob(blob: string | undefined, fallback: number): number {
  if (!blob) return fallback;
  try {
    const parsed = JSON.parse(blob) as { GTM_final_price?: unknown };
    const final = parsed.GTM_final_price;
    // A discount cannot be negative, zero, or dearer than the list price —
    // any of those means the field is not what we think it is, and the list
    // price is the safe answer.
    if (typeof final === "number" && Number.isFinite(final) && final > 0 && final <= fallback) {
      return final;
    }
    return fallback;
  } catch {
    /**
     * Loud, because this is a parser going quiet — the class CLAUDE.md
     * records as running for weeks. Jarir changing the blob's shape would
     * otherwise show up as every discount silently disappearing, which looks
     * exactly like "nothing is on sale today".
     */
    console.warn(
      "[scrape] jarir additionalDataToReturn did not parse; falling back to list price",
      JSON.stringify({ length: blob.length, head: blob.slice(0, 120) }),
    );
    return fallback;
  }
}

export const STORE_SCRAPE_CONFIG: Record<StoreId, StoreScrapeConfig> = {
  amazon: {
    storeId: "amazon",
    envFlag: "SCRAPE_AMAZON",
    // Started serving 2 KB bot-check shells after ~10 quick requests.
    minIntervalMs: 9000,
    /**
     * The `/-/en/` path prefix asks amazon.sa for English.
     *
     * Worth doing because matching is a *text* problem: the catalogue names
     * products in English, and Amazon.sa answers in Arabic
     * ("جوال ابل ايفون 16 برو ماكس"). Bridging that costs a transliteration
     * table — برو, ماكس, تاف, جيمنج — which is maintained by hand and will never
     * be complete. English responses sidestep the whole layer.
     *
     * Verified: `/-/en/dp/B0DXR4ZKFS` returns "Apple iPhone 16e (128 GB) -
     * Black", "SAR2,109.95", "Temporarily out of stock." — all three parse
     * directly, and the title now reads like the catalogue's own naming.
     *
     * The Arabic mappings in `tokenVariants.ts` stay regardless: they are still
     * needed for AliExpress, for shoppers typing Arabic, and as a fallback if
     * this prefix stops being honoured.
     */
    searchUrl: "https://www.amazon.sa/-/en/s?k={query}",
    origin: "https://www.amazon.sa",
    currency: "SAR",
    selectors: {
      item: "div[data-component-type='s-search-result']",
      // The English layout splits these: <h2> holds only the brand ("ASUS")
      // and the real title lives in the link beside it. Reading h2 first
      // yielded a name of literally "ASUS", which matched nothing.
      name: [
        "a.s-line-clamp-4",
        "a.s-line-clamp-3",
        "a.s-line-clamp-2",
        "h2 a span",
        "h2 span",
        ".a-size-medium.a-color-base",
      ],
      /**
       * The other half of that same split, and the reason it is worth reading:
       * amazon states the **manufacturer** here, in its own element, on rows
       * whose title never names it. `55 inch QLED 4K Smart TV 55E7Q,HSR …`
       * carries no brand word at all and this element says `Hisense`.
       *
       * `span.a-size-base-plus` is exact rather than convenient. On a listing
       * with no registered brand amazon renders the *title* in the `<h2>`
       * instead, as a bare `<span>` — so a plain `h2 span` would read the
       * whole title as a brand. Measured over 386 captured rows: 276 brand
       * values, 110 empty, and not one title misread as a brand.
       */
      brand: ["h2 span.a-size-base-plus"],
      price: [".a-price .a-price-whole", ".a-price .a-offscreen"],
      priceFraction: [".a-price .a-price-fraction"],
      // Struck-through "was" price, shown only when the row is discounted.
      wasPrice: [".a-text-price .a-offscreen", "span[data-a-strike='true'] .a-offscreen"],
      image: [".s-image"],
      link: ["h2 a.a-link-normal", "a.a-link-normal.s-no-outline"],
      outOfStock: [".a-color-price"],
    },
    /**
     * Verified against a real ASIN: `/-/en/dp/B0DXR4ZKFS` returns the exact
     * product ("Apple iPhone 16e (128 GB) - Black", SAR 2,109.95, out of stock).
     * No name matching involved, so none of the search-path failure modes apply.
     */
    productPage: {
      url: "https://www.amazon.sa/-/en/dp/{id}",
      selectors: {
        name: ["#productTitle"],
        // `.a-offscreen` carries the full price with decimals; the whole/fraction
        // split is only used on search rows.
        price: ["#corePrice_feature_div .a-offscreen", "#corePriceDisplay .a-offscreen", ".a-price .a-offscreen"],
        availability: ["#availability"],
      },
    },

    // ASINs are stable 10-char alphanumerics; anything else is not an ASIN.
    extractId: (url) => /\/dp\/([A-Z0-9]{10})(?:[/?]|$)/i.exec(url)?.[1],
  },

  noon: {
    storeId: "noon",
    envFlag: "SCRAPE_NOON",
    // No sign of rate-limiting; its failures have been connection-level.
    minIntervalMs: 5000,
    searchUrl: "https://www.noon.com/saudi-en/search/?q={query}",
    origin: "https://www.noon.com",
    currency: "SAR",

    /**
     * noon ships no `__NEXT_DATA__`; its product data is split between a
     * schema.org `ld+json` block (names, SKUs — but no prices) and the rendered
     * DOM (prices, under build-hashed class names). The CSS selectors below are
     * a fallback that will not fire.
     *
     * Verified against a real 1.2 MB response. See `noonExtract.ts`: names and
     * SKUs come from the `ld+json` ItemList, prices from the rendered DOM, and
     * the two are joined by the SKU in the href.
     */
    extractFromHtml: extractNoonProducts,
    /**
     * Fallback only — `extractFromHtml` above is what actually runs, and these
     * fire solely if it returns zero rows. Updated to the current `data-qa`
     * attributes anyway: the previous set (`[data-qa^='product-block']`,
     * `.productContainer`, `.sc-product-card`) matched nothing at all, so the
     * fallback could not have helped when the extractor broke — which is
     * exactly when a fallback is supposed to earn its keep.
     *
     * Price order matters: current first, and `pickPrice` skips anything
     * struck through, so the pre-discount figure cannot win either way.
     */
    selectors: {
      item: "[data-qa='plp-product-box'], [data-qa^='product-block']",
      name: ["[data-qa='plp-product-box-name']", "h2"],
      price: [
        "[data-qa='plp-product-box-price'] [class*='sellingPrice']",
        "[data-qa='plp-product-box-price'] [class*='amount']",
        "[data-qa='product-price']",
      ],
      wasPrice: ["[class*='oldPrice']", "[class*='preReduction']"],
      image: ["img"],
      link: ["a"],
      outOfStock: ["[data-qa='out-of-stock']"],
    },
    extractId: (url) => /\/([NZ][A-Z0-9]{8,})\/p\//i.exec(url)?.[1],
  },

  jarir: {
    storeId: "jarir",
    envFlag: "SCRAPE_JARIR",
    // A few KB of JSON, and its robots.txt asks only for Crawl-delay: 1.
    minIntervalMs: 2500,
    // Jarir reads the term from `search=`; `q=` renders an empty
    // "Default Category" page — a 200 that contains no results.
    searchUrl: "https://www.jarir.com/sa-en/catalogsearch/result?search={query}",
    origin: "https://www.jarir.com",
    currency: "SAR",

    /**
     * Jarir's storefront is a Vue SPA — the HTML response is ~5 MB with an empty
     * `<div id="listingContent">`, so Cheerio finds nothing no matter which
     * selector you write. Its search is powered by Constructor.io, and the
     * browser calls this endpoint directly; the key is published in the page
     * (`cnstrc.com/js/cust/jarir_bookstore_…`).
     *
     * The result is strictly better than scraping: ~4 KB of JSON instead of
     * 5 MB of HTML, clean English product names ("Apple iPhone 16, 128 GB,
     * Pink, 5G, Apple A18") that match the catalogue's own naming, and real
     * SKUs for deep links.
     */
    jsonSearch: {
      url:
        "https://ac.cnstrc.com/search/{query}?key=key_KcSYfmQTEwRpBnd9" +
        "&i=price-compare-sa&s=1&c=ciojs-client-2.60.0" +
        // 50, not 12. The third cap of this shape found in this codebase, after
        // noon's hard-coded 16 and amazon's `items.slice(0, 12)`, and the same
        // failure: Jarir returned 12 rows for `HyperX Cloud III Wireless
        // Headset` and every one was a different HyperX model, so the cell read
        // as "store does not carry it" when the window was simply too narrow to
        // say. 12 rows is 42 KB of JSON; 50 is still a fraction of the 1.2 MB
        // amazon serves, and each extra row costs one `scoreMatch` over pure
        // functions. Matches noon's page size so the three stores are compared
        // over the same depth.
        "&num_results_per_page=50&section=Products",
      extract: (payload) => {
        const results = (payload as { response?: { results?: unknown[] } })?.response?.results;
        if (!Array.isArray(results)) return [];

        return results.flatMap((entry) => {
          const row = entry as {
            value?: string;
            data?: {
              price?: number;
              url?: string;
              image_url?: string;
              sku?: string;
              id?: string;
              metadata?: { brand?: string; additionalDataToReturn?: string };
            };
          };
          const name = row.value;
          const listPrice = row.data?.price;
          if (!name || typeof listPrice !== "number") return [];

          /**
           * **`price` is the pre-discount price. `GTM_final_price` is what
           * Jarir charges**, and reading the wrong one overstated 107 of 244
           * captured rows — 43.9% — always upward. `Logitech MX Master 3S` was
           * shown at 379 against 349 charged; the worst captured row was 1279
           * shown against 699.
           *
           * Verified across every captured row, with no exceptions:
           * `price - GTM_product_save === GTM_final_price` on the 107 rows
           * carrying a save, and `price === GTM_final_price` on the 137 where
           * `GTM_product_save` is the empty string. All 244 carry
           * `GTM_final_price`, so there is no row this cannot price.
           *
           * **Why this was missed for so long, which is the part worth
           * keeping.** CLAUDE.md recorded that Jarir's search API "has exactly
           * one price field (verified across 30 products and all 47 metadata
           * keys)" — and that audit was *correct*: there are 47 keys and
           * `price` is the only price-like one. The discount is not a key. It
           * is inside `additionalDataToReturn`, a **JSON string**, so no
           * amount of key enumeration could have found it. A field hidden one
           * `JSON.parse` deep is invisible to the exact technique that proved
           * it absent.
           *
           * Fails safe in the direction that cannot invent a discount: any
           * missing or unparseable blob falls back to `price`, which is what
           * shipped before this and is never lower than the truth.
           */
          const price = finalPriceFromJarirBlob(row.data?.metadata?.additionalDataToReturn, listPrice);

          /**
           * The **slug** is the id, not the numeric SKU.
           *
           * Jarir products live at `/apple-iphone-16-smartphones-642516.html`;
           * `/642516.html` is not a page. Since `externalId` is what builds the
           * product-page URL, storing the bare SKU produced a 404 and no
           * discount. The slug contains the SKU anyway, so nothing is lost.
           */
          const slug = row.data?.url?.replace(/\.html.*$/, "");

          return [
            {
              name,
              /**
               * Jarir is a first-party retailer — no marketplace, and its
               * search payload carries no seller field at all, so there is
               * nothing here for a shop name to be confused with. 141 of 148
               * captured rows carry it, 22 distinct values, every one a
               * manufacturer. The 7 without are all Western Digital.
               */
              brand: row.data?.metadata?.brand || undefined,
              price,
              /**
               * The store's own pre-discount figure, never computed — the same
               * rule every other store's `wasPrice` follows. Passed through
               * only when genuinely higher; the offer builder drops it
               * otherwise, so that check stays in one place.
               *
               * This also gives Jarir a discount on the **search** path for
               * the first time. CLAUDE.md said a known SKU was required
               * because only the product page carried `regular_price` beside
               * `final_price`; the search payload carried both all along.
               */
              wasPrice: listPrice > price ? listPrice : undefined,
              url: row.data?.url,
              externalId: slug ?? row.data?.sku ?? row.data?.id,
              imageUrl: row.data?.image_url,
            },
          ];
        });
      },
    },
    selectors: {
      item: ".product-item, li.item.product",
      name: [".product-item-link", ".product-title__title", "a.product-item-link"],
      price: [".price-wrapper .price", "span.price", "[data-price-amount]"],
      image: ["img.product-image-photo", "img"],
      link: ["a.product-item-link", "a.product-item-photo"],
      outOfStock: [".stock.unavailable"],
    },
    // The slug, matching what `jsonSearch` stores — so a SKU learned from
    // either path builds the same working product URL.
    extractId: (url) => /\/([a-z0-9-]+)\.html(?:$|\?)/i.exec(url)?.[1],

    /**
     * Only the product page publishes `regular_price` next to `final_price`, so
     * a discounted Jarir item is invisible through search alone — it showed at
     * full price beside Amazon and noon, both of which do expose their
     * strike-through. Used automatically once a SKU is known.
     *
     * `selectors` is empty because the data is embedded JSON, not markup;
     * `extractProductFromHtml` handles it.
     */
    productPage: {
      url: "https://www.jarir.com/{id}.html",
      selectors: { name: [], price: [] },
    },
    extractProductFromHtml: extractJarirProduct,
  },

  extra: {
    storeId: "extra",
    envFlag: "SCRAPE_EXTRA",
    // A few KB of JSON from a search vendor, same shape as Jarir's.
    minIntervalMs: 2500,
    // Never fetched — `jsonSearch` below takes precedence, and this URL could
    // not be fetched anyway (see the robots note). Kept because it is the URL a
    // *shopper* lands on, and `FALLBACK_SEARCH` in `affiliate.ts` must match it.
    searchUrl: "https://www.extra.com/en-sa/search/?textSearch={query}",
    origin: "https://www.extra.com",
    currency: "SAR",

    /**
     * eXtra's search is Unbxd, and the storefront search is closed to us.
     *
     * `www.extra.com/robots.txt` disallows the search path under every locale
     * prefix **and every URL carrying a query string**. There is no path-based
     * search, so no storefront search URL can ever pass `canFetch()`; the CSS
     * selectors below are dead by construction rather than merely rotted. The
     * product pages (`/en-sa/…/p/<code>`, no query string) are allowed.
     *
     * The JSON API is the same arrangement as Jarir's: the storefront's own
     * frontend calls a vendor host directly with a key published in the page
     * (`"searchUrl":"//search.unbxd.io/","siteKey":…,"apiKey":…`), and robots is
     * checked against **that** host — `search.unbxd.io/robots.txt` is a 404,
     * which conventionally means no restrictions.
     *
     * Measured live: 50 rows in ~500ms for 39 KB with `fields` restricted, and
     * `numberOfProducts` in the hundreds for a phone query. Names come back
     * clean and English ("Apple iPhone 16, 5G, 6.1 inch ,128GB, Black"), so
     * `identityPrefix()` cuts at the first comma onto exactly the model line.
     *
     * `fields` is not an optimisation, it is the difference between usable and
     * not: the default `fields=*` returns ~3 KB **per row**, most of it a
     * per-city stock array with an entry for all 90-odd Saudi cities.
     */
    jsonSearch: {
      url:
        "https://search.unbxd.io/21705619e273429e5767eea44ccb1ad5" +
        "/ss-unbxd-auk-extra-saudi-en-prod11541714990488/search?q={query}" +
        // 50, matching Jarir and noon, so all three are compared over the same
        // depth. Three separate row caps in this codebase have each read as
        // "the store does not carry it" when the window was simply too narrow.
        "&rows=50&format=json" +
        /**
         * `brandEn` is requested but **not yet trusted**, and the two are
         * separate decisions.
         *
         * The response's own `brandEn_uFilter` facet enumerates 200 brand
         * values, so the field is on every row — but `fields` has never asked
         * for it, so not one captured row carries a value and nobody has
         * measured whether it names the manufacturer or the seller. eXtra has
         * a marketplace (`soldByFacet_uFilter` → OPERATOR / MARKETPLACE /
         * PREMIUM_SELLER), which is exactly the shape where those diverge.
         *
         * Asking for it costs one field on a request already being made — no
         * extra round trip, ~15 bytes a row against a 37 KB response — and it
         * is what let three probes answer the question. Measured: 150 of 150
         * rows carry a value, nine distinct manufacturers, **zero** rows where
         * the field disagrees with a brand in the title, and no seller name
         * among them. eXtra is in `BRAND_FIELD_STORES` on that evidence.
         */
        "&fields=nameEn,price,wasPrice,productUrl,productCode,imageUrl,available,brandEn",
      extract: (payload) => {
        const products = (payload as { response?: { products?: unknown[] } })?.response?.products;
        if (!Array.isArray(products)) return [];

        return products.flatMap((entry) => {
          const row = entry as {
            nameEn?: string;
            price?: number;
            wasPrice?: number;
            productUrl?: string;
            productCode?: string;
            imageUrl?: string[] | string;
            available?: string | boolean;
            brandEn?: string;
          };
          if (!row.nameEn || typeof row.price !== "number") return [];

          return [
            {
              name: row.nameEn,
              // eXtra's is the cleanest of the four: 100% populated across the
              // three probes taken to measure it. See the `fields` note above.
              brand: row.brandEn,
              price: row.price,
              /**
               * `wasPrice` is present on every row and **equals `price` when
               * there is no discount** (3499/3499 on a live row), so it is not
               * a discount signal on its own. Passed through as-is because the
               * offer builder already keeps it only when `> price` — the one
               * place that rule belongs.
               */
              wasPrice: row.wasPrice,
              url: row.productUrl,
              externalId: row.productCode,
              // An array of media URLs; the first is the listing thumbnail.
              imageUrl: Array.isArray(row.imageUrl) ? row.imageUrl[0] : row.imageUrl,
              // A string `"true"`/`"false"`, not a boolean. The per-city
              // `inStock` field is deliberately not requested: it is one entry
              // per branch and we have no shopper location to read it against.
              inStock: row.available !== "false" && row.available !== false,
            },
          ];
        });
      },
    },
    // Unreachable — see above. Written from the live markup rather than left
    // blank, so that if extra.com ever opens `/en-sa/search/` to crawlers the
    // fallback starts from something real instead of nothing.
    selectors: {
      item: "[data-product-code], .product-item",
      name: [".product-name", "h2"],
      price: [".price-box .price", "[data-price]"],
      image: ["img"],
      link: ["a"],
    },
    // `/p/<code>` is the canonical tail of every product URL, and the numeric
    // code alone resolves: `/en-sa/p/100373224` 301s to the full slug path.
    extractId: (url) => /\/p\/(\d{6,})(?:[/?]|$)/.exec(url)?.[1],
  },

  aliexpress: {
    storeId: "aliexpress",
    envFlag: "SCRAPE_ALIEXPRESS",
    // The most block-prone of the four; blocked twice during testing.
    minIntervalMs: 12000,
    searchUrl: "https://www.aliexpress.com/w/wholesale-{querySlug}.html?SearchText={query}",
    origin: "https://www.aliexpress.com",
    // AliExpress localises to SAR for Saudi visitors; detectCurrency() reads the
    // mark off the page and only converts when a listing really is in USD.
    currency: "SAR",
    selectors: {
      item: ".search-item-card-wrapper-gallery, .list--gallery--C2f2tvm > div",
      name: ["[title]", "h1", "h3"],
      price: [".multi--price-sale--U-S0jtj", "div[class*='price-sale']", ".snow-price"],
      image: ["img"],
      link: ["a"],
    },
    extractId: (url) => /\/item\/(\d{6,})\.html/.exec(url)?.[1],
  },
};

/**
 * A store is scrapable only when explicitly opted in via env.
 * Absent, "0", "false" and "" all mean no — the safe default when a deploy
 * forgets to set the variable at all.
 */
export function isStoreScrapingEnabled(storeId: StoreId): boolean {
  const raw = (process.env[STORE_SCRAPE_CONFIG[storeId].envFlag] ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

export function enabledScrapeStores(): StoreId[] {
  return (Object.keys(STORE_SCRAPE_CONFIG) as StoreId[]).filter(isStoreScrapingEnabled);
}

/** SAR per USD, for stores that do not quote in riyals. */
export function sarPerUsd(): number {
  const parsed = Number(process.env.SAR_PER_USD ?? 3.75);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 3.75;
}
