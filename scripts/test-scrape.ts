/**
 * Tests for the scraping layer's pure functions.
 *
 *   npm run test:scrape
 *
 * These are the parts that break silently. A price that fails to parse or a
 * selector that stops matching does not throw — it produces an empty result
 * that looks exactly like "this store doesn't carry it", so a regression here
 * is invisible in the UI. `npm run typecheck` cannot catch any of it.
 *
 * Nothing here touches the network: HTML fixtures stand in for store pages,
 * which is also why they must be refreshed when a store reshapes its markup.
 */
import { readFileSync, readdirSync } from "node:fs";
import { normalize } from "../src/lib/search.ts";
import { parsePrice, detectCurrency } from "../src/lib/scrape/parsePrice.ts";
import { evaluateRobots } from "../src/lib/scrape/robots.ts";
import { explainMatch, scoreMatch, isPlausibleMatch, looksBlocked, ogImageFromHtml, parseSearchHtml, parseSearchJson, pickFromCandidates, structuredPriceFromHref, explainPriceSanity } from "../src/lib/scrape/priceFetcher.ts";
import { extractNoonProducts } from "../src/lib/scrape/noonExtract.ts";
import { STORE_SCRAPE_CONFIG, finalPriceFromJarirBlob } from "../src/lib/scrape/storeSelectors.ts";
import { findProductsInJson, readEmbeddedJson } from "../src/lib/scrape/embeddedJson.ts";
import { BRAND_EXCLUSIVE_TOKENS, conditionMarker, cpuFamily, extractComponents, modelCodes, numberSlots, panelFamilies, SLOT_UNITS, toLatinQuery, tokenizeForMatch } from "../src/lib/scrape/tokenVariants.ts";
import { TILE_BANDS } from "../src/lib/format.ts";
import { isRenderableStoreImage } from "../src/lib/storeImageHosts.ts";
import { isComparableOffer, isShowableOffer, withOffers } from "../src/lib/pricing.ts";
import { PRODUCTS } from "../src/lib/products.ts";
import type { AvailableOffer, Product, StoreOffer } from "../src/lib/types.ts";

let pass = 0;
let fail = 0;

function check(label: string, actual: unknown, expected: unknown) {
  if (actual === expected) pass += 1;
  else {
    fail += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
  }
}

// --- price parsing ---------------------------------------------------------
// Arabic-Indic digits and comma-vs-dot separators are the two ways a price
// silently becomes NaN or 100x wrong.
check("plain", parsePrice("4699"), 4699);
check("SAR prefix", parsePrice("SAR 4,699.00"), 4699);
check("thousands comma", parsePrice("4,699"), 4699);
check("riyal mark", parsePrice("ر.س 1,299.50"), 1299.5);
check("arabic digits", parsePrice("٤٦٩٩"), 4699);
check("arabic sep + decimal", parsePrice("٤٬٦٩٩٫٥٠"), 4699.5);
check("euro style decimal", parsePrice("1.299,00"), 1299);
check("comma decimal", parsePrice("1299,00"), 1299);
check("dot thousands", parsePrice("1.299"), 1299);
check("usd", parsePrice("US $12.34"), 12.34);
check("empty", parsePrice(""), null);
check("null", parsePrice(null), null);
check("no digits", parsePrice("Out of stock"), null);
check("absurd", parsePrice("99999999"), null);
check("zero", parsePrice("0"), null);
check("trailing dot", parsePrice("4,699."), 4699);

check("cur usd", detectCurrency("US $12.34"), "USD");
check("cur sar", detectCurrency("SAR 100"), "SAR");
check("cur ar", detectCurrency("ر.س 100"), "SAR");
check("cur none", detectCurrency("100"), null);

// --- robots.txt ------------------------------------------------------------
const basic = `
User-agent: *
Disallow: /checkout
Disallow: /account
Allow: /s

User-agent: BadBot
Disallow: /
`;
check("allowed path", evaluateRobots(basic, "/s?k=iphone").allowed, true);
check("disallowed path", evaluateRobots(basic, "/checkout").allowed, false);
check("unlisted path", evaluateRobots(basic, "/product/123").allowed, true);

// Longest match wins, Allow beats Disallow at equal length.
const longest = `
User-agent: *
Disallow: /s
Allow: /s/deals
`;
check("longest match allow", evaluateRobots(longest, "/s/deals/x").allowed, true);
check("longest match disallow", evaluateRobots(longest, "/s/other").allowed, false);

// A group naming us overrides the wildcard group.
const specific = `
User-agent: *
Allow: /

User-agent: PriceCompareSA
Disallow: /
`;
check("specific overrides wildcard", evaluateRobots(specific, "/anything").allowed, false);

// Empty Disallow means "allow all", not "block all".
check("empty disallow", evaluateRobots("User-agent: *\nDisallow:", "/x").allowed, true);

// Wildcards and end-anchors.
const wild = `
User-agent: *
Disallow: /*.pdf$
Disallow: /tmp/*/private
`;
check("wildcard ext", evaluateRobots(wild, "/docs/a.pdf").allowed, false);
check("wildcard ext non-match", evaluateRobots(wild, "/docs/a.pdf.html").allowed, true);
check("wildcard mid", evaluateRobots(wild, "/tmp/x/private").allowed, false);

check("crawl delay", evaluateRobots("User-agent: *\nCrawl-delay: 10\nDisallow: /x", "/y").crawlDelaySeconds, 10);
check("comments ignored", evaluateRobots("# hi\nUser-agent: *\nDisallow: /a # trailing", "/a").allowed, false);

// --- HTML parsing (Amazon-shaped) -----------------------------------------
const amazonHtml = `
<div data-component-type="s-search-result">
  <h2><a class="a-link-normal" href="/dp/B0CHX1W1XY/ref=sr_1"><span>Apple iPhone 16 Pro 256GB Black Titanium</span></a></h2>
  <div class="a-price"><span class="a-offscreen">SAR 4,699.00</span><span class="a-price-whole">4,699</span><span class="a-price-fraction">00</span></div>
  <img class="s-image" src="https://m.media-amazon.com/images/I/x.jpg" />
</div>`;

const amazon = parseSearchHtml(amazonHtml, STORE_SCRAPE_CONFIG.amazon, "iPhone 16 Pro");
check("amazon price", amazon?.price, 4699);
check("amazon asin", amazon?.externalId, "B0CHX1W1XY");
check("amazon instock", amazon?.inStock, true);
check("amazon url absolute", amazon?.url.startsWith("https://www.amazon.sa/dp/"), true);
check("amazon currency", amazon?.currency, "SAR");

// The match guard: a case must not satisfy a phone query.
const caseHtml = `
<div data-component-type="s-search-result">
  <h2><a class="a-link-normal" href="/dp/B0CASE12345"><span>Silicone Case for iPhone 16 Pro</span></a></h2>
  <div class="a-price"><span class="a-price-whole">49</span></div>
</div>`;
check("case rejected for device query", parseSearchHtml(caseHtml, STORE_SCRAPE_CONFIG.amazon, "iPhone 16 Pro"), null);

// ...but an accessory query must still reach accessories.
const caseForCaseQuery = parseSearchHtml(caseHtml, STORE_SCRAPE_CONFIG.amazon, "Silicone Case iPhone 16 Pro");
check("case matches accessory query", caseForCaseQuery?.price, 49);

// Same guard in Arabic: "جراب" is an accessory word, "ايفون" alone is not.
const arabicCase = `
<div data-component-type="s-search-result">
  <h2><a class="a-link-normal" href="/dp/B0ARAB12345"><span>جراب ايفون 16 برو سيليكون</span></a></h2>
  <div class="a-price"><span class="a-price-whole">59</span></div>
</div>`;
check("arabic case rejected for device query", parseSearchHtml(arabicCase, STORE_SCRAPE_CONFIG.amazon, "ايفون 16 برو"), null);
check("arabic case matches accessory query", parseSearchHtml(arabicCase, STORE_SCRAPE_CONFIG.amazon, "جراب ايفون 16 برو")?.price, 59);

// Wrong model number must be rejected outright.
const wrongModel = `
<div data-component-type="s-search-result">
  <h2><a class="a-link-normal" href="/dp/B0OLD123456"><span>Apple iPhone 15 Pro 256GB</span></a></h2>
  <div class="a-price"><span class="a-price-whole">3,999</span></div>
</div>`;
check("wrong model rejected", parseSearchHtml(wrongModel, STORE_SCRAPE_CONFIG.amazon, "iPhone 16 Pro"), null);

// No fabricated id when the URL has no ASIN.
const noAsin = `
<div data-component-type="s-search-result">
  <h2><a class="a-link-normal" href="/gp/slredirect/xyz"><span>Apple iPhone 16 Pro 256GB</span></a></h2>
  <div class="a-price"><span class="a-price-whole">4,699</span></div>
</div>`;
check("no fabricated id", parseSearchHtml(noAsin, STORE_SCRAPE_CONFIG.amazon, "iPhone 16 Pro")?.externalId, undefined);

// Empty page yields null rather than throwing.
check("empty html", parseSearchHtml("<html><body>nothing</body></html>", STORE_SCRAPE_CONFIG.amazon, "iPhone 16 Pro"), null);

// USD conversion (AliExpress-shaped).
const aliHtml = `
<div class="search-item-card-wrapper-gallery">
  <a href="/item/1005006789012.html" title="Anker USB C Charger 65W"></a>
  <div class="snow-price">US $12.00</div>
</div>`;
const ali = parseSearchHtml(aliHtml, STORE_SCRAPE_CONFIG.aliexpress, "Anker USB C Charger");
check("ali sar conversion", ali?.price, 45);
check("ali source currency", ali?.sourceCurrency, "USD");
check("ali source price", ali?.sourcePrice, 12);
check("ali item id", ali?.externalId, "1005006789012");

// --- guards learned from live store pages ---------------------------------
// Every fixture below is shortened from a real amazon.sa / aliexpress result.
const amz = (title: string, price: string, href = "/dp/B0TEST12345") => `
<div data-component-type="s-search-result">
  <h2><a class="a-link-normal" href="${href}"><span>${title}</span></a></h2>
  <div class="a-price"><span class="a-price-whole">${price}</span></div>
</div>`;

const A = STORE_SCRAPE_CONFIG.amazon;

// Arabic listings must answer English catalogue names — Amazon.sa lists in Arabic.
check(
  "en query matches ar listing",
  parseSearchHtml(amz("جوال ابل ايفون 16 (128 جيجابايت) - أسود", "3,069"), A, "Apple iPhone 16")?.price,
  3069,
);

// Variant guard: a Pro Max listing must not price a plain Pro, and vice versa.
check(
  "pro query rejects pro max",
  parseSearchHtml(amz("ابل موبايل ايفون 16 برو ماكس (256 جيجابايت)", "3,690"), A, "Apple iPhone 16 Pro"),
  null,
);
check(
  "base query rejects pro",
  parseSearchHtml(amz("جوال ابل ايفون 16 برو (256 جيجابايت)", "3,690"), A, "Apple iPhone 16"),
  null,
);
check(
  "pro max query matches pro max",
  parseSearchHtml(amz("ابل موبايل ايفون 16 برو ماكس (256 جيجابايت)", "3,690"), A, "iPhone 16 Pro Max")?.price,
  3690,
);

// A long marketing description must not trip the accessory guard: this real
// title contains "بطارية" (battery), which is an accessory word.
check(
  "description battery does not block",
  parseSearchHtml(
    amz("جوال آبل آيفون 17 برو 256 GB: شاشة 6.3 بوصة، عمر بطارية متطور، نظام كاميرا برو فيوجن", "4,949"),
    A,
    "iPhone 17 Pro 256GB",
  )?.price,
  4949,
);

// Refurbished units sit among new listings and would win the cheapest badge.
check(
  "refurbished rejected",
  parseSearchHtml(amz("جوال ايفون 15 برو (مجدد) من ابل (256 جيجابايت)", "2,499"), A, "Apple iPhone 15 Pro"),
  null,
);

// Brand is soft: listings often omit it, but a different brand disqualifies.
check(
  "missing brand tolerated",
  parseSearchHtml(amz("ايفون 17 سعة 256 جيجابايت", "3,700"), A, "Apple iPhone 17")?.price,
  3700,
);
check(
  "conflicting brand rejected",
  parseSearchHtml(amz("جوال سامسونج جالكسي اس 24 الترا", "4,200"), A, "Apple iPhone 16"),
  null,
);

// Instalment text must never be read as the price (80.10 ×4 vs the real 340.19).
const aliInstalment = `
<div class="search-item-card-wrapper-gallery">
  <a href="/item/1005006789012.html" title="شاحن لابتوب أنكر USB C بقوة 140 واط"></a>
  <div class="k8_l8"><span class="nn_a7">80.1ر.س. ريال قسطها على 4 دفعات بدون فوائد</span></div>
  <div class="k8_ly"><span>340.19ر.س.</span></div>
</div>`;
check(
  "instalment price ignored",
  parseSearchHtml(aliInstalment, STORE_SCRAPE_CONFIG.aliexpress, "Anker Charger")?.price,
  340.19,
);

// --- soft-block detection --------------------------------------------------
// Amazon answers a throttled request with 200 and a ~2 KB body of `&nbsp;`.
// Read as "no results" it gets cached as a miss for 6h and sends you off to
// rewrite selectors that were never broken.
check(
  "empty shell is a block",
  looksBlocked(`<html><head><title>Amazon.sa</title></head><body>&nbsp;</body></html>`),
  true,
);
check("captcha is a block", looksBlocked(`<html><body>Enter the characters you see below</body></html>`), true);
check(
  "real page is not a block",
  looksBlocked(`<html><body>${"<div>Apple iPhone 16 Pro 256GB 4,699 SAR</div>".repeat(3000)}</body></html>`),
  false,
);

// --- capacity matching (two-pass) ------------------------------------------
// Catalogue names pin one configuration ("…M4 16GB 256GB") while a store's
// first results page often lists another. Requiring an exact capacity returned
// *no price at all* for products plainly on the page; accepting any capacity
// would quote a 512GB price on a 256GB row. Hence: exact first, same model
// second, and the answer is labelled.
const air512 = amz("جهاز ماك بوك اير 2025 من ابل بشاشة 13 بوصة وشريحة M4 وذاكرة 16 جيجابايت وذاكرة 512 جيجا", "5,330");

const exact = parseSearchHtml(air512, A, 'Apple MacBook Air 13" M4 16GB 512GB');
check("exact capacity matches", exact?.price, 5330);
check("exact capacity flagged exact", exact?.exactVariant, true);

const variant = parseSearchHtml(air512, A, 'Apple MacBook Air 13" M4 16GB 256GB');
check("different capacity still finds the model", variant?.price, 5330);
check("different capacity flagged inexact", variant?.exactVariant, false);

// The fallback must not become a licence to match anything: a different model
// is still a miss, capacity or not.
check(
  "fallback does not cross model lines",
  parseSearchHtml(air512, A, 'Apple MacBook Pro 14" M4 16GB 512GB'),
  null,
);
check(
  "fallback does not cross chip generations",
  parseSearchHtml(air512, A, 'Apple MacBook Air 13" M3 16GB 256GB'),
  null,
);

/**
 * …and on a graphics card the memory size **is** the model, so there is no
 * second pass to fall back to.
 *
 * noon's `Palit GeForce RTX 5060 Ti Dual 8GB` reached the UI at 2,150 against a
 * 16GB query, labelled «سعة مختلفة: 8GB» — a label that reads like a colour
 * choice for what is a different card at a different price. CLAUDE.md already
 * requires that an RTX 4070 listing never answer an RTX 4060 query; VRAM
 * carries the same weight, so `capacityPasses` withholds the relaxed pass for
 * `components` and the exact-pass capacity conflict stands.
 *
 * `storage` keeps both passes on purpose: all four cached SSD cells state the
 * capacity they were asked for, so there is no observed defect, and a drive
 * whose page lists the 2TB is the MacBook case again.
 */
const gpu8gb = amz("Palit GeForce RTX 5060 Ti Dual 8GB GDDR7 Graphics Card, Blackwell, 4608 CUDA Cores", "2,150");
check(
  "a components query gets no relaxed capacity pass",
  parseSearchHtml(gpu8gb, A, "NVIDIA GeForce RTX 5060 Ti 16GB Graphics Card", 2199, "geforce", "components"),
  null,
);
check(
  "…and the same row still answers its own capacity",
  parseSearchHtml(gpu8gb, A, "NVIDIA GeForce RTX 5060 Ti 8GB Graphics Card", 1899, "geforce", "components")?.price,
  2150,
);
check(
  "storage keeps the relaxed pass",
  parseSearchHtml(
    amz("Kingston NV3 2TB M.2 2280 NVMe Internal SSD, Up to 6000MB/s Read", "899"),
    A,
    "Kingston NV3 1TB NVMe SSD",
    249,
    // No `baseModel`: `NV3` tokenises to `nv` + `3`, so there is no single token
    // to require — the same reason 48 catalogue products carry none.
    undefined,
    "storage",
  )?.exactVariant,
  false,
);

// --- compatibility-marker guard --------------------------------------------
// Real amazon.sa rows for "MacBook Air 13 M3". The page is *entirely*
// accessories — Amazon.sa no longer stocks that laptop — so every one of these
// must be rejected, or the laptop gets priced at SAR 135 from a screen filter.
const macQuery = 'Apple MacBook Air 13" M3 8GB 256GB';
for (const [label, title] of [
  ["privacy filter", "شاشة خصوصية مغناطيسية لجهاز ماك بوك اير 13.6 بوصة (2022-2025، M2، M3.M4) من ايبروكو"],
  ["compatible case", "بلوسوان حافظة صلبة متوافقة مع ماك بوك اير 13 انش M5 M4 M3 M2"],
  ["matte protector", "واقي شاشة مات لجهاز ماك بوك اير 13 بوصة (M2-M5)، عبوة من قطعتين"],
  ["hard shell", "حافظة لابتوب ماك بوك اير 13.6 انش من ايوكو M5-M2، شفاف للغاية | غطاء صلب"],
] as const) {
  check(`${label} rejected`, parseSearchHtml(amz(title, "135"), A, macQuery), null);
}

// The marker must not reject the laptop itself.
check(
  "real laptop still matches",
  parseSearchHtml(
    amz("جهاز ماك بوك اير 2025 من ابل بشاشة 13 بوصة وشريحة ابل M3 وذاكرة 8 جيجابايت وذاكرة 256 جيجا", "4,299"),
    A,
    macQuery,
  )?.price,
  4299,
);

// An accessory query must still reach accessories.
check(
  "accessory query still reaches accessories",
  parseSearchHtml(amz("حافظة متوافقة مع ماك بوك اير 13", "89"), A, "MacBook Air case حافظة")?.price,
  89,
);

// --- component specs are confirming, not required --------------------------
// The catalogue name is `ASUS TUF Gaming A15 Ryzen 7 RTX 4060 16GB`. Stores
// name the model line and leave the silicon to bullet points, so requiring
// every token meant no gaming laptop ever matched — six in a row came back
// "no-match" against live Amazon.
const tufQuery = "ASUS TUF Gaming A15 Ryzen 7 RTX 4060 16GB";

check(
  "laptop matches without spec words",
  parseSearchHtml(amz("لابتوب اسوس تاف جيمنج A15 للالعاب", "4,999"), A, tufQuery)?.price,
  4999,
);
check(
  "laptop matches with matching specs",
  parseSearchHtml(amz("لابتوب ASUS TUF Gaming A15 رايزن 7 وكرت RTX 4060", "4,999"), A, tufQuery)?.price,
  4999,
);

// The relaxation must not let a different GPU through.
check(
  "conflicting GPU rejected",
  parseSearchHtml(amz("لابتوب اسوس تاف جيمنج A15 بكرت RTX 4070", "6,499"), A, tufQuery),
  null,
);
check(
  "conflicting CPU rejected",
  parseSearchHtml(amz("لابتوب اسوس تاف جيمنج A15 معالج Ryzen 9", "5,999"), A, tufQuery),
  null,
);

// A graphics card query is *about* the component — it must still work, and
// must not match a laptop that merely contains one.
check(
  "gpu query matches the gpu",
  parseSearchHtml(amz("بطاقة رسومات NVIDIA GeForce RTX 4070 Super 12GB", "2,899"), A, "NVIDIA GeForce RTX 4070 Super 12GB")?.price,
  2899,
);
check(
  "gpu query rejects a laptop with that gpu",
  parseSearchHtml(amz("لابتوب اسوس تاف جيمنج A15 بكرت RTX 4070 Super", "6,499"), A, "NVIDIA GeForce RTX 4070 Super 12GB"),
  null,
);

// --- CPU family conflict ---------------------------------------------------
// Real English Amazon result: a query for the Ryzen model matched
// "TUF Gaming A15 FX507VV-I7161G / Intel Corei7-13620H" — an Intel laptop,
// 2,000 SAR apart. `extractComponents` compares like with like and cannot see
// that Ryzen and Intel are alternatives.
const tufRyzen = "ASUS TUF Gaming A15 Ryzen 7 RTX 4060 16GB";
check(
  "intel listing rejected for ryzen query",
  parseSearchHtml(amz("TUF Gaming A15 FX507VV-I7161G / Intel Corei7-13620H, RTX 4060", "5,499"), A, tufRyzen),
  null,
);
check(
  "ryzen listing matches ryzen query",
  parseSearchHtml(amz("TUF Gaming A15 Gaming Laptop, AMD Ryzen 7 7445HS, RTX 4060", "5,499"), A, tufRyzen)?.price,
  5499,
);
check(
  "intel listing matches intel query",
  parseSearchHtml(
    amz("TUF Gaming A16 / Intel Core i7-13620H, RTX 4060", "5,499"),
    A,
    "ASUS TUF Gaming A16 Intel Core i7 RTX 4060",
  )?.price,
  5499,
);

// --- embedded JSON (noon-shaped) -------------------------------------------
// noon renders client-side but ships its data in __NEXT_DATA__. The walker is
// shape-agnostic on purpose: noon is unreachable from the dev machine, so
// encoding a schema would be an unverifiable guess.
{
  const payload = {
    props: {
      pageProps: {
        catalog: {
          hits: [
            { name: "Apple iPhone 16 128GB Black", sku: "N70123456V", sale_price: 3199, url: "/p/1" },
            { title: "Some Navigation Entry", id: "nav-1" },
          ],
        },
      },
    },
  };
  const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(payload)}</script>`;
  const rows = findProductsInJson(readEmbeddedJson(html, "__NEXT_DATA__"));
  check("embedded json finds the product", rows.length, 1);
  check("embedded json reads the price", rows[0]?.price, 3199);
  check("embedded json reads the sku", rows[0]?.externalId, "N70123456V");
  check(
    "embedded json ignores non-products",
    rows.some((r) => r.name.includes("Navigation")),
    false,
  );
}

// --- noon: ld+json names joined to DOM prices by SKU -----------------------
// noon splits its data: the schema.org ItemList has clean names and SKUs but no
// prices, while prices sit in the DOM under build-hashed class names. Neither
// half is usable alone, so they are joined on the SKU in the href.
{
  const noonHtml = `
<script type="application/ld+json">${JSON.stringify({
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: [
      {
        "@type": "ListItem",
        position: 1,
        name: "iPhone 16 128GB Black 5G With FaceTime - Middle East Version",
        url: "https://www.noon.com/saudi-en/iphone-16-128gb-black/N70105548V/p/",
      },
    ],
  })}</script>
<div data-qa="plp-product-box">
  <a href="/saudi-en/iphone-16-128gb-black/N70105548V/p/?o=abc"></a>
  <strong class="_productPrice_1g0br_27 _productPrice_pfnkn_102">3,216.50</strong>
</div>`;

  const rows = extractNoonProducts(noonHtml);
  check("noon extracts one row", rows.length, 1);
  check("noon price joined by sku", rows[0]?.price, 3216.5);
  check("noon sku", rows[0]?.externalId, "N70105548V");
  check("noon uses the ld+json name", rows[0]?.name.startsWith("iPhone 16 128GB Black"), true);

  const picked = pickFromCandidates(rows, STORE_SCRAPE_CONFIG.noon, "Apple IPhone 16 128GB");
  check("noon row matches the catalogue name", picked?.price, 3216.5);
  check("noon match is exact", picked?.exactVariant, true);

  // A hash change must not break it — only the semantic part is matched.
  const rehashed = noonHtml.replace(/_productPrice_1g0br_27/g, "_productPrice_zz999_11");
  check("noon survives class-hash churn", extractNoonProducts(rehashed)[0]?.price, 3216.5);
}

/**
 * noon's product photo, and the placeholder that sits in front of it.
 *
 * noon was the only enabled store returning no image at all — 0 of 679
 * captured rows — so every noon-priced product rendered the generated tile and
 * looked like a product with no photograph. This extractor is noon's real
 * path; the CSS selectors in `storeSelectors.ts` are a fallback that matches
 * nothing here, so the image had to be read in this file or nowhere.
 *
 * The first `<img>` in every image section is a grey `media-placeholder.svg`
 * on `/s/app/…`. "First image in the block" would have returned it for every
 * row on the page and looked like it was working, which is why the assertion
 * below is that the placeholder is *not* selected rather than merely that
 * something was.
 *
 * `/p/` is a routing prefix, not a hashed class: measured at 679/679 across
 * the captures, against 97.3% for `_productImage` and 67.3% for keying on the
 * SKU. This file already records what noon's class renames cost twice.
 */
{
  const withImage = `
<div data-qa="plp-product-box">
  <a href="/saudi-en/iphone-16-128gb-black/N70105548V/p/?o=abc"></a>
  <div data-qa="productImagePLP_iPhone 16">
    <img class="_placeholderContainer_a0aok_7" src="https://f.nooncdn.com/s/app/com/noon/images/media-placeholder.svg" alt="placeholder"/>
    <img class="_productImage_1yztz_82" src="https://f.nooncdn.com/p/pzsku/ZABC123/45/1748256013/real.jpg?width=800" alt="iPhone 16"/>
  </div>
  <strong class="_productPrice_1g0br_27">3,216.50</strong>
</div>`;

  const row = extractNoonProducts(withImage)[0];
  check(
    "noon extracts the product photo",
    row?.imageUrl,
    "https://f.nooncdn.com/p/pzsku/ZABC123/45/1748256013/real.jpg?width=800",
  );
  check("noon skips the placeholder svg", row?.imageUrl?.includes("media-placeholder"), false);

  // The class is hashed and noon has renamed it before. The `/p/` path is what
  // is actually being matched, so the row must survive losing the class.
  const declassed = withImage.replace(/_productImage_1yztz_82/g, "_x_zz999_1");
  check(
    "noon photo survives class-hash churn",
    extractNoonProducts(declassed)[0]?.imageUrl?.includes("/p/pzsku/"),
    true,
  );

  // A row with no product image at all must stay undefined rather than fall
  // back to page furniture — the logo and the language icons are also on
  // f.nooncdn.com, under /s/app/.
  const noImage = withImage.replace(/<img[^>]*_productImage[^>]*\/>/, "");
  check("noon states no image rather than the chrome", extractNoonProducts(noImage)[0]?.imageUrl, undefined);
}

/**
 * The host allowlist, which is the difference between a tile and a broken card.
 *
 * `next/image` does not throw on a host `next.config.ts` omits: it renders an
 * `<img>` whose optimiser URL answers `400`, so the shopper gets the browser's
 * broken-image glyph. That is strictly worse than the generated tile it
 * replaced, and nothing logs it.
 *
 * It has already happened once. The first cut of the host list was written
 * from memory and said `cdn.jarir.com`; Jarir serves `ak-asset.jarir.com`, so
 * all 244 captured Jarir rows would have rendered broken. The first assertion
 * below is that exact URL pair.
 */
{
  check(
    "jarir's real asset host is renderable",
    isRenderableStoreImage("https://ak-asset.jarir.com/akeneo-prod/asset/a/2/7/f/a27.jpg"),
    true,
  );
  check(
    "the remembered jarir host is NOT renderable",
    isRenderableStoreImage("https://cdn.jarir.com/akeneo-prod/asset/a/2/7/f/a27.jpg"),
    false,
  );
  check(
    "noon photos are renderable",
    isRenderableStoreImage("https://f.nooncdn.com/p/pzsku/ZABC/45/1/real.jpg?width=800"),
    true,
  );
  check(
    "amazon photos are renderable",
    isRenderableStoreImage("https://m.media-amazon.com/images/I/71ihnpd4N3L._AC_UL320_.jpg"),
    true,
  );
  check(
    "extra photos are renderable",
    isRenderableStoreImage("https://media.extra.com/s/aurora/100347939_800/x?locale=en-GB,en-*,*"),
    true,
  );
  // Every rejection below currently renders as the tile, which is correct.
  check("an unlisted host is rejected", isRenderableStoreImage("https://evil.example.com/x.jpg"), false);
  check("http is rejected", isRenderableStoreImage("http://m.media-amazon.com/x.jpg"), false);
  check(
    "a srcset is not a URL",
    isRenderableStoreImage("https://m.media-amazon.com/a.jpg 1x, https://m.media-amazon.com/b.jpg 2x"),
    false,
  );
  check("a relative path is rejected", isRenderableStoreImage("/images/x.jpg"), false);
  check("undefined is rejected", isRenderableStoreImage(undefined), false);
}

/**
 * The known-SKU path had no image at all.
 *
 * Both product-page builders — `parseProductPage` and
 * `buildOfferFromProductJson` — assembled a `ScrapedOffer` without `imageUrl`,
 * so a **pinned** product rendered the generated tile while its unpinned
 * neighbours showed photographs. One SKU is pinned today, which is the only
 * reason nobody saw it; CLAUDE.md calls pinning the structural fix and lists 69
 * more as pinnable, so the hole widens exactly as that work proceeds.
 *
 * Read from `og:image` rather than a per-store selector because there are no
 * product-page captures on disk, and a hand-written selector per store would be
 * the same unmeasured guess that put `cdn.jarir.com` in the host list.
 *
 * All four spellings are asserted. A regex that assumes `property` comes before
 * `content` is a rule that silently never fires on half the stores — the
 * dead-vocabulary shape this file records for `5g` and `i5`.
 */
{
  const img = "https://ak-asset.jarir.com/akeneo-prod/asset/a/b/c/real.jpg";
  check(
    "og:image, property before content",
    ogImageFromHtml(`<meta property="og:image" content="${img}"/>`),
    img,
  );
  check(
    "og:image, content before property",
    ogImageFromHtml(`<meta content="${img}" property="og:image"/>`),
    img,
  );
  check("og:image via name=", ogImageFromHtml(`<meta name="og:image" content="${img}">`), img);
  check(
    "og:image with single quotes",
    ogImageFromHtml(`<meta property='og:image' content='${img}'>`),
    img,
  );
  check("no og:image is silence", ogImageFromHtml("<html><head></head></html>"), undefined);
  // og:image:width sits next to og:image on most pages and must not be read as
  // the image — the pattern requires the exact property value.
  check(
    "og:image:width is not the image",
    ogImageFromHtml(`<meta property="og:image:width" content="800">`),
    undefined,
  );
}

/**
 * noon renders 50 rows per page and every one of them is extractable.
 *
 * There used to be a `found.length >= 16` break in the extractor, and the docs
 * blamed the resulting ~15 candidates on `ld+json` coverage — noon puts only 15
 * products in its ItemList. That stopped being the limiter when names started
 * coming from the DOM `title` attribute: measured on a real 1.05 MB capture, all
 * 50 `plp-product-box` blocks carry a SKU, a title and a price against 15
 * ItemList entries. Two thirds of what noon offered was discarded before any
 * rule saw it. This fixture has **no ld+json at all**, which is the part that
 * would have failed under the old explanation.
 */
{
  const rows = Array.from(
    { length: 30 },
    (_, i) => `
<div data-qa="plp-product-box">
  <a href="/saudi-en/thing-${i}/N7010${String(i).padStart(4, "0")}V/p/"></a>
  <h2 data-qa="plp-product-box-name" title="Test Product ${i}"></h2>
  <div data-qa="plp-product-box-price"><strong class="_amount_1o2w0_59">${100 + i}</strong></div>
</div>`,
  ).join("");
  const extracted = extractNoonProducts(rows);
  check("noon extracts every rendered row, not the first 16", extracted.length, 30);
  check("noon reads the name from the DOM when ld+json is absent", extracted[29]?.name, "Test Product 29");
  check("noon row past the old cap keeps its price", extracted[29]?.price, 129);
}

// --- discounts: the store's own struck-through price, never derived --------
// noon renders the sale price and the original in sibling blocks. The original
// sits behind React hydration comments, and the build-hashed class name
// (`_preReductionPrice_1g0br_45`) contains digits that a naive number-grab
// reads as the price — which is exactly how this silently returned nothing.
{
  const ld = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "ItemList",
    itemListElement: [
      { "@type": "ListItem", name: "iPhone 16 128GB Black", url: "https://www.noon.com/saudi-en/x/N70105548V/p/" },
    ],
  });

  const discounted =
    `<script type="application/ld+json">${ld}</script>` +
    `<div data-qa="plp-product-box">` +
    `<a href="/saudi-en/x/N70105548V/p/"></a>` +
    `<div class="_sellingPrice_1g0br_11"><strong class="_productPrice_1g0br_27">3216.50</strong></div>` +
    `<div class="_preReductionPrice_1g0br_45"><span class="strikeThrough"><!-- --> <!-- -->3799</span><span>15%</span></div>` +
    `</div>`;

  const rows = extractNoonProducts(discounted);
  check("discount: sale price is the price", rows[0]?.price, 3216.5);
  check("discount: original captured", rows[0]?.wasPrice, 3799);

  const offer = pickFromCandidates(rows, STORE_SCRAPE_CONFIG.noon, "Apple IPhone 16 128GB");
  check("discount reaches the offer", offer?.wasPrice, 3799);

  // No strike-through block at all: never invent a discount.
  const plain = discounted.replace(/<div class="_preReductionPrice[\s\S]*?<\/div>/, "");
  check("no discount when store shows none", extractNoonProducts(plain)[0]?.wasPrice, undefined);
}

// --- cheapest match, not first match ---------------------------------------
// Stores list every colour and seller as its own row. One noon search for
// "iPhone 16 128GB" returned 3122.85 / 3138.80 / 3206.80 / 3216.50 for the same
// phone; returning the first meant quoting 3216.50 while the shopper could see
// 3122.85 on that very page.
{
  const rows = [
    { name: "iPhone 16 128GB Black", price: 3216.5, externalId: "A" },
    { name: "iPhone 16 128GB Teal", price: 3122.85, externalId: "B" },
    { name: "iPhone 16 128GB White", price: 3138.8, externalId: "C" },
  ];
  const picked = pickFromCandidates(rows, STORE_SCRAPE_CONFIG.noon, "Apple iPhone 16 128GB");
  check("picks the cheapest match", picked?.price, 3122.85);
  check("picks the matching row", picked?.externalId, "B");

  // An unavailable bargain is not a price anyone can pay.
  const withStock = [
    { name: "iPhone 16 128GB Teal", price: 3122.85, externalId: "B", inStock: false },
    { name: "iPhone 16 128GB White", price: 3138.8, externalId: "C", inStock: true },
  ];
  check(
    "in-stock beats cheaper-but-unavailable",
    pickFromCandidates(withStock, STORE_SCRAPE_CONFIG.noon, "Apple iPhone 16 128GB")?.externalId,
    "C",
  );

  // Cheapness never overrides the guards: a case is still not a phone.
  const withCase = [
    { name: "Silicone Case for iPhone 16", price: 49, externalId: "X" },
    { name: "iPhone 16 128GB Black", price: 3216.5, externalId: "A" },
  ];
  check(
    "cheapest still respects the family guard",
    pickFromCandidates(withCase, STORE_SCRAPE_CONFIG.noon, "Apple iPhone 16 128GB")?.externalId,
    "A",
  );
}

// --- model suffixes: 16e is not 16 -----------------------------------------
// Tokenisation splits "16e" into "16" + "e", and single letters are dropped as
// noise, so "Apple iPhone 16e (128 GB)" satisfied every token of "iPhone 16".
// Harmless while the first match won; the moment selection became "cheapest
// match", the 16e — a cheaper phone — started answering iPhone 16 queries at
// SAR 2,109 instead of 3,019.
check(
  "16e rejected for a 16 query",
  isPlausibleMatch("Apple iPhone 16 128GB", "Apple iPhone 16e (128 GB) - Black"),
  false,
);
check(
  "16 still matches a 16 query",
  isPlausibleMatch("Apple iPhone 16 128GB", "Apple iPhone 16 (128 GB) - Black"),
  true,
);
check(
  "16e matches a 16e query",
  isPlausibleMatch("Apple iPhone 16e 128GB", "Apple iPhone 16e (128 GB) - Black"),
  true,
);
// Units must not be mistaken for suffixes, or every capacity would conflict.
check(
  "capacity units are not suffixes",
  isPlausibleMatch("Samsung Galaxy S24 FE 256GB", "Samsung Galaxy S24 FE 256 GB Grey"),
  true,
);

/**
 * A store abbreviating the capacity is not naming a different model.
 *
 * eXtra writes `2T SSD` where the catalogue writes `2TB`. `tb` is a known unit
 * so `2TB` yields no suffix, but a bare `t` is not, so `2t` read as a model
 * designator and the genuine console was rejected — handing the cell to a
 * bundle at 3,399.
 *
 * The pair below is the whole reason this is anchored to the other side rather
 * than fixed by adding `t` to `NUMERIC_UNITS`: `Xiaomi 14T` and `Xiaomi 14` are
 * different phones, and the suffix is the only thing that says so.
 */
check(
  "2T is the same capacity as 2TB",
  isPlausibleMatch(
    "Sony PlayStation 5 Pro 2TB",
    "Sony, PlayStation 5 Pro, Console, with Wireless Controller, 2T SSD",
    true,
    "playstation",
  ),
  true,
);
check(
  "...but 14T is still not 14",
  isPlausibleMatch("Xiaomi 14 Pro 512GB", "Xiaomi 14T Pro 512GB Black"),
  false,
);
check(
  "...and the reverse direction holds too",
  isPlausibleMatch("Xiaomi 14T Pro 512GB", "Xiaomi 14 Pro 512GB Black"),
  false,
);
check(
  "a short unit with no matching capacity resolves nothing",
  isPlausibleMatch("Sony PlayStation 5 Pro 2TB", "Sony PlayStation 5 Pro, Console, 4T SSD"),
  false,
);
// The Arabic half. `modelSuffixes` matches `[a-z]`, so an Arabic title yields
// no suffix at all and the abbreviation cannot arise — «2 تيرا» goes straight
// through `CAPACITY_UNITS`. Pinned so a future short-unit table cannot ship
// Latin-only and be believed green.
check(
  "«2 تيرا» is the same capacity as 2TB",
  isPlausibleMatch("Sony PlayStation 5 Pro 2TB", "سوني بلايستيشن 5 برو كونسول 2 تيرا", true, "playstation"),
  true,
);
check(
  "...and «4 تيرا» still conflicts with a 2TB query",
  isPlausibleMatch("Sony PlayStation 5 Pro 2TB", "سوني بلايستيشن 5 برو كونسول 4 تيرا", true, "playstation"),
  false,
);

// --- wrong-model matches that cheapest-selection exposed --------------------
// All three shipped real, wrong prices before being caught, and none was
// visible while the *first* match won — only when the cheapest one did.
{
  // Jarir writes "Apple iPhone 15, 128 GB, Black, 5G, Apple A16": the chip
  // name donates the "16", so the iPhone 15 answered an iPhone 16 query at
  // SAR 2,799. Model numbers must come from the identity, not a spec list.
  check(
    "chip name cannot donate a model number",
    isPlausibleMatch("Apple iPhone 16 128GB", "Apple iPhone 15, 128 GB, Black, 5G, Apple A16"),
    false,
  );
  check(
    "the real iPhone 16 still matches",
    isPlausibleMatch("Apple iPhone 16 128GB", "Apple iPhone 16, 128 GB, Black, 5G, Apple A18"),
    true,
  );

  /**
   * ...and the `5` of a 5G donates one just as happily.
   *
   * `NOISE_TOKENS` has always listed `5g`, and the entry was unreachable:
   * `tokenizeForMatch` splits the token into `5` + `g`. `model-number` needs
   * only *one* agreeing number, so between two phones that both say 5G the
   * stray `5` agreed and the generations were never compared — `OnePlus 12`
   * took a price from `OnePlus Nord 4`, 1,699 SAR against 3,199, with
   * `oneplus:12` vs `nord:4` giving the slot rule no shared key either.
   */
  check(
    "5G cannot donate a model number",
    isPlausibleMatch("OnePlus 12 5G 256GB", "OnePlus Nord 4 5G 256GB Obsidian Midnight"),
    false,
  );
  check(
    "the real OnePlus 12 still matches",
    isPlausibleMatch("OnePlus 12 5G 256GB", "OnePlus 12 5G 256GB 12GB RAM Silky Black"),
    true,
  );
  // Arabic first, per the vocabulary lesson this file keeps re-learning: the
  // store amazon.sa answers an English URL with an Arabic title.
  check(
    "5G in Arabic cannot donate one either",
    isPlausibleMatch("OnePlus 12 5G 256GB", "جوال ون بلس نورد 4 5G بسعة 256 جيجابايت"),
    false,
  );
  /**
   * ...and writing that Arabic assertion is what exposed the larger bug beside
   * it: OnePlus is «ون بلس», whose second token *is* `plus`, so every Arabic
   * OnePlus listing was rejected as an unrequested Plus variant — including the
   * phone's own. English-only tests could never see it; `OnePlus` is one token.
   */
  check(
    "the brand «ون بلس» is not a Plus qualifier",
    isPlausibleMatch("OnePlus 12 5G 256GB", "جوال ون بلس 12 5G بسعة 256 جيجابايت"),
    true,
  );
  check(
    "...and «بلس» still rejects where it is a real qualifier",
    isPlausibleMatch("Samsung Galaxy S25 256GB", "سامسونج جالكسي اس 25 بلس 256 جيجا"),
    false,
  );
  // Single digits only: a Ryzen 5 5600G keeps its chip, and the `5600` the
  // `g` follows is a component number the component rule owns.
  check(
    "a 5600G chip is not a network generation",
    isPlausibleMatch(
      "ASUS TUF Gaming A15 Ryzen 5 5600G 16GB",
      "ASUS TUF Gaming A15 Laptop, Ryzen 5 5600G, 16GB RAM",
    ),
    true,
  );

  /**
   * A screen size the two sides spell differently — the catalogue's `43"`
   * against a store's `50 Inch`.
   *
   * They produced different slot keys (`hisense:43` vs `inch:50`), so the size
   * was never compared on any of the 85 catalogue products that state one, and
   * noon answered a 43-inch query with 50, 55, 75 and 85-inch televisions.
   */
  check(
    "a 50-inch TV cannot answer a 43-inch query",
    isPlausibleMatch(
      'Hisense 43" 4K A6N',
      "Hisense 50 Inch 4K UHD Smart TV 50E6Q,HDR 60Hz,Game Mode Plus,Voice control,Dolby Vision,DTS",
    ),
    false,
  );
  // The unit is canonicalised through `tokenVariants`, so «بوصة» and `inch`
  // are one slot. Without that the rule would be English-only again.
  check(
    "...and in Arabic, where the unit is «بوصة»",
    isPlausibleMatch('Hisense 43" 4K A6N', "تلفزيون هايسنس 50 بوصة سمارت 4K"),
    false,
  );
  /**
   * The fraction is dropped on purpose. Jarir writes the MacBook as `13.6"`,
   * which tokenises to `13` + `6`; reading the `6` as the size is the trap that
   * emptied four MacBooks, so both sides truncate to whole inches.
   */
  check(
    "13.6-inch still matches a 13-inch query",
    isPlausibleMatch('Apple MacBook Air 13" M3 8GB 256GB', 'Apple MacBook Air 13.6" M3 8GB 256GB Midnight'),
    true,
  );
  check(
    "...spelled as a word, too",
    isPlausibleMatch('Apple MacBook Air 13" M3 8GB 256GB', "Apple MacBook Air 13.6 inch M3 8GB 256GB"),
    true,
  );

  /**
   * `specs.connectivity` past the first comma. Jarir sells the *wired* Cloud III
   * as `… Gaming Headset, Noise Cancelling, Wired, USB-C, …`, so the identity
   * prefix was silent and a 349 SAR wired headset answered a query for the 649
   * wireless one — live in the price cache. Safe to read the whole title
   * because a text claiming both axes states neither.
   */
  check(
    "a wired listing cannot answer a wireless product",
    isPlausibleMatch(
      "HyperX Cloud III Wireless Headset",
      "HyperX Cloud III Gaming Headset, Noise Cancelling, Wired, USB-C, Detachable Microphone, Black/Red",
    ),
    false,
  );
  check(
    "...but a title listing every option states no axis",
    isPlausibleMatch(
      "HyperX Cloud III Wireless Headset",
      "HyperX Cloud III Wireless Gaming Headset, Bluetooth/Wireless (2.4 GHz)/Wired, Black",
    ),
    true,
  );

  /**
   * Panel type and resolution in a *catalogue name* are specs, not identity.
   * `BenQ GW2790 27" IPS 100Hz` scored 0.57 against Jarir's correct
   * `BenQ GW2790 27 Monitor` — the store from which the catalogue took the SKU.
   */
  check(
    "a monitor listing need not repeat the panel type",
    isPlausibleMatch('BenQ GW2790 27" IPS 100Hz', "BenQ GW2790 27 Monitor"),
    true,
  );

  /**
   * A lone letter that is half a brand name, not a model designator.
   *
   * Jarir sells the wheel as `Logitech G Driving Force G29 …`. The query spells
   * the model `G29`, fused, so it has no standalone letter of its own and the
   * listing's `g` read as one the shopper never asked for — a real product at
   * 1,099 SAR with no price. 628 of 657 catalogue names carry no standalone
   * letter, so this fired against every store that prints a lettered sub-brand.
   */
  check(
    "«Logitech G» is a brand, not a model letter",
    isPlausibleMatch(
      "Logitech G29 Driving Force Racing Wheel",
      "Logitech G Driving Force G29 Racing Wheel + Pedals, Wired, for PC/PlayStation 5/PlayStation 4, Black",
    ),
    true,
  );
  // ...and the three shapes where a lone letter really is the model. Widening
  // the exemption past "directly after the brand" breaks all of these.
  check(
    "Xbox Series X still refuses the Series S",
    isPlausibleMatch("Microsoft Xbox Series X 1TB", "Microsoft Xbox Series S 512GB Console White"),
    false,
  );
  check(
    "Cloud III still refuses the Cloud III S",
    isPlausibleMatch(
      "HyperX Cloud III Wireless Headset",
      "HyperX Cloud III S Wireless Gaming Headset, Bluetooth/Wireless, USB",
    ),
    false,
  );

  /**
   * Roman numerals are a generation, and nothing compared them.
   *
   * One live amazon.sa page answered `Sony Alpha a7 IV Body` with four separate
   * `Alpha a7 III` rows: `iii` is an ordinary token, so its absence cost 0.20 of
   * coverage and no rule called it a conflict.
   */
  check(
    "an a7 III cannot answer an a7 IV query",
    isPlausibleMatch("Sony Alpha a7 IV Body", "Alpha a7 III Mirrorless Digital Camera (Body Only)"),
    false,
  );
  check(
    "the real a7 IV still matches",
    isPlausibleMatch(
      "Sony Alpha a7 IV Body",
      "Alpha 7 IV Full-frame Mirrorless Interchangeable Lens Camera Body Only Black",
    ),
    true,
  );
  // Absence is silence: a store spelling the generation as a digit states no
  // numeral, and must not be rejected for it. This is also the reason the rule
  // needs no Arabic vocabulary — a numeral is Latin in every title.
  check(
    "a listing stating no numeral is not rejected for it",
    isPlausibleMatch("Sony Alpha a7 IV Body", "Sony Alpha a7 Camera Body Black"),
    true,
  );
  /**
   * A body-only query is not answered by a kit.
   *
   * Jarir quoted `Canon EOS R6 Mark II Body` at **13,749 SAR** from a listing
   * for the same camera *with a 24-105mm lens* — several thousand riyals of
   * glass, priced as the body. Every other rule agreed, because the two names
   * describe the same camera.
   *
   * The `Interchangeable Lens Camera Body Only` assertion above is the guard
   * that keeps this narrow, and it was already in the file: a listing naming
   * both words is describing a body, not selling a kit.
   */
  check(
    "a lens kit does not answer a body-only query",
    isPlausibleMatch(
      "Canon EOS R6 Mark II Body",
      "Canon EOS R6II Mirrorless Camera, 24.2 MP, with 24 - 105 mm Lens, Wi-Fi/Bluetooth, 4K/60fps",
    ),
    false,
  );
  check(
    "...and it names the rule",
    explainMatch("Canon EOS R6 Mark II Body", "Canon EOS R6II Mirrorless Camera, 24.2 MP, with 24 - 105 mm Lens, Wi-Fi/Bluetooth, 4K/60fps", { baseModel: "eos" }),
    "body-only: listing states a lens, query asked for the body",
  );
  // The Arabic half, written alongside rather than after: the catalogue spells
  // this product «كانون اي او اس ار 6 مارك 2 بودي», and «عدسة» is how every
  // Arabic store writes a lens. An English-only vocabulary has shipped green
  // four times in this project and failed in Arabic every time.
  check(
    "...in Arabic too — «عدسة» against a «بودي» query",
    isPlausibleMatch(
      "كانون اي او اس ار 6 مارك 2 بودي",
      "كاميرا كانون EOS R6 مارك 2 مع عدسة 24-105 ملم",
    ),
    false,
  );
  check(
    "...while an Arabic body-only listing still matches",
    isPlausibleMatch("كانون اي او اس ار 6 مارك 2 بودي", "كاميرا كانون EOS R6 مارك 2 بودي فقط"),
    true,
  );
  // The trigger is the *query* saying body. A kit query names none, so the rule
  // stays silent and the catalogue's four kit products keep reaching their rows.
  check(
    "a kit query still reaches a lens listing",
    isPlausibleMatch(
      "Canon EOS R50 + 18-45mm Kit",
      "Canon EOS R50 Mirrorless Camera with RF-S 18-45mm Lens, Black",
    ),
    true,
  );
  // Single letters stay out: they are designators far more often than numbers.
  check(
    "Series X is not roman ten",
    isPlausibleMatch("Microsoft Xbox Series X 1TB", "Microsoft Xbox Series X 1TB Console Black"),
    true,
  );

  /**
   * The JSON path must run the *same* matcher as the HTML path.
   *
   * `parseSearchJson` accepted `baseModel` and `category` and forwarded
   * neither, so the whole Jarir path — the only JSON store — ran without the
   * required token and without the per-category price floor. Jarir answered
   * `Samsung Odyssey G6 27" QHD 240Hz` with `Samsung LS27DG612SMXU … OLED` at
   * 3,999 against a 1,499 reference: a title naming no Odyssey at all. Every
   * test passed throughout, because they all exercised the HTML path.
   */
  const jarirPayload = {
    response: {
      results: [
        { value: 'Samsung LS27DG612SMXU 27" Gaming Monitor, OLED, QHD, 240 Hz', data: { price: 3999, url: "/x-1.html" } },
      ],
    },
  };
  check(
    "the JSON path applies baseModel",
    parseSearchJson(jarirPayload, STORE_SCRAPE_CONFIG.jarir, 'Samsung Odyssey G6 27" QHD 240Hz', 1499, "odyssey", "monitors") === null,
    true,
  );
  check(
    "...and still matches when the token is there",
    parseSearchJson(
      { response: { results: [{ value: 'Samsung Odyssey G6 27" Gaming Monitor, QHD, 240 Hz', data: { price: 1499, url: "/x-2.html" } }] } },
      STORE_SCRAPE_CONFIG.jarir,
      'Samsung Odyssey G6 27" QHD 240Hz',
      1499,
      "odyssey",
      "monitors",
    ) !== null,
    true,
  );

  /**
   * eXtra's Unbxd rows, verbatim from a live response.
   *
   * Two fields need translating and both fail silently if they are not: every
   * row carries a `wasPrice` **equal to `price`** when nothing is discounted,
   * which would render a fake «خصم 0%», and `available` is the string `"true"`,
   * so a truthiness test marks an out-of-stock row in stock.
   */
  const extraRow = (over: Record<string, unknown> = {}) => ({
    response: {
      products: [
        {
          nameEn: "Apple iPhone 16, 5G, 6.1 inch ,128GB, Black",
          price: 3249,
          wasPrice: 3799,
          productCode: "100373224",
          productUrl:
            "https://www.extra.com/en-sa/mobiles-tablets/mobiles/smartphone/apple-iphone-16-5g-6-1-inch-128gb-black/p/100373224",
          imageUrl: ["https://media.extra.com/s/aurora/100373224_800/Apple-iPhone-16"],
          available: "true",
          ...over,
        },
      ],
    },
  });
  const extraArgs = ["Apple iPhone 16 128GB", 3799, "iphone", "smartphones"] as const;
  const extraOffer = (over?: Record<string, unknown>) =>
    parseSearchJson(extraRow(over), STORE_SCRAPE_CONFIG.extra, ...extraArgs);

  check("extra: the row parses to its price", extraOffer()?.price, 3249);
  check("extra: productCode becomes the externalId", extraOffer()?.externalId, "100373224");
  check("extra: a real discount survives", extraOffer()?.wasPrice, 3799);
  check("extra: wasPrice equal to price is not a discount", extraOffer({ wasPrice: 3249 })?.wasPrice, undefined);
  check("extra: available is a string, not a boolean", extraOffer({ available: "false" })?.inStock, false);
  check(
    "extra: a renewed unit is not this product",
    extraOffer({ nameEn: "Renewed Carbone iPhone 16, 5G, 128 GB, Black", wasPrice: 3499, price: 3499 }),
    null,
  );

  // Suffix conflicts, both directions.
  check(
    "base model rejected for an e query",
    isPlausibleMatch("Apple iPhone 16e 128GB", "iPhone 16 128GB Teal 5G With FaceTime - Middle East Version"),
    false,
  );
  check(
    "e model matches an e query",
    isPlausibleMatch("Apple iPhone 16e 128GB", "Apple iPhone 16e, 128 GB, Black, 5G, Apple A18"),
    true,
  );

  // Comma-separated titles must not lose their real identity.
  check(
    "comma titles still match",
    isPlausibleMatch("Samsung Galaxy S24 Ultra 256GB", "Samsung Galaxy S24 Ultra, 256 GB, 12 GB RAM, Titanium Grey"),
    true,
  );
  check(
    "qualified models still match",
    isPlausibleMatch("Apple iPhone 16 Pro Max 256GB", "Apple iPhone 16 Pro Max, 256 GB, Desert Titanium"),
    true,
  );
}

// --- condition and multi-variant listings ----------------------------------
// Both surfaced only once selection became "cheapest match", and both were
// quoting a real number for something the shopper was not buying.
{
  // Amazon writes "(Renewed)" *after* the delimiter, so an identity-only check
  // missed it and a refurbished unit won the cheapest slot at SAR 2,399 against
  // a genuine 3,799. "Renewed"/"مجدد" never appears innocently, so the whole
  // title is fair game — unlike accessory words.
  check(
    "renewed rejected even after the delimiter",
    isPlausibleMatch("Apple iPhone 16 Plus 128GB", "Apple iPhone 16 Plus (128 GB) - Teal (Renewed)"),
    false,
  );
  check(
    "the same listing without (Renewed) matches",
    isPlausibleMatch("Apple iPhone 16 Plus 128GB", "Apple iPhone 16 Plus (128 GB) - Teal"),
    true,
  );

  // AliExpress sells several capacities under one title, so its price cannot be
  // attributed to any one of them: rejected on the exact pass, accepted on the
  // relaxed pass where the UI labels it as a different configuration.
  const multi = "iPhone 16 Plus 16plus 128GB/256GB/512GB ROM 8GB";
  check("multi-capacity listing is not exact", isPlausibleMatch("Apple iPhone 16 Plus 128GB", multi, true), false);
  check("multi-capacity listing is a labelled fallback", isPlausibleMatch("Apple iPhone 16 Plus 128GB", multi, false), true);
}

// --- model numbers: conflict, not absence ----------------------------------
// An earlier rule required numbers to appear inside the identity prefix. It
// stopped a chip name donating a model number, but it also rejected correct
// products whose titles are comma-heavy — Jarir writes "Apple MacBook Air
// Laptop, Apple Intelligence, 13.6", M4, ...", where the identity stops at the
// first comma and every real detail sits after it.
{
  // The case the strict rule broke.
  check(
    "comma-heavy title still matches",
    isPlausibleMatch('Apple MacBook Air 13" M4 16GB 512GB', 'Apple MacBook Air Laptop, Apple Intelligence, 13.6", M4, 16GB, 512GB SSD'),
    true,
  );
  // The case it was protecting against, still protected.
  check(
    "chip name still cannot donate a model number",
    isPlausibleMatch("Apple iPhone 16 128GB", "Apple iPhone 15, 128 GB, Black, 5G, Apple A16"),
    false,
  );
  // An identity with no numbers of its own must not block a match.
  check(
    "number-free identity does not block",
    isPlausibleMatch("GameSir G7 HE Wired Controller", "GameSir Controller, Wired, G7 HE, Hall Effect"),
    true,
  );
  // ...but a contradicting one still does.
  check(
    "contradicting identity number rejects",
    isPlausibleMatch("GameSir G7 HE Wired Controller", "GameSir T6 One-handed Wireless Controller, Stretch"),
    false,
  );
}

// --- recall: formatting variants must not hide a product -------------------
// Every case here was a real live rejection of a product the store was
// selling. `explainMatch` returning null means the row is usable.
{
  const ipad = 'Apple iPad Pro 13" M4 256GB WiFi';
  check(
    "Wi-Fi hyphenation does not reject",
    explainMatch(ipad, 'Apple iPad Pro 13 M4 Tablet - Wi-Fi 2024, Apple Intelligence, 13", 256 GB, Silver'),
    null,
  );
  check(
    "a chip number is not a model number",
    explainMatch("Apple iPad mini 7 256GB WiFi", "Apple iPad mini (A17 Pro) Tablet - Wi-Fi 2024, 256 GB"),
    null,
  );
  check(
    "Blu-ray Edition is the Disc console",
    explainMatch(
      "Sony PlayStation 5 Slim Disc Edition",
      "Sony PlayStation 5 Slim Console Blu-ray Edition, 1 TB, White",
    ),
    null,
  );

  // ...and the precision guards that pay for that recall.
  check(
    "a plural accessory word still rejects",
    explainMatch("Sony PlayStation 5 Pro 2TB", "Sony Console Covers for PlayStation 5 Pro, Black"),
    "accessory-word: listing says \"covers\"",
  );
  check(
    "Fan Edition does not answer the flagship",
    explainMatch("Samsung Galaxy S25 256GB", "Samsung Galaxy S25 FE 5G, 256 GB, Navy") !== null,
    true,
  );
  check(
    "a missing qualifier rejects",
    explainMatch("Samsung Galaxy Tab S10 Ultra 256GB", "Samsung Galaxy Tab S10+ Tablet - Wi-Fi, 256 GB") !== null,
    true,
  );
  check(
    "the digital console does not answer a disc query",
    explainMatch("Sony PlayStation 5 Slim Disc Edition", "Sony PlayStation 5 Slim (DIG) 825 GB SSD, White") !== null,
    true,
  );

  // --- brand vocabulary --------------------------------------------------
  // `BRAND_TOKENS` knew 41 of the catalogue's 108 brands, and an unknown brand
  // disables the rule in *both* directions. Each pair below was a real
  // acceptance: the first two live on noon and Amazon, the rest from the
  // whole-catalogue cross-brand probe.
  check(
    "a rival accessory brand rejects",
    explainMatch("Apple Silicone Case with MagSafe", "ESR Silicone Case with MagSafe for iPhone 16") !== null,
    true,
  );
  /**
   * The limit of the brand rule, pinned so nobody re-derives it.
   *
   * noon answered this query with `Gear4 Apple iPhone 17 Silicone Magsafe
   * Case` at SAR 21.78. `Gear4` is not a catalogue brand, and — more
   * importantly — the listing *also* says "Apple", because a third-party case
   * has to name the phone it fits. There is no brand contradiction to find.
   * What keeps it off the card is the price-sanity floor: 21.78 / 249 = 0.087,
   * far below 0.25. Brand is not the guard for this shape; price is.
   */
  check(
    "a third-party case naming the host device is NOT a brand conflict",
    explainMatch("Apple Silicone Case with MagSafe", "Gear4 Apple iPhone 17 Silicone Magsafe Case | Clear"),
    null,
  );
  check(
    "...and the price-sanity floor is what rejects it",
    explainPriceSanity(21.78, 249) !== null,
    true,
  );

  // --- model codes past the first comma ----------------------------------
  // `identityPrefix` cut at the comma, so a TV's model code sat outside the
  // identity, no numbers disagreed, and silence was read as assent. Every pair
  // below is a real cached cell that held the wrong price. The two layouts
  // matter: Amazon puts the code in the second field, Jarir in the last.
  check(
    "amazon: a TV model code in the second field still rejects",
    explainMatch("Samsung 55\" OLED 4K S90D", "55 Inch OLED TV, S85F, 4K, Gaming TV, NQ4 AI Gen2 Processor") !== null,
    true,
  );
  check(
    "jarir: a TV model code in the last field still rejects",
    explainMatch("Samsung 55\" OLED 4K S90D", "Samsung 55\" Smart TV, 4K OLED, 120 Hz, Graphite Black, S85F") !== null,
    true,
  );
  check(
    "the same TV still matches itself",
    explainMatch("Samsung 65\" OLED 4K S90D", "Samsung 65\" Smart TV, 4K OLED, 144 Hz, Graphite Black, S90D"),
    null,
  );
    check(
    "8K does not answer 4K",
    explainMatch("Samsung 75\" Neo QLED 8K QN900D", "Samsung 75\" Smart TV, 4K Neo QLED, 100 Hz, Black, QN1EF") !== null,
    true,
  );
    /**
   * The two shapes that must NOT be read as model codes, both found by
   * regression rather than reasoning.
   */
  check(
    "a resolution in the feature list is not a model number",
    explainMatch("Apple MacBook Air 13\" M2 8GB 256GB", "2022 MacBook Air laptop with M2 chip: 13.6-inch Liquid Retina display, 16GB RAM, 256GB SSD storage, 1080p FaceTime HD camera", { requireCapacity: false }),
    null,
  );
  check(
    "a refresh rate does not collide with a resolution slot",
    explainMatch("Samsung 65\" OLED 4K S90D", "Samsung 65\" Smart TV, 4K OLED, 144 Hz, Graphite Black, S90D"),
    null,
  );
  // AR: the same class in Arabic — a model code after an Arabic comma.
  check(
    "AR: a TV model code after an Arabic comma still rejects",
    explainMatch("Samsung 55\" OLED 4K S90D", "شاشة سامسونج 55 بوصة، تلفزيون OLED 4K، أسود، S85F") !== null,
    true,
  );
  check(
    "AR: the matching Arabic model code still accepts",
    explainMatch("Samsung 55\" OLED 4K S90D", "شاشة سامسونج 55 بوصة، تلفزيون OLED 4K، أسود، S90D"),
    null,
  );

  // --- Intel, written without the word "Core" ----------------------------
  // `i5` tokenises to `i` + `5`, so the i3/i5/i7/i9 entries in
  // COMPONENT_MARKERS could never fire and cpuFamily saw nothing.
  check(
    "an Intel listing does not answer a Ryzen query",
    explainMatch(
      "Lenovo IdeaPad Slim 3 Ryzen 5 8GB 512GB",
      "IdeaPad Slim 3 15IAH8 | 15.6\" FHD | i5-12450H | 8GB LPDDR5 | 512GB SSD",
    ) !== null,
    true,
  );
  check(
    "...and the AMD listing still matches",
    explainMatch(
      "Lenovo IdeaPad Slim 3 Ryzen 5 8GB 512GB",
      "Lenovo IdeaPad Slim 3 Laptop, 15.6\", AMD Ryzen 5, 8 GB RAM, 512 GB SSD",
    ),
    null,
  );
  check(
    "AR: an Arabic Intel listing does not answer a Ryzen query",
    explainMatch("Lenovo IdeaPad Slim 3 Ryzen 5 8GB 512GB", "لابتوب لينوفو ايديا باد سليم 3 بمعالج انتل i5") !== null,
    true,
  );
  // Apple silicon and Snapdragon must keep behaving exactly as before —
  // `A17 Pro` in particular, which emptied all 12 iPad mini rows once already.
  check("M-series is still not a CPU family", cpuFamily(tokenizeForMatch("2025 MacBook Air M4 chip")), undefined);
  check("Snapdragon is still not a CPU family", cpuFamily(tokenizeForMatch("Galaxy S24 Snapdragon 8 Gen 3")), undefined);
  check(
    "the iPad mini chip still matches",
    explainMatch("Apple iPad mini 7 256GB WiFi", "Apple iPad mini (A17 Pro) Tablet - Wi-Fi 2024, 256 GB"),
    null,
  );

  // --- product type is a conflict ----------------------------------------
  // A laptop *containing* an RTX 5090 answered a query for the card itself at
  // 17,449 SAR. Every token agreed and the price was 1.52x the reference, so
  // neither coverage nor the sanity floor could see it.
  check(
    "a laptop does not answer a graphics-card query",
    explainMatch(
      "NVIDIA GeForce RTX 5090 32GB Graphics Card",
      "ASUS ROG Strix Scar 18 Laptop With 18 Inch Display 240Hz, Core Ultra 9 275HX/32GB RAM/2TB SSD/24GB Nvidia GeForce RTX 5090 Graphics",
    ) !== null,
    true,
  );
  check(
    "AR: an Arabic laptop does not answer a graphics-card query",
    explainMatch("NVIDIA GeForce RTX 5090 32GB Graphics Card", "لابتوب جيمنج مزود بكرت NVIDIA GeForce RTX 5090") !== null,
    true,
  );
  check(
    "AR: an Arabic graphics card still matches",
    explainMatch("NVIDIA GeForce RTX 5090 32GB Graphics Card", "كرت شاشة NVIDIA GeForce RTX 5090 سعة 32 جيجابايت"),
    null,
  );
  check(
    "an SSD listing still matches an SSD query",
    explainMatch("Samsung 9100 PRO NVMe SSD 2TB", "Samsung 2TB 9100 PRO PCIe 5.0 x4 NVMe M.2 2280 Internal SSD with Heatsink"),
    null,
  );
  check(
    "a MacBook listing that also says Laptop still matches",
    explainMatch("Apple MacBook Air 15\" M4 16GB 256GB", "Apple MacBook Air Laptop, Apple Intelligence, 15.3\", M4, 16 GB RAM, 512 GB SSD", { requireCapacity: false }),
    null,
  );

  // --- spare parts and compatibility -------------------------------------
  check(
    "a parts kit does not answer a vacuum query",
    explainMatch(
      "Dyson V15 Detect Absolute Vacuum",
      "Attachments Kit for Dyson Vacuum GEN5 G5 V15 V11 V10 V8 V7 Absolute Detect Animal Cordless Stick Vacuum Cleaner, Accessories Bundle",
    ) !== null,
    true,
  );
  check(
    "AR: an Arabic parts kit does not answer a vacuum query",
    explainMatch("Dyson V15 Detect Absolute Vacuum", "طقم ملحقات لمكنسة دايسون V15 V11 V10") !== null,
    true,
  );
  check(
    "...and the real vacuum still matches",
    explainMatch("Dyson V15 Detect Absolute Vacuum", "Dyson V15 Detect Absolute Cordless Vacuum Cleaner, Nickel"),
    null,
  );
  check(
    "AR: ...and the Arabic real vacuum still matches",
    explainMatch("Dyson V15 Detect Absolute Vacuum", "مكنسة دايسون V15 ديتكت أبسولوت اللاسلكية"),
    null,
  );
  check(
    "a replacement remote does not answer a streaming-stick query",
    explainMatch(
      "Amazon Fire TV Stick 4K Max",
      "Replacement Voice Remote Control for Fire Smart TV Stick 4K, TV Stick 4K Max, TV Stick (2nd/3rd Gen)",
    ) !== null,
    true,
  );
  /**
   * `compatible with` past the tenth token. The window is the identity prefix
   * now, not a flat 10, which is what this row slipped through.
   */
  check(
    "a USB drive 'compatible with' a tablet is not the tablet",
    explainMatch(
      "Amazon Fire HD 10\" 64GB",
      "64GB Red Dual Drive Type C OTG USB Memory Stick compatible with Amazon Fire HD 10, Amazon Fire",
    ) !== null,
    true,
  );
  /**
   * Bare `for` is a compatibility marker **only in the first three tokens**.
   * Jarir writes genuine products as `…, Wireless, for PlayStation 5`, so a
   * position-free rule would reject real peripherals — verified against all
   * 663 catalogue names (0 flagged) and 131 real store titles (1 flagged, the
   * USB drive above).
   */
  check(
    "a title *leading* with 'for' is an accessory",
    explainMatch("Apple AirPods Pro 2 (USB-C)", "for AirPods Pro 2 Case (USB-C/Lightning), Compatible with Airpods Pro") !== null,
    true,
  );
  check(
    "'for PlayStation 5' mid-title is NOT an accessory marker",
    explainMatch("Sony DualSense Edge Wireless Controller", "Sony DualSense Edge Controller, Wireless, for PlayStation 5, Midnight Black"),
    null,
  );

  // --- the letter that names the model -----------------------------------
  // Single letters were dropped as noise, so these pairs had identical
  // required tokens and both scored 1.00 — cheapest-within-tier then picked
  // the wrong one every time.
  check(
    "Xbox Series S does not answer Series X",
    explainMatch("Microsoft Xbox Series X 1TB", "Microsoft Xbox Series S 1TB") !== null,
    true,
  );
  check(
    "...and the other direction",
    explainMatch("Microsoft Xbox Series S 1TB", "Microsoft Xbox Series X 1TB") !== null,
    true,
  );
  check(
    "an S variant does not answer the base headset",
    explainMatch("HyperX Cloud III Wireless Headset", "Cloud III S – Wireless Gaming Headset for Multi-Platform") !== null,
    true,
  );
  check(
    "an X variant does not answer the base chair",
    explainMatch("Razer Iskur V2 Gaming Chair", "Razer Iskur V2 X Gaming Chair, Black") !== null,
    true,
  );
  check(
    "a generation letter apart rejects (QN900D vs QN900C)",
    explainMatch("Samsung 75\" Neo QLED 8K QN900D", "75 Inch Neo QLED TV, QN900C, 8K, Mini LED, QA75QN900CUXSA") !== null,
    true,
  );
  check(
    "Hisense U8N does not accept E8Q",
    explainMatch("Hisense 65\" ULED U8N 4K", "Hisense 65\" Smart TV, 4K QLED, 144 Hz, Black, E8Q") !== null,
    true,
  );
  check(
    "Attack Shark X85 does not answer K85",
    explainMatch("Attack Shark K85 Wireless Mechanical Keyboard", "ATTACK SHARK X85 Gasket Mechanical Keyboard with Knob") !== null,
    true,
  );
  check(
    "a Logitech M-number is not Apple silicon",
    explainMatch("Logitech M331 Silent Plus Mouse", "B330 Silent Plus Wireless Optical Mouse") !== null,
    true,
  );
  check("...and M4 is still read as a chip", extractComponents(tokenizeForMatch("MacBook Air M4")).has("applem4"), true);
  /**
   * Three shapes that look like a standalone letter and are not. Each rejected
   * a product against its own listing before it was excluded.
   */
  check(
    "a dimension separator is not a model letter",
    explainMatch("Intel Arc B580 12GB Graphics Card", "Intel ARC B580 Challenger 12GB OC GDDR6 7680 x 4320 Dual Fan Graphics Card"),
    null,
  );
  check(
    "an M.2 form factor is not a model letter",
    explainMatch("Samsung 9100 PRO NVMe SSD 2TB", "Samsung 2TB 9100 PRO PCIe 5.0 x4 NVMe M.2 2280 Internal SSD with Heatsink"),
    null,
  );
  check(
    "AR: 'USB C' is a connector, not a model letter",
    explainMatch("Anker 140W USB-C Charger", "شاحن لابتوب أنكر USB C بقوة 140 واط"),
    null,
  );
  check(
    "AR: an Arabic S-variant still rejects",
    explainMatch("HyperX Cloud III Wireless Headset", "سماعة هايبر اكس كلاود III S لاسلكية") !== null,
    true,
  );
  /**
   * A truncated regional code is the same product. Amazon lists the
   * catalogue's `CU8000` as `U8000H`, so one prefix being the tail of the
   * other, or a suffix present on only one side, must stay silent.
   */
  check(
    "a truncated regional code still matches",
    explainMatch("Samsung 50\" Crystal UHD CU8000", "50 Inch Crystal UHD TV, U8000H, 4K, Crystal Processor"),
    null,
  );

  /**
   * A screen size fused to the front of the code.
   *
   * Televisions are titled `55E7Q`, `65U8N`, `43A61N`, and requiring the code
   * to start with a letter skipped the whole token — so `modelCodes` was
   * structurally dead on the one category that states a model code most
   * consistently. The leading size is stripped now.
   */
  check("a size-fused code yields its code", JSON.stringify(modelCodes("55E7Q")), '[{"prefix":"e","digits":"7","suffix":"q"}]');
  check("...and so does 65U8N", JSON.stringify(modelCodes("65U8N")), '[{"prefix":"u","digits":"8","suffix":"n"}]');
  /**
   * The other half, and the reason the strip is two-or-three digits followed
   * by letters *and then digits again*: a measurement must never become a
   * model code. Each of these is a real token from a captured TV title.
   */
  for (const measurement of ["144Hz", "50Hz", "128GB", "1080p", "2160p", "4K", "10bit"]) {
    check(`${measurement} is a measurement, not a model code`, modelCodes(measurement).length, 0);
  }
  /**
   * What the strip does **not** do, pinned so it is not mistaken for a fix it
   * never was. The rule compares only codes sharing the same digits, so
   * amazon's Hisense `55E7Q` (`e:7:q`) still says nothing against a `Q60D`
   * query (`q:60:d`) — they are different codes, not contradicting ones.
   * Rejecting that row needs code-shape-as-brand-evidence, which is a
   * different mechanism and is not this.
   */
  check(
    "a size-fused code does NOT reject an unrelated code (still accepted)",
    explainMatch('Samsung 55" QLED 4K Q60D', "55 inch QLED 4K Smart TV 55E7Q,HSR 120Hz Quantum Dot Colour"),
    null,
  );
  /**
   * And `43A61N` is rejected by `numberSlots`, not by this set — the strip
   * changes nothing about it. Recorded because CLAUDE.md files it under
   * "Knowingly unfixed" as a model-code case, and it is not one.
   */
  check(
    "43A61N still rejects on generation, not model-code",
    (explainMatch('Hisense 43" 4K A6N', "Hisense 43 Inch 43A61N 4K Smart TV") ?? "").startsWith("generation:"),
    true,
  );

  // --- an unrequested variant word ---------------------------------------
  // The query's tokens were a subset of the listing's, so coverage was 1.00
  // and the extra word — the one naming a different, dearer SKU — cost
  // nothing.
  check(
    "SUPER does not answer a plain 4070",
    explainMatch("NVIDIA GeForce RTX 4070 12GB Graphics Card", "NVIDIA GeForce RTX 4070 SUPER 12GB Graphics Card") !== null,
    true,
  );
  check(
    "Ti does not answer a plain 4060",
    explainMatch("NVIDIA GeForce RTX 4060 8GB Graphics Card", "NVIDIA GeForce RTX 4060 Ti 8GB Graphics Card") !== null,
    true,
  );
  check(
    "DualSense Edge does not answer a plain DualSense",
    explainMatch("Sony DualSense Wireless Controller", "Sony DualSense Edge Wireless Controller") !== null,
    true,
  );
  check(
    "a Core variant does not answer the full model",
    explainMatch("HyperX Pulsefire Haste 2 Wireless", "HyperX Pulsefire Haste 2 Core Gaming Mouse, Wireless (2.4 GHz RF)") !== null,
    true,
  );
  /**
   * ...but Intel's `Core` is a chip name, not a variant. Distinguished by the
   * word that follows it; without that these three reject against their own
   * listings.
   */
  check(
    "Intel's Core is not an unrequested variant",
    explainMatch("HP 250 G10 i3-1315U 8GB 256GB", "HP 250 G10 Core i3-1315U Laptop 8GB 256GB SSD"),
    null,
  );
  check(
    "Core Ultra is not an unrequested Ultra",
    explainMatch("ASUS ROG Strix Scar 18 Ultra 9 RTX 5090 32GB", "ASUS ROG Strix Scar 18 Core Ultra 9 275HX 32GB RTX 5090"),
    null,
  );
  check(
    "AR: an Arabic SUPER variant still rejects",
    explainMatch("NVIDIA GeForce RTX 4070 12GB Graphics Card", "كرت شاشة NVIDIA GeForce RTX 4070 سوبر 12 جيجابايت") !== null,
    true,
  );

  // A device names its own silicon — that is not a rival brand.
  check(
    "an Intel CPU inside a Lenovo laptop is not a brand conflict",
    explainMatch("Lenovo IdeaPad 1 Celeron 8GB 256GB", "Lenovo Ideapad 1 Intel Core Celeron N4500 Laptop, 8 GB RAM, 256 GB SSD"),
    null,
  );
  check(
    "an AMD CPU inside an Acer laptop is not a brand conflict",
    explainMatch("Acer Aspire 3 Ryzen 5 8GB 512GB", "Acer Aspire 3 AMD Ryzen 5 7520U Laptop 8GB 512GB"),
    null,
  );
  check(
    "...but AMD still conflicts with an NVIDIA query",
    explainMatch("NVIDIA GeForce RTX 5080 16GB Graphics Card", "AMD Radeon RX 9070 XT 16GB Graphics Card") !== null,
    true,
  );

  // --- one maker's sub-lines are alternatives ----------------------------
  // Only the *contradiction* subset ships: both sides must name a line. A
  // listing that names none still says nothing, which is what keeps
  // `Apex Pro TKL Gen 3 Keyboard` <- `Apex Pro TKL Gen 3` matching.
  check(
    "Pura does not answer Mate",
    explainMatch("HUAWEI Mate 70 Pro 512GB", "HUAWEI Pura 70 Pro 512GB") !== null,
    true,
  );
  check(
    "Inspiron does not answer Vostro",
    explainMatch("Dell Vostro 3520 i5 8GB 512GB", "Dell Inspiron 15 3520 i5 8GB 512GB") !== null,
    true,
  );
  check(
    "Basilisk does not answer DeathAdder",
    explainMatch("Razer DeathAdder V3 Pro Wireless Mouse", "Razer Basilisk V3 Pro 35K Wireless Mouse") !== null,
    true,
  );
  check(
    "a Magic Keyboard does not answer an Apple Pencil",
    explainMatch("Apple Pencil Pro", "Apple Magic Keyboard for iPad Pro") !== null,
    true,
  );
  check(
    "AR: an Arabic rival line still rejects",
    explainMatch("Marshall Emberton III Speaker", "مكبر صوت مارشال Stanmore III") !== null,
    true,
  );
  /**
   * The property that makes the group safe to extend: a listing naming **no**
   * line is silent. Both of these differ only by a word a store may drop, and
   * both must keep matching.
   */
  check(
    "a listing that names no line still matches",
    explainMatch("SteelSeries Apex Pro TKL Gen 3 Keyboard", "SteelSeries Apex Pro TKL Gen 3"),
    null,
  );
  check(
    "AR: an Arabic smartwatch listing is not a rival line",
    explainMatch("Garmin Venu 3", "ساعة جارمن Venu 3 الذكية"),
    null,
  );

  // --- the PS5 Pro sweep --------------------------------------------------
  // Amazon answered `Sony PlayStation 5 Pro 2TB` with a portable SSD at 827.99
  // SAR. Every guard ran and none fired: capacity agreed (both 2TB), `Pro`
  // came from "Macbook/Pro/Air", the brand was free, and the sanity floor lost
  // by 0.00098. Four separate rules had to change.
  const ps5SsdRow =
    "2TB Portable External NVME SSD,up to 1050MB/s Extreme Transmission Speed USBC 3.2 Gen2 " +
    "Solid State Drive for Type-c Smartphone,PS5,xBOX, Laptop,Macbook/Pro/Air and more";
  check(
    "the 827.99 SSD does not answer a PS5 Pro query",
    explainMatch("Sony PlayStation 5 Pro 2TB", ps5SsdRow, { requireCapacity: false, baseModel: "playstation" }),
    'base-model: listing does not name "playstation"',
  );
  check(
    "...and the category floor catches it independently",
    explainPriceSanity(827.99, 3299, "gaming") !== null,
    true,
  );
  check(
    "...while the global floor does not — 0.25098 clears 0.25",
    explainPriceSanity(827.99, 3299),
    null,
  );

  /**
   * The floor is judged against the store's own pre-discount price.
   *
   * eXtra's genuine `HYPERX Cloud III Wireless Gaming Headset` sells at 174
   * against a 649 reference — 0.268x, under the 0.46 gaming floor — and the
   * rejection did not merely empty the cell: a **bundle** at 399 won it
   * instead. The store's own 579 says this is a 579-class item on clearance.
   *
   * The three rows below are the whole argument for judging the was-price
   * rather than capping the discount. A cap cannot separate them: measured
   * across 205 discounted rows in `tmp/captures/`, genuine listings reach 70%
   * off and junk listings reach 77%, interleaving from 62% upward. What does
   * separate them is that **an accessory's was-price is an accessory-class
   * price** — neither junk row's was-price comes near the device floor.
   */
  check(
    "a store's was-price rescues its own clearance: 579/649 clears the gaming floor",
    explainPriceSanity(174, 649, "gaming", 579),
    null,
  );
  check(
    "...but Cloud Jet's 193.21 was-price does not — 0.21x is still an accessory",
    explainPriceSanity(170, 649, "gaming", 193.21) !== null,
    true,
  );
  check(
    "...nor does a 77%-off mic replacement, the deepest discount in the captures",
    explainPriceSanity(29.99, 649, "gaming", 129) !== null,
    true,
  );
  check(
    "a was-price below the sale price is ignored, not read as a rescue",
    explainPriceSanity(8.58, 3999, undefined, 5) !== null,
    true,
  );
  /**
   * The genuine console, which three separate changes had to stop rejecting:
   * `(DIG)` as an unrequested edition, `8-core` as an unrequested variant, and
   * the required token it does satisfy.
   */
  check(
    "the real PS5 Pro on Jarir is accepted",
    explainMatch("Sony PlayStation 5 Pro 2TB", "Sony PlayStation 5 Pro (DIG) 8-core Zen 2, 2 TB, 16 GB GDDR6, White", { requireCapacity: false, baseModel: "playstation" }),
    null,
  );
  check(
    "AR: the Arabic PS5 Pro is accepted",
    explainMatch("Sony PlayStation 5 Pro 2TB", "جهاز بلايستيشن 5 برو 2 تيرابايت من سوني", { requireCapacity: false, baseModel: "playstation" }),
    null,
  );
  check(
    "an 8-core count is not HyperX's Core variant",
    explainMatch("Sony PlayStation 5 Pro 2TB", "Sony PlayStation 5 Pro 8-core Zen 2, 2 TB", { requireCapacity: false }),
    null,
  );
  check(
    "...but the Core variant still rejects",
    explainMatch("HyperX Pulsefire Haste 2 Wireless", "HyperX Pulsefire Haste 2 Core Gaming Mouse, Wireless") !== null,
    true,
  );
  // Edition words reject only in the absent direction now.
  check(
    "an edition word the query never asked for is not a conflict",
    explainMatch("Sony PlayStation 5 Pro 2TB", "Sony PlayStation 5 Pro (DIG) 2 TB", { requireCapacity: false }),
    null,
  );
  check(
    "...but a query naming an edition still requires it",
    explainMatch("Sony PlayStation 5 Slim Disc Edition", "Sony PlayStation 5 Slim (DIG) 825 GB SSD, White") !== null,
    true,
  );
  /**
   * The add-on drive that the edition rule used to catch by accident. It is an
   * accessory, and that is what now catches it: which side of `for` the
   * queried product falls on.
   */
  check(
    "a disc drive *for* a console is not the console",
    explainMatch("Sony PlayStation 5 Slim Disc Edition", "Sony Disc Drive for PlayStation 5 Digital Edition Slim, White") !== null,
    true,
  );
  check(
    "...while a controller *for* a console still matches",
    explainMatch("Sony DualSense Wireless Controller", "Sony DualSense Wireless Controller For PlayStation 5 - White"),
    null,
  );
  // A sub-brand names the product, so it must never ride the brand free pass.
  check(
    "playstation is not auto-satisfied as a brand",
    scoreMatch("Sony PlayStation 5 Pro 2TB", ps5SsdRow, { requireCapacity: false }).missing.includes("playstation"),
    true,
  );
  // Group F: a Latin term goes out verbatim, `+` and all.
  check("outbound keeps a model-naming +", toLatinQuery("Samsung Galaxy S25+ 256GB"), "Samsung Galaxy S25+ 256GB");
  check("outbound keeps a hyphenated model", toLatinQuery("Sony WF-1000XM5 Earbuds"), "Sony WF-1000XM5 Earbuds");
  check("AR: outbound still transliterates", toLatinQuery("ايفون 16 برو"), "iphone 16 pro");
  check("AR: an unknown Arabic token passes through verbatim", toLatinQuery("ايفون زخرفة"), "iphone زخرفة");

  // --- controls: these four must reject, whatever else changes ------------
  check("control: SE 2 does not answer Series 10", explainMatch("Apple Watch Series 10 46mm GPS", "Apple Watch SE 2 46mm GPS") !== null, true);
  check("control: Watch FE does not answer Watch7", explainMatch("Samsung Galaxy Watch7 44mm", "Samsung Galaxy Watch FE 44mm") !== null, true);
  check("control: Switch Lite does not answer Switch OLED", explainMatch("Nintendo Switch OLED Model", "Nintendo Switch Lite") !== null, true);
  check("control: iPhone 15 does not answer iPhone 16", explainMatch("Apple iPhone 16 128GB", "Apple iPhone 15 128GB") !== null, true);
  check(
    "Attack Shark does not answer Corsair",
    explainMatch("Corsair M75 Wireless Gaming Mouse", "Attack Shark X3 Wireless Gaming Mouse") !== null,
    true,
  );
  check(
    "AMD does not answer an NVIDIA query",
    explainMatch("NVIDIA GeForce RTX 5080 16GB Graphics Card", "AMD Radeon RX 9070 XT 16GB Graphics Card") !== null,
    true,
  );
  check(
    "vivo does not answer Honor",
    explainMatch("Honor 200 Pro 512GB", "vivo X200 Pro 512GB") !== null,
    true,
  );
  // ...and the same rule in Arabic, which is the language amazon.sa serves.
  // An English-only brand list has shipped green twice already.
  check(
    "AR: a rival brand rejects in Arabic",
    explainMatch("Dyson V15 Detect Absolute Vacuum", "مكنسة روبوروك كهربائية V15 لاسلكية") !== null,
    true,
  );
  check(
    "AR: the same brand in Arabic still matches",
    explainMatch("Garmin Venu 3", "ساعة جارمن Venu 3 الذكية"),
    null,
  );
  check(
    "AR: an Arabic Belkin listing does not answer an Anker query",
    explainMatch("Anker 20W USB-C Power Adapter", "بيلكن شاحن 20W USB-C") !== null,
    true,
  );

  /**
   * The TV brands, from live rows that reached the UI with a wrong price.
   *
   * Both halves of each pair matter. The rejection is the fix; the Arabic is
   * the half that has shipped green twice while failing on the store amazon.sa
   * actually serves, and the acceptance is the guard against the fix becoming
   * an empty cell.
   */
  check(
    "Skyworth does not answer Samsung (live, eXtra, 1899 SAR)",
    explainMatch('Samsung 55" QLED 4K Q60D', "Skyworth, 55 inch, QLED 4K Google TV, 120Hz, Black") !== null,
    true,
  );
  check(
    "Haier does not answer Samsung (live, Jarir, 2999 SAR)",
    explainMatch('Samsung 55" QLED 4K Q60D', 'Haier 55" Smart TV, 4K QLED, 60 Hz, Black, H6F') !== null,
    true,
  );
  check(
    "AR: Skyworth does not answer Samsung in Arabic",
    explainMatch('Samsung 55" QLED 4K Q60D', "سكايورث تلفزيون 55 بوصة كيوليد 4K") !== null,
    true,
  );
  check(
    "AR: Haier does not answer Samsung in Arabic",
    explainMatch('Samsung 55" QLED 4K Q60D', "هاير تلفزيون 55 بوصة كيوليد ذكي") !== null,
    true,
  );
  check(
    "AR: Toshiba does not answer an LG query in Arabic",
    explainMatch('LG 55" OLED evo C4 4K', "توشيبا تلفزيون 55 بوصة اوليد") !== null,
    true,
  );
  /**
   * `sharp` was proposed for the brand list alongside these and measured out.
   * It occurs in Huawei's own title as an adjective, and this is the *correct*
   * cell it would have emptied — the Cooler Master shape, pinned so the
   * omission is not read as an oversight and quietly "fixed".
   */
  check(
    "a Sharp-Edged Huawei watch is not a Sharp television",
    explainMatch(
      "Huawei Watch GT 5 Pro 46mm",
      "WATCH GT 5 Pro 46 mm Smartwatch, Sharp-Edged Design, Pro-level Sports Watch",
    ),
    null,
  );

  // Sub-brands canonicalise to their parent, so the *correct* PlayStation
  // match survives while the Xbox one still rejects. A standalone
  // `playstation` brand token would have rejected both.
  check(
    "an Xbox controller does not answer a Sony query",
    explainMatch("Sony DualSense Wireless Controller", "Xbox Elite Wireless Controller Series 2") !== null,
    true,
  );
  check(
    "a PlayStation-branded listing still answers a Sony query",
    explainMatch("Sony DualSense Wireless Controller", "Playstation 5 Dualsense Wireless Controller"),
    null,
  );
  check(
    "M3 does not answer M4",
    explainMatch('Apple MacBook Air 13" M4 16GB 256GB', "Apple MacBook Air Laptop, 13.6\", M3, 16 GB RAM, 256 GB SSD") !== null,
    true,
  );
}

// --- the trailing-digit generation gap -------------------------------------
/**
 * Two adjacent generations that differ by one trailing digit and agree on
 * everything else.
 *
 * The model-number rule passes on *any* number both sides state, and a product
 * name almost always states more than one. `Apple Watch Series 11 46mm` and
 * `Apple Watch Series 10 46mm` agree on the case size — identical across every
 * generation ever made — so the 11-vs-10 contradiction never got a vote and the
 * older, cheaper watch answered a query for the newer one. The iPhone pair was
 * caught only by luck: there the generation was the query's *only* number,
 * which made a loose test look like a strict one.
 *
 * `numberSlots` keys each number by the word it qualifies, so `series` and `mm`
 * are separate slots and agreement in one cannot excuse a conflict in the
 * other. The pairs below all shipped in the catalogue accepting each other.
 */
{
  const collides = (query: string, listing: string) => explainMatch(query, listing) === null;

  for (const [query, listing] of [
    ["Apple Watch Series 11 46mm GPS", "Apple Watch Series 10 46mm GPS"],
    ["Apple Watch Ultra 3 49mm Titanium", "Apple Watch Ultra 2 49mm Titanium"],
    ["Samsung Galaxy Watch8 44mm", "Samsung Galaxy Watch7 44mm"],
    ["Google Pixel Watch 4 45mm", "Google Pixel Watch 3 45mm"],
    ["HUAWEI Watch GT 6 Pro 46mm", "HUAWEI Watch GT 5 Pro 46mm"],
    // Not a watch, same shape: the 1000 agrees and the generation is the XM.
    ["Sony WH-1000XM5 Wireless", "Sony WH-1000XM4 Wireless"],
  ] as const) {
    check(`"${listing}" does not answer "${query}"`, collides(query, listing), false);
    // Both directions: the newer row must not answer an older query either.
    check(`...and not the reverse`, collides(listing, query), false);
  }

  check(
    "the same generation still matches, case size and all",
    explainMatch("Apple Watch Series 10 46mm GPS", "Apple Watch Series 10 46mm GPS Jet Black Aluminium"),
    null,
  );

  /**
   * A watch names its own chassis, and the word for it is an accessory word.
   *
   * `Apple Watch Series 10 46mm Jet Black **Aluminium Case** with Sport Band`
   * is the watch. Every one of the 36 catalogue wearables was rejected against
   * that shape by `accessory-word` — a whole category with no price wherever
   * the store does not put a comma before the material, which is amazon and
   * noon. The material one position before the accessory word is the signal.
   *
   * The two halves are one commit on purpose: admitting these listings is what
   * puts the case size back in play, and the size slot below is what stops a
   * 42 answering a 46 once they are in.
   */
  const wearables = PRODUCTS.filter((p) => p.category === "wearables");
  check("the catalogue still has the wearables this was measured on", wearables.length, 36);
  const bodies = [
    // Phrasings taken verbatim from real Jarir cells, minus the comma amazon
    // and noon do not write.
    "Jet Black Aluminum Case Black Sport Band",
    "Natural Titanium Case Anchor Blue Ocean Band",
    "Black Aluminum Alloy Case Black Silicon Strap",
    "Stainless Steel Case Milanese Loop",
  ];
  const bodyRejects = wearables.filter((product) =>
    bodies.some((body) =>
      explainMatch(product.name, `${product.name} Smartwatch ${body}`, { baseModel: product.baseModel })?.startsWith(
        "accessory-word",
      ),
    ),
  );
  check("no wearable is rejected as an accessory for naming its own body", bodyRejects.length, 0);

  /**
   * ...and the genuine accessory rows still reject, against every one of them.
   * None carries a body material: a case names its own construction (`armor`,
   * `rugged`, `silicone`), never what the watch is milled from.
   */
  const accessoryRows = [
    "Spigen Rugged Armor Pro 2 Case for Apple Watch 46mm Black",
    "Case with Screen Protector for Apple Watch Series 10 46mm",
    "Screen Protector for Samsung Galaxy Watch8 40mm 2 Pack",
    "Charger Cable for Apple Watch Series 11 46mm Magnetic",
    "Protective Cover Case for Garmin Fenix 8 47mm Clear TPU",
  ];
  const accessoryLeaks = wearables.flatMap((product) =>
    accessoryRows
      .filter((row) => explainMatch(product.name, row, { baseModel: product.baseModel }) === null)
      .map((row) => `${product.id}: ${row}`),
  );
  check(
    `accessory rows still reject on all ${wearables.length} wearables${accessoryLeaks.length ? ` — ${accessoryLeaks[0]}` : ""}`,
    accessoryLeaks.length,
    0,
  );

  /**
   * The unit the store dropped and the noun it left standing there.
   *
   * Jarir writes `Apple Watch Series 11 **46 Smartwatch**, GPS, …`, so the size
   * keyed `smartwatch:46` while the catalogue's `46mm` keyed `mm:46` — two
   * slots that never meet, and absence is silence, so nothing compared the case
   * sizes at all. Both directions, because a slot rule that fires one way only
   * trades a wrong price for an empty cell.
   */
  for (const [query, listing, expected] of [
    ["Apple Watch Series 11 46mm GPS", "Apple Watch Series 11 46 Smartwatch GPS Jet Black Aluminum Case", true],
    ["Apple Watch Series 11 42mm GPS", "Apple Watch Series 11 46 Smartwatch GPS Jet Black Aluminum Case", false],
    ["Apple Watch Series 11 46mm GPS", "Apple Watch Series 11 42 Smartwatch GPS Rose Gold Aluminum Case", false],
    ["Samsung Galaxy Watch8 40mm", "Samsung Galaxy Watch8 40 Smartwatch GPS Graphite Aluminum Case", true],
    ["Samsung Galaxy Watch8 44mm", "Samsung Galaxy Watch8 40 Smartwatch GPS Graphite Aluminum Case", false],
  ] as const) {
    check(`"${listing}" ${expected ? "answers" : "does not answer"} "${query}"`, explainMatch(query, listing) === null, expected);
  }

  /**
   * And the noun that must **not** map to a unit. `Galaxy Watch 8` puts a
   * generation exactly where `46 Smartwatch` puts a size, so mapping bare
   * `watch` would compare an 8 against a 44 and empty the category from the
   * other side.
   */
  /**
   * An ordinal is a generation, and a spaced unit is not a designator.
   *
   * Both were rejecting a product against its own live listing: amazon's
   * `(7th generation)` read as a model suffix the query never asked for, and
   * noon's `660 W` read as a standalone model letter. Both are pinned with the
   * exact store text, and both keep the case that made the rule exist.
   */
  check(
    "an ordinal generation is not a model suffix",
    explainMatch("Apple iPad mini 7 256GB WiFi", "2024 iPad mini (Wi-Fi, 256GB) - Blue (7th generation)"),
    null,
  );
  check(
    "...but the generation itself still conflicts",
    explainMatch("Apple iPad mini 7 256GB WiFi", "2021 iPad mini (8.3-inch, Wi-Fi, 256GB) - Pink (6th Generation)") !== null,
    true,
  );
  check(
    "...and a real model suffix still rejects",
    explainMatch("Apple iPhone 16 128GB", "Apple iPhone 16e 128GB Black") !== null,
    true,
  );
  check(
    "watts spaced off a number is a unit, not a model letter",
    explainMatch("Dyson V15 Detect Absolute Vacuum", "dyson V15 Detect Absolute Cordless Vacuum 0.77 L 660 W V15 Yellow/Iron/Nickel", { baseModel: "detect" }),
    null,
  );
  check(
    "...and `v` is deliberately not exempt, because Sony writes a generation with it",
    explainMatch("Sony Alpha a7 IV Body", "Alpha 7 V (A7 V) Mirrorless Camera Body Only 33MP Full-Frame") !== null,
    true,
  );
  check(
    "...and a letter that is not a unit keeps its meaning",
    explainMatch("Razer Iskur V2 X Gaming Chair", "Razer Iskur V2 Gaming Chair Black") !== null,
    true,
  );

  check(
    "a generation after bare `watch` is still a generation",
    explainMatch("Samsung Galaxy Watch8 44mm", "Samsung Galaxy Watch 8 44mm Smartwatch Graphite") === null,
    true,
  );
  /**
   * The rule must not fire on a slot the listing leaves out. Jarir's iPad mini
   * title states only the chip and the year, and requiring the generation there
   * rejected all 12 real rows.
   */
  check(
    "a listing that states no generation is still silence",
    explainMatch("Apple iPad mini 7 256GB WiFi", "Apple iPad mini (A17 Pro) Tablet - Wi-Fi 2024, 256 GB"),
    null,
  );

  /**
   * ...and in Arabic, which is the case that actually reaches a store.
   *
   * A slot is keyed by the word the number qualifies, so the two languages only
   * meet if that word is in the transliteration table. `سيريز` was not, and the
   * first cut of this rule passed every English test while «واتش سيريز 10» went
   * on answering a Series 11 query — the exact defect, in the one language
   * amazon.sa serves.
   */
  check(
    "an Arabic Series 10 does not answer a Series 11 query",
    explainMatch("Apple Watch Series 11 46mm GPS", "ساعة ابل واتش سيريز 10 مقاس 46 ملم") !== null,
    true,
  );
  check(
    "...and an Arabic Series 10 still answers its own",
    explainMatch("Apple Watch Series 10 46mm GPS", "ساعة ابل واتش سيريز 10 مقاس 46 ملم"),
    null,
  );
  check(
    "an Arabic Watch7 does not answer a Watch8 query",
    explainMatch("Samsung Galaxy Watch8 44mm", "ساعة سامسونج جالكسي واتش 7 مقاس 44") !== null,
    true,
  );
}

// --- a model name that looks like Apple silicon ----------------------------
/**
 * `Samsung Galaxy A16 128GB` could not match **itself**.
 *
 * `model-number` compared two differently-filtered sets. The query side dropped
 * capacities and kept chip-shaped numbers; the listing side dropped chip-shaped
 * numbers and kept capacities. Feed one string to both and they disagree by
 * construction — `[16]` against `[128]` — so seven catalogue entries returned no
 * price at all: `Galaxy A16`, `Galaxy A06`, `OPPO A60`, `TUF Gaming A15` and the
 * three `Tab A9`s. Nothing brand-specific about it; the asymmetry only cancels
 * out where the generation is not chip-shaped, which is every product the rule
 * was written for.
 *
 * The listing side now excludes capacities too, and `numberSlots` gives a
 * chip-shaped number a **slot** (`a:16`) rather than an exemption — which is
 * what keeps `A16` distinguishable from `A06` now that `model-number` is silent
 * on both.
 */
{
  const suffix = (name: string) => `${name} Midnight Black`;

  for (const name of [
    "Samsung Galaxy A16 128GB",
    "Samsung Galaxy A06 64GB",
    "OPPO A60 128GB",
    "Samsung Galaxy Tab A9 64GB",
    "Samsung Galaxy Tab A9+ 128GB",
    "ASUS TUF Gaming A15 Ryzen 7 RTX 4060 16GB",
  ] as const) {
    check(`"${name}" matches itself`, explainMatch(name, suffix(name)), null);
  }

  // ...and the neighbouring model still rejects, at identical capacity, so the
  // fix above did not buy the price back by giving up the distinction.
  for (const [query, listing] of [
    ["Samsung Galaxy A16 128GB", "Samsung Galaxy A06 128GB"],
    ["Samsung Galaxy A06 64GB", "Samsung Galaxy A16 64GB"],
    ["Samsung Galaxy A16 128GB", "Samsung Galaxy A26 128GB"],
    ["Samsung Galaxy Tab A9 64GB", "Samsung Galaxy Tab A8 64GB"],
    ["OPPO A60 128GB", "OPPO A80 128GB"],
    ["ASUS TUF Gaming A15 Ryzen 7 RTX 4060 16GB", "ASUS TUF Gaming A16 Ryzen 7 RTX 4060 16GB"],
  ] as const) {
    check(`"${listing}" does not answer "${query}"`, explainMatch(query, listing) !== null, true);
  }

  // Genuine Apple silicon is untouched: an Apple query carries no `a` slot,
  // because the catalogue keeps the chip in `specs.cpu` and never in `name`.
  check(
    "the iPad mini's A17 Pro still finds nothing to contradict",
    explainMatch("Apple iPad mini 7 256GB WiFi", "Apple iPad mini (A17 Pro) Tablet - Wi-Fi 2024, 256 GB"),
    null,
  );
  check(
    "an A18 listing still answers the iPhone 16",
    explainMatch("Apple iPhone 16 128GB", "Apple iPhone 16, 128 GB, Black, 5G, Apple A18"),
    null,
  );
  check(
    "...and the A16 chip still cannot make an iPhone 15 into a 16",
    explainMatch("Apple iPhone 16 128GB", "Apple iPhone 15, 128 GB, Black, 5G, Apple A16") !== null,
    true,
  );
  check(
    "M4 still answers M4",
    explainMatch('Apple MacBook Air 13" M4 16GB 512GB', 'Apple MacBook Air Laptop, Apple Intelligence, 13.6", M4, 16GB, 512GB SSD'),
    null,
  );
  check(
    "...and M3 still does not",
    explainMatch('Apple MacBook Air 13" M4 16GB 256GB', 'Apple MacBook Air Laptop, 13.6", M3, 16 GB RAM, 256 GB SSD') !== null,
    true,
  );

  /**
   * Arabic, because the English tests passed the whole time this was broken.
   *
   * Two separate holes lived here. The model number itself stays Latin in an
   * Arabic title (`جالكسي A16`), so the slot keys line up without a
   * transliteration — but the **chip suffix** does not: amazon.sa writes the
   * chip as `A17 برو`, and `isChipSuffix` only knew the English `pro`, so `برو`
   * was read as an unrequested Pro qualifier and rejected all 12 iPad mini rows
   * again, in Arabic only.
   */
  check(
    "an Arabic A16 listing answers an A16 query",
    explainMatch("Samsung Galaxy A16 128GB", "جوال سامسونج جالكسي A16 سعة 128 جيجابايت"),
    null,
  );
  check(
    "...and an Arabic A06 listing does not",
    explainMatch("Samsung Galaxy A16 128GB", "جوال سامسونج جالكسي A06 سعة 128 جيجابايت") !== null,
    true,
  );
  check(
    "an Arabic Tab A9 answers its own query",
    explainMatch("Samsung Galaxy Tab A9 64GB", "تابلت سامسونج جالكسي تاب A9 سعة 64 جيجابايت"),
    null,
  );
  check(
    "the chip suffix is recognised in Arabic too",
    explainMatch("Apple iPad mini 7 256GB WiFi", "تابلت ابل ايباد ميني 7 شريحة A17 برو سعة 256 جيجابايت"),
    null,
  );
  check(
    "...without letting an Arabic Pro model through",
    explainMatch("Apple iPhone 16 256GB", "جوال ابل ايفون 16 برو سعة 256 جيجابايت") !== null,
    true,
  );
  check(
    "...and an Arabic Pro query still gets its Pro",
    explainMatch("Apple iPhone 16 Pro 256GB", "جوال ابل ايفون 16 برو سعة 256 جيجابايت"),
    null,
  );
}

/**
 * `S25+` and `S25` normalise to the same string.
 *
 * `normalize()` maps every non-alphanumeric run to a space, so the `+` — the
 * only thing naming the model — was gone before a rule could read it. Both rows
 * then scored 1.00, and cheapest-within-tier handed a `Galaxy S25+` query the
 * plain S25, a different phone ~800 SAR cheaper. `MODEL_QUALIFIERS` has known
 * `plus` all along; it simply never saw a token.
 *
 * The conversion is deliberately narrow — see `spellOutPlus`. A `+` that means
 * "and" (`48MP + 48MP`) or "or better" (`Dimensity 9400+`) must survive
 * untouched, or every Tab S11 listing starts carrying a Plus qualifier nobody
 * asked for.
 */
{
  check(
    "the plain S25 does not answer an S25+ query",
    explainMatch("Samsung Galaxy S25+ 256GB", "Samsung Galaxy S25 256GB Navy") !== null,
    true,
  );
  check(
    "...and the S25+ does not answer a plain S25 query",
    explainMatch("Samsung Galaxy S25 256GB", "Samsung Galaxy S25+ 256GB Navy") !== null,
    true,
  );
  check(
    "a store spelling it out still matches",
    explainMatch("Samsung Galaxy S25+ 256GB", "Samsung Galaxy S25 Plus 5G, 256 GB, Navy"),
    null,
  );
  check(
    "...as does the store writing the + itself",
    explainMatch("Samsung Galaxy S25+ 256GB", "Samsung Galaxy S25+ 5G, 256 GB, Navy"),
    null,
  );
  check(
    "a spec + is not a Plus variant",
    explainMatch(
      "Samsung Galaxy Tab S11 256GB",
      "Samsung Galaxy Tab S11 Tablet, MediaTek Dimensity 9400+, 256 GB, Grey",
    ),
    null,
  );
  check(
    "a + joining two things is not a Plus variant either",
    explainMatch("Apple iPhone 16 128GB", "Apple iPhone 16 128GB, 48MP + 12MP camera, Black"),
    null,
  );
}

// --- regression fixtures ---------------------------------------------------
/**
 * The five cases that have now regressed twice, pinned so they cannot go a
 * third time, plus the two guards added with them.
 *
 * Markup is copied from real captures (`try:store` writes them to `tmp/`),
 * trimmed to the structure the parsers actually read: real class names,
 * including the build hashes and the React hydration comments that have each
 * broken a parser at least once. Kept inline rather than as checked-in page
 * dumps because the real pages are 0.5–1.5 MB each and only these few hundred
 * bytes carry any signal.
 */
{
  // 1. AliExpress must never answer a laptop query with a sub-100 SAR part.
  //    The listing scores a *perfect* 1.00 — it echoes every query token and
  //    names no accessory type — so only the price guards can reject it.
  const partsListing = [{
    name: "كمبيوتر محمول A2681 A2941 A3113 A3114 A3240 لماك بوك اير 13 M3",
    price: 8.58,
    url: "https://www.aliexpress.com/item/1005001234567.html",
  }];
  check(
    "aliexpress parts listing rejected on price sanity",
    pickFromCandidates(partsListing, STORE_SCRAPE_CONFIG.aliexpress, 'Apple MacBook Air 13" M3 8GB 256GB', 3999),
    null,
  );
  // ...and with no reference price, the tier-median outlier guard catches it.
  const mixedRows = [
    ...partsListing,
    { name: "ماك بوك اير 13 M3 8GB 256GB", price: 4650, url: "https://www.aliexpress.com/item/1005009999991.html" },
    { name: "ماك بوك اير 13 M3 8GB 256GB فضي", price: 4700, url: "https://www.aliexpress.com/item/1005009999992.html" },
  ];
  check(
    "price outlier loses to its tier even without a reference",
    pickFromCandidates(mixedRows, STORE_SCRAPE_CONFIG.aliexpress, 'Apple MacBook Air 13" M3 8GB 256GB')?.price,
    4650,
  );
  // A genuine deep discount must survive the same floor: 60% off a 3,999
  // laptop is 1,600, comfortably above 0.25 × 3,999 = 999.75.
  check(
    "a 60%-off laptop is still accepted",
    pickFromCandidates(
      [{ name: "ماك بوك اير 13 M3 8GB 256GB", price: 1600, wasPrice: 3999, url: "https://www.aliexpress.com/item/1005001111111.html" }],
      STORE_SCRAPE_CONFIG.aliexpress,
      'Apple MacBook Air 13" M3 8GB 256GB',
      3999,
    )?.price,
    1600,
  );

  // 2. A tablet must not answer a laptop query — on either capacity pass.
  check(
    "MacBook query returns no iPad (exact pass)",
    explainMatch('Apple MacBook Air 13" M3 8GB 256GB', "Apple iPad Air 13-inch with M3 chip") !== null,
    true,
  );
  check(
    "MacBook query returns no iPad (relaxed pass)",
    explainMatch('Apple MacBook Air 13" M3 8GB 256GB', "Apple iPad Air 13-inch with M3 chip", { requireCapacity: false }) !== null,
    true,
  );
  check(
    "...and the rejection names the line, not the capacity",
    /^product-line/.test(
      explainMatch('Apple MacBook Air 13" M3 8GB 256GB', "Apple iPad Air 13-inch with M3 chip", { requireCapacity: false }) ?? "",
    ),
    true,
  );
  check(
    "the reverse also holds: an iPad query returns no MacBook",
    /^product-line/.test(
      explainMatch("Apple iPad Air 13 M3 256GB", "Apple MacBook Air 13-inch M3 256GB", { requireCapacity: false }) ?? "",
    ),
    true,
  );
  // The line guard must not fire between products of the same line.
  check(
    "a real MacBook still matches a MacBook query",
    explainMatch('Apple MacBook Air 13" M3 8GB 256GB', "Apple 2024 MacBook Air 13-inch Laptop with M3 chip: 13.6-inch Liquid Retina Display, 8GB, 256GB"),
    null,
  );

  // 3. PS5 — no disc drive, no cover. 4. Galaxy S25 — no FE. 5. iPhone — no case.
  check(
    "PS5 query returns no console cover",
    explainMatch("Sony PlayStation 5 Pro 2TB", "Sony Console Covers for PlayStation 5 Pro, Black") !== null,
    true,
  );
  check(
    "PS5 disc query returns no add-on disc drive",
    explainMatch("Sony PlayStation 5 Slim Disc Edition", "Sony Disc Drive for PlayStation 5 Digital Edition Slim") !== null,
    true,
  );
  check(
    "Galaxy S25 query returns no S25 FE",
    explainMatch("Samsung Galaxy S25 256GB", "Samsung Galaxy S25 FE 5G, 256 GB, Navy") !== null,
    true,
  );
  check(
    "iPhone 16 query returns no case",
    explainMatch("Apple iPhone 16 128GB", "Apple Silicone Case with MagSafe for iPhone 16 - Black") !== null,
    true,
  );

  // Galaxy Tab must not answer a Galaxy S query — `tab` as a model qualifier.
  check(
    "Galaxy S query returns no Galaxy Tab",
    explainMatch("Samsung Galaxy S10 256GB", "Samsung Galaxy Tab S10 256GB") !== null,
    true,
  );
}

// --- noon: current markup, both sale and non-sale --------------------------
/**
 * Captured 2026-07-26. Two rows on one page: one discounted, one not.
 *
 * The class names carry their build hashes deliberately — the parser matches
 * the semantic prefix and must keep ignoring the hash, and the hash contains
 * digits that once got read as the price. The `<!-- -->` markers are React's
 * and sit between the tag and the number, which is the other way this parser
 * has silently returned nothing.
 */
{
  const noonHtml = `
    <div data-qa="plp-product-box">
      <a href="/saudi-en/some-laptop/N51630316A/p/?o=d49c914a2ac1660c">
        <h2 data-qa="plp-product-box-name" title="Apple MacBook Air 13-inch M3 8GB 256GB Silver">Apple MacBook Air 13-inch M3 8GB 256GB Silver</h2>
        <div data-qa="plp-product-box-price" class="_container_1o2w0_1">
          <div class="_sellingPrice_1o2w0_13"><span class="_currency_1o2w0_30"></span><strong class="_amount_1o2w0_59"><!-- --> <!-- -->2,299</strong></div>
          <div class="_preReductionRow_1o2w0_74"><span class="_oldPrice_1o2w0_85 strikeThrough">2,999</span></div>
        </div>
      </a>
    </div>
    <div data-qa="plp-product-box">
      <a href="/saudi-en/other-laptop/N50479594A/p/">
        <h2 data-qa="plp-product-box-name" title="Apple MacBook Air 13-inch M2 8GB 256GB">Apple MacBook Air 13-inch M2 8GB 256GB</h2>
        <div data-qa="plp-product-box-price" class="_container_1o2w0_1">
          <div class="_sellingPrice_1o2w0_13"><span class="_currency_1o2w0_30"></span><strong class="_amount_1o2w0_59">1,295</strong></div>
        </div>
      </a>
    </div>`;

  const rows = extractNoonProducts(noonHtml);
  check("noon extracts both rows", rows.length, 2);
  check("noon sale row: current price, not the struck one", rows[0]?.price, 2299);
  check("noon sale row: keeps the store's own was-price", rows[0]?.wasPrice, 2999);
  check("noon sale row: SKU from the href", rows[0]?.externalId, "N51630316A");
  check("noon sale row: name from data-qa title", rows[0]?.name, "Apple MacBook Air 13-inch M3 8GB 256GB Silver");
  check("noon non-sale row: price", rows[1]?.price, 1295);
  check("noon non-sale row: no invented was-price", rows[1]?.wasPrice, undefined);
}

// --- discounts: the struck price never wins --------------------------------
/**
 * Store-agnostic strikethrough rejection, on the two markup shapes that matter:
 * Amazon's `.a-text-price` and a semantic `<del>`. Before this, only Amazon
 * returned the discounted price and only by accident of selector ordering.
 */
{
  const amazonSale = `
    <div data-component-type="s-search-result">
      <a class="s-line-clamp-4">Apple iPhone 16 128 GB Black</a>
      <span class="a-price a-text-price"><span class="a-offscreen">SAR 3,799.00</span></span>
      <span class="a-price"><span class="a-price-whole">3,299</span><span class="a-price-fraction">00</span></span>
    </div>`;
  const amazonOffer = parseSearchHtml(amazonSale, STORE_SCRAPE_CONFIG.amazon, "Apple iPhone 16 128GB");
  check("amazon sale: current price wins", amazonOffer?.price, 3299);
  check("amazon sale: was-price recorded", amazonOffer?.wasPrice, 3799);
  check("amazon sale: provenance says sale", amazonOffer?.provenance?.priceType, "sale");
  check(
    "amazon sale: the struck price is recorded as skipped",
    (amazonOffer?.provenance?.strikethroughRejected.length ?? 0) > 0,
    true,
  );

  const delSale = `
    <div data-component-type="s-search-result">
      <a class="s-line-clamp-4">Apple iPhone 16 128 GB Black</a>
      <span class="a-price"><del><span class="a-price-whole">3,799</span></del></span>
      <span class="a-price"><span class="a-price-whole">3,299</span></span>
    </div>`;
  check(
    "a <del> price never wins",
    parseSearchHtml(delSale, STORE_SCRAPE_CONFIG.amazon, "Apple iPhone 16 128GB")?.price,
    3299,
  );
}

// --- the savings badge is not the price ------------------------------------
/**
 * Pinned from a live AliExpress probe on 2026-07-27, `Anker PowerCore 10000`.
 *
 * The shape scanner quoted **123.77** — the text is `وفّر 123.77ر.س.`, "save
 * 123.77". The listing's own href said `pdp_npi=…!SAR!281.29!157.52!…`, and
 * 281.29 − 157.52 = 123.77 exactly, so the number shown was the discount and
 * the shopper would have paid 157.52.
 *
 * Two independent guards have to hold this: the savings-marker disqualifier for
 * rows with no structured field, and the `pdp_npi` preference where there is
 * one. Both are asserted, separately, because either alone leaves a gap.
 */
const AE_SAVINGS_RAW_TEXT = "وفّر 123.77ر.س.";
const AE_HREF =
  "https://ar.aliexpress.com/item/1005012600712355.html?algo_pvid=14e79b07&pdp_ext_f=%7B%22order%22%3A%222%22%7D" +
  "&pdp_npi=6%40dis%21SAR%21281.29%21157.52%21%21%21493.83%21276.54%21%402141396c%2112000058780703748%21sea%21SA%210%21ABX%211%210";

check(
  "pdp_npi yields the price paid, not the original",
  structuredPriceFromHref(AE_HREF)?.price,
  157.52,
);
check("pdp_npi yields the struck original", structuredPriceFromHref(AE_HREF)?.wasPrice, 281.29);
check("pdp_npi carries its currency", structuredPriceFromHref(AE_HREF)?.currency, "SAR");
check("a href without pdp_npi yields nothing", structuredPriceFromHref(AE_HREF.split("&pdp_npi")[0]), undefined);
check("a malformed pdp_npi yields nothing", structuredPriceFromHref("x?pdp_npi=6%40dis%21SAR%21abc"), undefined);

// The real row, structured field included: the price must be 157.52.
const aeRow = `<html><body><div class="list--gallery--C2f2tvm">
  <div class="search-item-card-wrapper-gallery">
    <a href="${AE_HREF.replace(/&/g, "&amp;")}" title="Anker PowerCore 10000 Power Bank"></a>
    <div class="multi--price-sale--U-S0jtj"><span>157.52ر.س.</span></div>
    <div class="_saving_x1"><span>${AE_SAVINGS_RAW_TEXT}</span></div>
  </div></div>${"<p>page padding</p>".repeat(2000)}</body></html>`;

check(
  "aliexpress row prices from pdp_npi",
  parseSearchHtml(aeRow, STORE_SCRAPE_CONFIG.aliexpress, "Anker PowerCore 10000")?.price,
  157.52,
);
check(
  "and reports the store's own original",
  parseSearchHtml(aeRow, STORE_SCRAPE_CONFIG.aliexpress, "Anker PowerCore 10000")?.wasPrice,
  281.29,
);

// The same row with no structured field — the disqualifier has to carry it
// alone. The savings node is the *first* price-shaped leaf, which is exactly
// how it won before.
const aeNoStructured = `<html><body><div class="list--gallery--C2f2tvm">
  <div class="search-item-card-wrapper-gallery">
    <a href="/item/1005012600712355.html" title="Anker PowerCore 10000 Power Bank"></a>
    <div><span>${AE_SAVINGS_RAW_TEXT}</span></div>
    <div><span>157.52ر.س.</span></div>
  </div></div>${"<p>page padding</p>".repeat(2000)}</body></html>`;

check(
  "savings marker rejected, real price found",
  parseSearchHtml(aeNoStructured, STORE_SCRAPE_CONFIG.aliexpress, "Anker PowerCore 10000")?.price,
  157.52,
);

// English wording, and a savings badge identified only by its class.
const aeEnglish = aeNoStructured.replace(AE_SAVINGS_RAW_TEXT, "Save SAR 123.77");
check(
  "english savings wording rejected too",
  parseSearchHtml(aeEnglish, STORE_SCRAPE_CONFIG.aliexpress, "Anker PowerCore 10000")?.price,
  157.52,
);

// The guard must not eat a plain price. Over-firing here is an empty cell.
const aePlain = `<html><body><div class="list--gallery--C2f2tvm">
  <div class="search-item-card-wrapper-gallery">
    <a href="/item/1005012600712355.html" title="Anker PowerCore 10000 Power Bank"></a>
    <div><span>157.52ر.س.</span></div>
  </div></div>${"<p>page padding</p>".repeat(2000)}</body></html>`;
check(
  "a plain price is untouched by the savings guard",
  parseSearchHtml(aePlain, STORE_SCRAPE_CONFIG.aliexpress, "Anker PowerCore 10000")?.price,
  157.52,
);

/**
 * The arithmetic cross-check, and why it is a third guard rather than the first.
 *
 * Here the savings node carries **no marker** — a bare `123.77ر.س.` ahead of the
 * real price — so the disqualifier cannot see it and there is no `pdp_npi` to
 * prefer. The chosen price is then the smaller addend of a triple that is all on
 * the row (123.77 + 157.52 = 281.29), which is what the warning names.
 */
const warnings: string[] = [];
const realWarn = console.warn;
console.warn = (...args: unknown[]) => {
  warnings.push(args.map(String).join(" "));
};

const aeUnmarked = `<html><body><div class="list--gallery--C2f2tvm">
  <div class="search-item-card-wrapper-gallery">
    <a href="/item/1005012600712355.html" title="Anker PowerCore 10000 Power Bank"></a>
    <div><span>123.77ر.س.</span></div>
    <div><span>157.52ر.س.</span></div>
    <div><span>281.29ر.س.</span></div>
  </div></div>${"<p>page padding</p>".repeat(2000)}</body></html>`;

parseSearchHtml(aeUnmarked, STORE_SCRAPE_CONFIG.aliexpress, "Anker PowerCore 10000");
const savingsWarning = warnings.find((line) => line.includes("price may be a savings amount"));
check("unmarked savings raises a warning", savingsWarning !== undefined, true);
check("warning names the arithmetic", savingsWarning?.includes("123.77 + 157.52 = 281.29"), true);
check("warning names the likely price", savingsWarning?.includes('"likelyPrice":157.52'), true);
check(
  "warning lists every candidate",
  savingsWarning?.includes("[123.77,157.52,281.29]"),
  true,
);

// ...and must stay quiet when the *correct* price is chosen from the same three
// numbers. The right price is an addend too — just never the smaller one.
warnings.length = 0;
parseSearchHtml(aeRow, STORE_SCRAPE_CONFIG.aliexpress, "Anker PowerCore 10000");
check(
  "no warning when the correct price is chosen",
  warnings.some((line) => line.includes("price may be a savings amount")),
  false,
);

console.warn = realWarn;

/**
 * Requirement 5, verified rather than assumed: the price-sanity floor would
 * **not** have caught this. 123.77 / 281.29 = 0.44, comfortably above the 0.25
 * floor — the savings on a 44%-off item is simply not an implausible price for
 * the item. Lowering the floor to reach it would sit above a genuine 60%-off
 * sale (0.40) and start rejecting real bargains, so the floor is left alone and
 * the savings-marker rejection is the correct fix.
 */
check("the sanity floor passes 123.77 against 281.29", explainPriceSanity(123.77, 281.29), null);
check("the sanity floor passes it against a 250 catalogue reference", explainPriceSanity(123.77, 250), null);
check(
  "the floor still catches what it was built for",
  explainPriceSanity(8.58, 3999) !== null,
  true,
);
check(
  "a genuine 60%-off sale would survive any floor low enough to catch 0.44",
  explainPriceSanity(1599.6, 3999),
  null,
);

// --- condition: a graded unit is not a new one -----------------------------
/**
 * Pinned from the "Apple iPhone 16 256GB" render. AliExpress returned
 * `هاتف iPhone 16 الأصلي الجديد بنسبة 97%` at 3,467 with no distinction from
 * new stock. Not one token in it is in `CONDITION_TERMS` — it literally says
 * الجديد, "the new" — and the whole signal is «بنسبة 97%», which the tokeniser
 * splits into `بنسبه` + `97` and loses.
 */
const GRADED_TITLE = "هاتف iPhone 16 الأصلي الجديد بنسبة 97% 256GB";
const gradedRow = `<div class="search-item-card-wrapper-gallery">
  <a href="/item/1005099887766.html" title="${GRADED_TITLE}"></a>
  <div class="multi--price-sale--U-S0jtj">3,467.00 ر.س</div>
</div>`;

check("graded 97% unit is detected", conditionMarker(GRADED_TITLE) !== null, true);
check(
  "graded 97% unit is rejected by default",
  parseSearchHtml(gradedRow, STORE_SCRAPE_CONFIG.aliexpress, "Apple iPhone 16 256GB"),
  null,
);
check(
  "explainMatch names the condition rule",
  explainMatch("Apple iPhone 16 256GB", GRADED_TITLE)?.startsWith("condition:"),
  true,
);

// The other markers named in the brief, each in the script it appears in.
for (const title of [
  "iPhone 16 256GB (Renewed)",
  "iPhone 16 256GB - Open Box",
  "iPhone 16 256GB Grade A",
  "Pre-Owned iPhone 16 256GB",
  "ايفون 16 256GB مجدد",
  "ايفون 16 256GB مستعمل بحالة ممتازة",
  "iPhone 16 256GB 95% new",
  "ايفون 16 256GB بنسبة 99%",
]) {
  check(`condition rejected: ${title}`, isPlausibleMatch("Apple iPhone 16 256GB", title), false);
}

// A query that asks for used gets used — the rule is about mismatch, not about
// refusing a category the shopper named.
check(
  "a used query still reaches used stock",
  isPlausibleMatch("Apple iPhone 16 256GB مجدد", "ايفون 16 256GB مجدد"),
  true,
);

// New listings must survive. Over-firing here is an empty cell on every row.
for (const title of [
  "Apple iPhone 16 256GB Black",
  "Apple iPhone 16 256GB - Ultramarine, 100% Original",
  "ايفون 16 الجديد 256GB",
]) {
  check(`new listing survives: ${title}`, isPlausibleMatch("Apple iPhone 16 256GB", title), true);
}

// The operator override: on, the row survives and is tagged rather than dropped.
process.env.CONDITION_ALLOW_REFURBISHED = "1";
const allowed = parseSearchHtml(gradedRow, STORE_SCRAPE_CONFIG.aliexpress, "Apple iPhone 16 256GB");
check("CONDITION_ALLOW_REFURBISHED admits the row", allowed?.price, 3467);
check("...and tags it refurbished", allowed?.condition, "refurbished");
check("...so the UI can badge it and the badge logic can drop it", isComparableOffer(allowed!), false);
delete process.env.CONDITION_ALLOW_REFURBISHED;

// --- the variant label names the attribute ---------------------------------
const amazon128 = `<div data-component-type="s-search-result">
  <h2><a class="a-link-normal" href="/dp/B0D128AAAA"><span>Apple iPhone 16 (128 GB) - Ultramarine</span></a></h2>
  <div class="a-price"><span class="a-price-whole">3,020</span><span class="a-price-fraction">00</span></div>
</div>`;
const variantRow = parseSearchHtml(amazon128, STORE_SCRAPE_CONFIG.amazon, "Apple iPhone 16 256GB");
check("128GB row is accepted as a variant", variantRow?.price, 3020);
check("...flagged as not exact", variantRow?.exactVariant, false);
check("...and names the capacity it actually is", variantRow?.variantCapacity, "128GB");
check("an exact-capacity row carries no variant note",
  parseSearchHtml(
    `<div data-component-type="s-search-result">
      <h2><a class="a-link-normal" href="/dp/B0D256BBBB"><span>Apple iPhone 16 256GB Black</span></a></h2>
      <div class="a-price"><span class="a-price-whole">3,599</span></div>
    </div>`,
    STORE_SCRAPE_CONFIG.amazon,
    "Apple iPhone 16 256GB",
  )?.variantCapacity,
  undefined,
);

// --- the cheapest badge compares only like with like -----------------------
const offer = (storeId: StoreOffer["storeId"], price: number, extra: Partial<AvailableOffer> = {}): StoreOffer => ({
  storeId,
  available: true,
  price,
  shipping: 0,
  total: price,
  inStock: true,
  deliveryDays: 0,
  rating: 0,
  reviewCount: 0,
  ...extra,
});

const product = { id: "iphone-16-256", name: "Apple iPhone 16 256GB" } as Product;

// The reported page: a 128GB at 3,020 must not out-rank a real 256GB at 3,599.
const mixed = withOffers(product, [
  offer("amazon", 3020, { exactVariant: false, variantCapacity: "128GB" }),
  offer("jarir", 3599, { exactVariant: true }),
]);
check("variant row never takes the cheapest badge", mixed.bestOffer?.storeId, "jarir");
check("...at its own price", mixed.bestOffer?.total, 3599);
check("saving delta covers only the comparable set", mixed.maxSaving, 0);

// Nothing exact anywhere: withhold rather than pick among variants.
check(
  "no exact-spec offer means no badge at all",
  withOffers(product, [offer("amazon", 3020, { exactVariant: false })]).bestOffer,
  null,
);

// A refurbished row is excluded on exactly the same terms.
check(
  "refurbished row never takes the badge",
  withOffers(product, [
    offer("aliexpress", 3467, { condition: "refurbished" }),
    offer("jarir", 3599),
  ]).bestOffer?.storeId,
  "jarir",
);

// Two genuine offers still produce a real delta — the guard must not flatten
// every comparison to zero.
const twoReal = withOffers(product, [offer("amazon", 3499), offer("jarir", 3599)]);
check("two exact offers still rank", twoReal.bestOffer?.storeId, "amazon");
check("two exact offers still show a delta", twoReal.maxSaving, 100);

// Out of stock stays excluded, as before.
check(
  "out-of-stock row never takes the badge",
  withOffers(product, [offer("amazon", 3000, { inStock: false }), offer("jarir", 3599)]).bestOffer
    ?.storeId,
  "jarir",
);

// --- catalogue expansion: new generations must not answer old queries -------
/**
 * Added with the iPhone 17 / Galaxy S25 FE / Switch 2 / Watch 11 rows.
 *
 * The catalogue gained a generation, which means the model-number and qualifier
 * rules are now load-bearing in a place they were not before: every one of these
 * pairs shares a brand, a product line and most of its tokens, and differs only
 * in the digit or the suffix. Checked in both directions — the failure that
 * matters is a 17 answering a 16 *or* a 16 answering a 17, and only one of those
 * shows up if you test one way round.
 */
for (const [query, listing] of [
  ["Apple iPhone 16 128GB", "Apple iPhone 17 128GB"],
  ["Apple iPhone 17 256GB", "Apple iPhone 16 256GB"],
  ["Apple iPhone 17 Pro 256GB", "Apple iPhone 17 Pro Max 256GB"],
  ["Apple iPhone 17 Pro Max 256GB", "Apple iPhone 17 Pro 256GB"],
  ["Apple iPhone Air 256GB", "Apple iPhone 17 256GB"],
  ["Samsung Galaxy S25 128GB", "Samsung Galaxy S25 FE 128GB"],
  ["Samsung Galaxy S25 FE 128GB", "Samsung Galaxy S25 128GB"],
  ["Samsung Galaxy Z Fold7 256GB", "Samsung Galaxy Z Fold6 256GB"],
  ["Samsung Galaxy Z Flip7 256GB", "Samsung Galaxy Z Flip6 256GB"],
  ["Samsung Galaxy Tab S11 Ultra 256GB", "Samsung Galaxy Tab S10 Ultra 256GB"],
  ["Google Pixel 10 Pro 128GB", "Google Pixel 9 Pro 128GB"],
] as const) {
  check(`generation guard: "${listing}" must not answer "${query}"`, isPlausibleMatch(query, listing), false);
}

// ...and each new name still matches itself, so the guards above are rejecting
// the neighbour rather than everything.
for (const name of [
  "Apple iPhone 17 Pro Max 256GB",
  "Apple iPhone Air 256GB",
  "Samsung Galaxy S25 FE 256GB",
  "Samsung Galaxy Z Fold7 512GB",
  "Samsung Galaxy Tab S11 256GB",
  "Seagate FireCuda 530 NVMe SSD 2TB",
  "WD Blue SN580 NVMe SSD 1TB",
] as const) {
  check(`self-match: ${name}`, isPlausibleMatch(name, name), true);
}

// --- head slots: the line word the catalogue derives, not a list ------------
/**
 * `HyperX Cloud Jet` answered a `HyperX Cloud III Wireless` query at a perfect
 * score, and no vocabulary edit could have stopped it: the distinguishing word
 * is `jet`, which names a model the catalogue does not stock and therefore
 * appears in no list anyone could write. `wordSlots` derives `cloud` as a head
 * from the catalogue itself — HyperX gaming products diverge after it — so the
 * value that follows is compared without either side having to be known.
 *
 * The Arabic rows are the point of the exercise, not decoration. Twice in this
 * project an English-only vocabulary shipped with every English test green
 * while amazon.sa — the one store that actually answers in Arabic — went on
 * matching the wrong product. `cloud: ["كلاود"]` is what makes the head fire on
 * «هايبر اكس كلاود جيت», and without it this rule is silent in Arabic.
 */
for (const [query, listing] of [
  ["HyperX Cloud III Wireless Headset", "HyperX Cloud Jet Gaming Headset, Bluetooth/Wireless, USB (Charging), Black"],
  ["HyperX Cloud III Wireless Headset", "HYPERX Cloud Flight 2 – Wireless Gaming Headset, Customizable RGB Lighting"],
  ["HyperX Cloud III Wireless Headset", "سماعة هايبر اكس كلاود جيت للالعاب لاسلكي"],
  ["HyperX Alloy Rise 75 Mechanical Keyboard", "HyperX Alloy Origins Core TKL Gaming Keyboard"],
] as const) {
  check(`head-slot: "${listing}" must not answer "${query}"`, isPlausibleMatch(query, listing), false);
}

/**
 * The other half, and the one a new rejection rule breaks first.
 *
 * A store pads a title with category nouns, and reading one as a line value is
 * how this rule manufactures empty cells: `PlayStation 5 Slim **Console**
 * Blu-ray Edition` rejected three genuine consoles in the first cut, because no
 * catalogue *name* contains "console" so the word read as an unknown model.
 * A value now has to be one the catalogue gives that head, or a word absent
 * from every table here — `console` is in `TRANSLITERATIONS`, `jet` is not.
 */
for (const [query, listing] of [
  ["HyperX Cloud III Wireless Headset", "Cloud III Wireless – Gaming headset for PC, PS5, PS4, 2.4GHz Wireless, Black"],
  ["HyperX Cloud III Wireless Headset", "سماعة هايبر اكس كلاود III لاسلكي للالعاب"],
  ["Sony PlayStation 5 Slim Disc Edition", "Sony PlayStation 5 Slim Console Blu-ray Edition, 1 TB, White"],
  ["Sony PlayStation 5 Slim Digital Edition", "Sony PlayStation 5 Slim Console (International Version) Digital Edition"],
  ["Sony DualSense Wireless Controller", "Sony DualSense Wireless Controller For PlayStation 5 - White"],
  ["HyperX Alloy Rise 75 Mechanical Keyboard", "HyperX Alloy Rise 75% Mechanical Switches Gaming Keyboard, Wired, Black"],
] as const) {
  check(`head-slot silent: "${listing}" still answers "${query}"`, isPlausibleMatch(query, listing), true);
}

// --- a category noun is not identity, and neither is the 5 of a 5G ----------
/**
 * The real amazon.sa row, in full, because truncating it is what hid this:
 *
 *   Galaxy A36 5G, Android Smartphone, 128GB Storage, 8GB RAM, Awesome Lime,
 *   6x OS Upgrades, Large Display, **Octa-Core Processor** (KSA Version)
 *
 * `Intel Core i5-14600K Processor` scored **0.800** against it. Three separate
 * leniencies lined up: `baseModel` is `processor`, which the phone states; `core`
 * is satisfied by "Octa-Core"; and the `5` of `i5` is satisfied by the `5` of
 * `5G`. Only `14600` was missing.
 *
 * The last one is the defect CLAUDE.md already records one level over —
 * `model-number` sets `5G`/`4G` aside on both sides, and `coverage` never did,
 * while satisfying a bare number from anywhere in the title. Filtered on the
 * candidate side only: a query's `5G` is in `NOISE_TOKENS` already, and
 * filtering the two sides differently is what stopped `Galaxy A16` matching
 * itself once before.
 *
 * 42 catalogue products carry a category noun as their `baseModel`, so this is a
 * class and not two CPUs.
 */
const a36Row =
  "Galaxy A36 5G, Android Smartphone, 128GB Storage, 8GB RAM, Awesome Lime, 6x OS Upgrades, Large Display, Octa-Core Processor (KSA Version)";
check(
  "a phone's Processor does not answer a CPU query",
  scoreMatch("Intel Core i5-14600K Processor", a36Row, { baseModel: "processor" }).reject !== null,
  true,
);
check(
  "…and the 5 of 5G no longer satisfies the 5 of i5",
  scoreMatch("Intel Core i5-14600K Processor", a36Row, { baseModel: "processor" }).missing.includes("5"),
  true,
);
check(
  "the CPU still answers its own listing",
  scoreMatch("Intel Core i5-14600K Processor", "Intel Core i5-14600K Desktop Processor 14 cores (6 P-cores + 8 E-cores) LGA1700", { baseModel: "processor" }).reject,
  null,
);
/**
 * The guard that keeps `CATEGORY_NOUNS` from manufacturing empty cells: a name
 * that is *only* a brand and a category noun keeps them, or `no-identity` would
 * reject every row for it. «سماعه» is `headphones` in Arabic, so the Arabic row
 * exercises the same path — the set is built through `tokenVariants`.
 */
check(
  "a name that is only brand + category noun still matches",
  scoreMatch("Sony WH-1000XM5 Wireless Headphones", "سوني WH-1000XM5 سماعه لاسلكيه").reject,
  null,
);

// --- a listing that says nothing about the product --------------------------
/**
 * `Xiaomi 14T Pro 512GB` accepted `Fit Pro – True Wireless Noise Cancelling
 * Earbuds` at **0.667**, and so did `Honor 200 Pro 512GB` and
 * `vivo V40 Pro 5G 256GB` — a row that was sitting past Amazon's 12-row cap on
 * a captured page, which is the only reason it had not reached a shopper.
 *
 * Three tokens each, two free by design: the brand is waived because the
 * conflict rule owns it, the capacity is not an identity token, and `Pro` is a
 * qualifier the store happens to share. The missing token was the generation.
 * This is the shape `baseModel` exists for, on the 48 products that cannot have
 * one — a name that is a brand plus a number has no word to promote, so the
 * field is correctly empty and they had no requirement at all.
 */
for (const [query, listing] of [
  ["Xiaomi 14T Pro 512GB", "Fit Pro – True Wireless Noise Cancelling Earbuds – Active Noise Cancelling"],
  ["Honor 200 Pro 512GB", "Fit Pro – True Wireless Noise Cancelling Earbuds – Active Noise Cancelling"],
  ["vivo V40 Pro 5G 256GB", "Fit Pro – True Wireless Noise Cancelling Earbuds"],
] as const) {
  // `scoreMatch`, not `isPlausibleMatch`: this rule is derived from coverage,
  // so it lives beside `low-score` rather than among the hard conflicts, and
  // `explainMatch` deliberately knows nothing about the score.
  check(`no-identity: "${listing.slice(0, 34)}" must not answer "${query}"`, scoreMatch(query, listing).reject !== null, true);
}

/**
 * The rule is "**all** of them missing", not "any", and these rows are why.
 *
 * Requiring every identity token is the all-or-nothing rule the coverage score
 * replaced, and it measurably manufactures empty cells: a store drops the line
 * word, spells `Wi-Fi` differently, omits the screen size. Requiring *one* asks
 * only that the listing say something about the product.
 *
 * `iPad mini 7` against `iPad mini (A17 Pro)` is the row that pins it — the
 * generation `7` is genuinely absent (the listing states the chip instead) and
 * `ipad`/`mini` are what carry it. The Arabic rows matter for the usual reason:
 * `discriminating` is filtered through `tokenVariants`, so «شاومي» must not be
 * counted as identity evidence when the brand is already free, and «برو» must
 * be recognised as the qualifier it is or every Arabic Pro listing would read
 * as carrying identity it does not have.
 */
for (const [query, listing] of [
  ["Xiaomi 14T Pro 512GB", "Xiaomi 14T Pro 5G Dual SIM Titan Black 12GB RAM 512GB"],
  ["Xiaomi 15 256GB", "شاومي 15 خماسي الجيل ثنائي الشريحة أسود 12 جيجابايت رام 256 جيجابايت"],
  ["Apple iPad mini 7 128GB WiFi", "Apple iPad mini (A17 Pro) 128GB Wi-Fi Blue"],
  ["Apple AirPods 4", "AirPods 4 Wireless Earbuds, Bluetooth Headphones, with Active Noise Cancellation"],
  // Only the size is missing, and the model code carries the identity.
  ["Samsung 75\" Neo QLED 8K QN900D", "Samsung Neo QLED 8K Smart TV QN900D with Quantum Matrix"],
] as const) {
  check(`no-identity silent: "${listing.slice(0, 34)}" still answers "${query}"`, scoreMatch(query, listing).reject, null);
}

// --- a whole computer is not the component inside it ------------------------
/**
 * noon answers `NVIDIA GeForce RTX 4070 12GB Graphics Card` with a **10,222 SAR
 * gaming PC** that contains one, and the RTX 4060 query with the same seller's
 * 4,222 build. Identical in shape to the `ROG Strix Scar 18 Laptop` case the
 * type group was written for, in a second chassis. Price sanity is no help:
 * 3.9× a reference is not implausibly *cheap*, and there is no ceiling.
 */
for (const [query, listing] of [
  ["NVIDIA GeForce RTX 4070 12GB Graphics Card", "BOLT Customized Gaming PC,Core i7-14700KF Processor/32GB RAM/1TB SSD/12GB GeForce RTX 4070 Graphics Card/Windows 11 Home White"],
  ["NVIDIA GeForce RTX 4060 8GB Graphics Card", "BOLT Customized Gaming PC,Core i5-12400F Processor/16GB RAM/500GB SSD/8GB GeForce RTX 4060 Graphics Card/Windows 11 Home Black"],
] as const) {
  check(`type group: "${listing.slice(0, 40)}" must not answer "${query}"`, isPlausibleMatch(query, listing), false);
}

/**
 * The Arabic row is the one that decides where `pc` goes in the group, not a
 * decoration.
 *
 * `pc` already carries «كمبيوتر»/«حاسوب» through `tokenVariants`, and «كمبيوتر
 * محمول» is literally how Arabic writes *laptop* — the AliExpress parts listing
 * in CLAUDE.md opens with exactly those two words. `productLines` returns the
 * first word it finds per group, so `pc` ahead of `laptop` would have conflicted
 * every Arabic laptop listing against a `laptop` query. Behind it, «محمول»
 * resolves to `laptop` first and the rule stays quiet.
 *
 * The peripheral rows are the larger half: ten of the twelve real cached titles
 * containing "PC" advertise compatibility rather than naming a product type,
 * and their queries name no type word, so nothing fires.
 */
for (const [query, listing] of [
  ["ASUS TUF Gaming A15 Ryzen 7 RTX 4060 16GB", "لابتوب اسوس تاف جيمنج A15 كمبيوتر محمول رايزن 7 RTX 4060"],
  ["NVIDIA GeForce RTX 4070 12GB Graphics Card", "Dual GeForce RTX 4070 12GB GDDR6X Gaming Graphics Card for Desktop PC"],
  ["HyperX Cloud Stinger 2 Gaming Headset", "HYPERX Cloud Stinger 2 Gaming Headset For PC"],
  ["HyperX Alloy Rise 75 Mechanical Keyboard", "Alloy Rise 75 – Hot-Swappable 75% Mechanical Gaming Keyboard, PC, Gasket Mounted"],
] as const) {
  check(`type group silent: "${listing.slice(0, 40)}" still answers "${query}"`, isPlausibleMatch(query, listing), true);
}

// --- a generation hiding behind a letter -----------------------------------
/**
 * `Galaxy S25` keys `s:25` in `numberSlots` and `Galaxy A36` keys `a:36`, so the
 * two slots can never meet and absence is silence. A live noon page answered
 * `Samsung Galaxy S25 128GB` with a **Galaxy A36 at 1025 SAR** straight through
 * that gap, and Amazon's page for the same query admitted five Galaxy A57/A37
 * rows at 0.667 — all cheaper than the genuine S25, with only the score tier
 * keeping them off the card. `letterCodes` keys both under `galaxy`.
 *
 * Price-sanity is *not* the guard here and must not be asked to be: it rejected
 * the A16/A17/A26 rows at 0.14–0.24× of the reference and let the A36 through at
 * 0.293×. Identity is the only signal that scales.
 */
for (const [query, listing] of [
  ["Samsung Galaxy S25 128GB", "Samsung Galaxy A36 5G Dual SIM Awesome Black 8GB RAM 128GB - Middle East Version"],
  ["Samsung Galaxy S25 128GB", "Galaxy A57 5G Android Smartphone, 128GB Storage, 8GB RAM, Awesome Icyblue"],
  ["Samsung Galaxy S25 128GB", "Galaxy A37 5G Android Smartphone, 128GB Storage, 8GB RAM, Awesome Charcoal"],
  ["Samsung Galaxy Tab A9 64GB", "Samsung Galaxy Tab S9 FE 64GB Wi-Fi Gray"],
  // The head canonicalises through `tokenVariants`, so «جالكسي» meets `galaxy`
  // and an Arabic title keeps the rule alive. This is the row that has been
  // missing four times in this file's history: amazon.sa is the store that
  // answers in Arabic, and a Latin model code inside an Arabic title is its
  // normal shape.
  ["Samsung Galaxy S25 128GB", "سامسونج جالكسي A36 ثنائي الشريحة 5G أسود 128 جيجابايت"],
] as const) {
  check(`letter-code: "${listing.slice(0, 46)}" must not answer "${query}"`, isPlausibleMatch(query, listing), false);
}

/**
 * The half a new rejection rule breaks first, and the reason this is a separate
 * field rather than a change to `numberSlots`.
 *
 * Re-keying inside `numberSlots` fuses **Apple silicon** into the product's own
 * slot: a listing's `iPad mini A17 Pro` reads `mini:a17` and contradicts an
 * `iPad mini 7` query's `mini:7`. That cost eight assertions. `letterCodes`
 * only speaks when *both* sides name a code, and an `iPad mini 7` query names
 * none — so the chip finds nothing to contradict, exactly as CLAUDE.md requires.
 *
 * The Arabic query row records a real limitation rather than a passing case:
 * «اس 25» is two tokens and `اس` is not mapped to `s` on purpose (it is S or Es
 * depending on the product), so an Arabic *query* naming the code in Arabic
 * letters is silent here. Silence costs a catch, never a wrong rejection.
 */
for (const [query, listing] of [
  ["Apple iPad mini 7 128GB", "Apple iPad mini (A17 Pro) 128GB Wi-Fi Blue"],
  ["Samsung Galaxy S25 128GB", "Galaxy S25 Cell Phone, 128GB AI Smartphone, Unlocked Android, Navy"],
  ["Samsung Galaxy S25 128GB", "سامسونج جالكسي S25 ثنائي الشريحة 128 جيجابايت"],
  ["Samsung Galaxy A16 128GB", "Samsung Galaxy A16 4G Dual SIM Black 4GB RAM 128GB - Middle East Version"],
  ["Sony Alpha a7 IV Body", "Sony Alpha a7 IV Mirrorless Camera Body"],
  // A listing that drops the line word keys `samsung:s25`, which does not meet
  // `galaxy:s25`. Fails towards silence, which is the safe direction.
  ["Samsung Galaxy S25 128GB", "Samsung S25 Smartphone 128GB Navy"],
] as const) {
  check(`letter-code silent: "${listing.slice(0, 46)}" still answers "${query}"`, isPlausibleMatch(query, listing), true);
}

// --- connectivity: the first conflict read from a structured field ----------
/**
 * A wired keyboard and its wireless namesake share every word in the title, so
 * no title-derived rule can separate them and no vocabulary addition would
 * help — the catalogue *name* does not say which one it is. `specs.connectivity`
 * does, on 427 of 658 products, and was being used for nothing.
 *
 * The query has to be the catalogue name verbatim: that is the lookup key, and
 * it is what every real path already sends. The Arabic rows matter for the
 * usual reason, plus one specific to this rule — «سلكي» is a *substring* of
 * «لاسلكي», so a substring test reads every Arabic wireless listing as wired.
 * Token matching is what makes the two separable.
 */
for (const [query, listing] of [
  ["SteelSeries Apex Pro TKL Gen 3", "SteelSeries Apex Pro TKL Wireless Gen 3 Gaming Keyboard, Bluetooth, Black"],
  ["HyperX Alloy Rise 75 Mechanical Keyboard", "HyperX Alloy Rise 75 Wireless 75% Hot Swappable Mechanical Gaming Keyboard"],
  ["SteelSeries Apex Pro TKL Gen 3", "لوحة مفاتيح ستيل سيريز ابيكس برو تي كي ال لاسلكية للالعاب"],
] as const) {
  check(`connectivity: "${listing}" must not answer "${query}"`, isPlausibleMatch(query, listing), false);
}

/**
 * And the silences. A listing that states no axis, or states both, must not
 * lose its price — Jarir's real title goes on to say
 * `Bluetooth/Wireless (2.4 GHz)/Wired`, which commits to nothing.
 */
for (const [query, listing] of [
  ["SteelSeries Apex Pro TKL Gen 3", "SteelSeries Apex Pro TKL Gen 3 Mechanical Gaming Keyboard, OmniPoint 3.0, White"],
  ["SteelSeries Apex Pro TKL Gen 3", "SteelSeries Apex Pro TKL Gen 3 Bluetooth/Wireless (2.4 GHz)/Wired Keyboard"],
  ["HyperX Pulsefire Haste 2 Wireless", "HyperX Pulsefire Haste 2 Wireless Gaming Mouse, Ultra-light 61g"],
  ["HyperX Pulsefire Haste 2 Wireless", "ماوس هايبر اكس بلسفاير هيست 2 لاسلكي للالعاب"],
  // One word short of the catalogue name, so the lookup misses and there is no
  // product to read specs from. The same listing the row above rejects.
  ["Apex Pro TKL Gen 3", "SteelSeries Apex Pro TKL Wireless Gen 3 Gaming Keyboard, Bluetooth, Black"],
] as const) {
  check(`connectivity silent: "${listing}" still answers "${query}"`, isPlausibleMatch(query, listing), true);
}

// --- confidence, and the right to withhold ----------------------------------
/**
 * Confidence counts identity fields the listing **positively stated**, which is
 * a different question from how much of the query's wording it echoed. A long
 * marketing title inflates a coverage score without confirming anything.
 *
 * The two calibrations that mattered, both found by measuring against the 84
 * real cached cells rather than by reasoning:
 *
 *  • **Amazon states the brand in a separate field.** `Galaxy S25 Cell Phone,
 *    128GB AI Smartphone` names no Samsung, so asking the title for the brand
 *    marked most of one store unconfirmed — 13 of 43 badge-eligible rows, every
 *    one a correct match. A line word the catalogue only uses under one brand
 *    (`galaxy`, `airpods`, `ornata`) answers it instead.
 *  • **`n/a` is not `unstated`.** `numberSlots` skips component tokens, so an
 *    `RTX 4070` or an `M4` never reaches a slot and `code` was permanently
 *    unstated for every graphics card and every Apple-silicon laptop. Nine
 *    correct cells were withheld on that basis alone.
 */
for (const [query, listing, want] of [
  // Brand from the line word, generation confirmed → high.
  ["Samsung Galaxy S25 128GB", "Galaxy S25 Cell Phone, 128GB AI Smartphone, Unlocked Android, Navy", "high"],
  // Component agreement counts as a code. The real cached amazon title, which
  // names no brand — an `MSI`-branded row is *rejected* here, because the query
  // is about a component vendor and `COMPONENT_VENDORS` makes that a conflict.
  // Quoted in full deliberately. Cutting it at "…TORX Fan 4.0" drops the
  // trailing "Graphics Card" and the row then fails `no-identity` — the third
  // time in this task that a truncated title invented a defect.
  [
    "NVIDIA GeForce RTX 4070 12GB Graphics Card",
    "Gaming GeForce RTX 4070 12GB GDRR6X 192-Bit HDMI/DP Nvlink TORX Fan 4.0 Ada Lovelace Architecture Graphics Card (RTX 4070 Ventus 3X 12G OC)",
    "medium",
  ],
  // Arabic title, brand and generation both stated.
  ["Samsung Galaxy S25 128GB", "سامسونج جالكسي S25 ثنائي الشريحة 128 جيجابايت", "high"],
  // A product whose identity is words only states no code — `n/a`, not missing.
  ["Bose Ultra Open Earbuds", "Bose Ultra Open Earbuds, Bluetooth, USB-C, Built-in Microphone, Black", "high"],
  /**
   * A panel technology is not a maker.
   *
   * This row is amazon's, and it is a **Hisense** — confirmed by its own URL
   * slug, `/-/en/Hisense-55E7Q-.../dp/B0F1MPWV27`. It states no brand at all,
   * and it used to confirm one: the catalogue writes QLED only under Samsung,
   * so `qled` looked Samsung-exclusive and carried the row to `high` and to
   * «السعر الأرخص» at 1,499 SAR against a 2,499 reference.
   *
   * Counting titles that lead with a known brand, `qled` appears under six
   * makers and Samsung's share is 34%.
   */
  [
    'Samsung 55" QLED 4K Q60D',
    "55 inch QLED 4K Smart TV 55E7Q,HSR 120Hz Quantum Dot Colour,Dolby Vision.Atmos,Game Mode Plus",
    "medium",
  ],
  // ...while a listing that actually states the brand is unaffected.
  [
    'Samsung 55" QLED 4K Q60D',
    "Samsung 55-Inch QLED 4K TV, 4K Upscaling, Secured By Knox, Model Year 2025 - QA55QEF1AUXSA",
    "high",
  ],
] as const) {
  check(
    `confidence ${want}: "${listing.slice(0, 40)}"`,
    scoreMatch(query, listing).confidence,
    want,
  );
}

/**
 * The badge and the delta are computed over `high` only, and a `low` row shows
 * no price at all. `isComparableOffer` is the single predicate both grids use —
 * two copies is how they end up disagreeing about which card is green.
 */
/**
 * The words the derivation must keep, pinned in both directions. A screen
 * technology is dropped; a product line that happens to be one brand's is not.
 * Getting this wrong in the loose direction re-badges the Hisense; in the
 * strict direction it marks most of amazon unconfirmed, which is the measured
 * failure `BRAND_EXCLUSIVE_TOKENS` was created to avoid.
 */
for (const panel of ["qled", "qned", "crystal", "neo", "oled"]) {
  check(`${panel} is a panel technology, not a maker`, BRAND_EXCLUSIVE_TOKENS.has(panel), false);
}
for (const [line, brand] of [["galaxy", "samsung"], ["frame", "samsung"], ["bravia", "sony"], ["uled", "hisense"], ["cloud", "hyperx"], ["airpods", "apple"]] as const) {
  check(`${line} still names ${brand}`, BRAND_EXCLUSIVE_TOKENS.get(line), brand);
}

check("a medium offer cannot take the cheapest badge", isComparableOffer({ confidence: "medium" }), false);
check("a low offer cannot take the cheapest badge", isComparableOffer({ confidence: "low" }), false);
check("a high offer can", isComparableOffer({ confidence: "high" }), true);
check(
  "an offer cached before the field existed still competes",
  isComparableOffer({}),
  true,
);
check("a low offer is not shown at all", isShowableOffer({ confidence: "low" }), false);
check("a medium offer is shown", isShowableOffer({ confidence: "medium" }), true);


// ---------------------------------------------------------------------------
// The store's own brand FIELD, which is not the brand in the title
// ---------------------------------------------------------------------------
/**
 * amazon's `55 inch QLED 4K Smart TV 55E7Q,HSR` is a **Hisense** and its title
 * says so nowhere. Every title-based guard is correctly silent on it — brand,
 * because absence is silence; `no-identity`, because `qled`/`4k`/`55` are all
 * present; price sanity, at 0.600 against a `tv` floor of 0.45 — and the
 * confidence rule then *inferred* Samsung from `qled`, so it reached `high` and
 * took «السعر الأرخص» at 1,499 SAR against a 2,499 reference.
 *
 * amazon publishes the maker in its own element on that row. Reading it is the
 * only guard that reaches this listing.
 */
const HISENSE_ON_AMAZON =
  "55 inch QLED 4K Smart TV 55E7Q,HSR 120Hz Quantum Dot Colour,Dolby Vision.Atmos,Game Mode Plus";
check(
  "the field rejects a Hisense answering a Samsung query",
  explainMatch('Samsung 55" QLED 4K Q60D', HISENSE_ON_AMAZON, { statedBrand: "Hisense" })?.split(":")[0],
  "brand-field",
);
check(
  "…and without the field that same row is accepted, which is the defect",
  explainMatch('Samsung 55" QLED 4K Q60D', HISENSE_ON_AMAZON),
  null,
);
check(
  "an agreeing field does not reject",
  explainMatch('Samsung 55" QLED 4K Q60D', "55 Inch QLED TV, Q60D, 4K, Quantum Dot", { statedBrand: "Samsung" }),
  null,
);
/**
 * Absence is silence, in three shapes. Each of these would manufacture empty
 * cells, and the third is the closed-world rule CLAUDE.md measured at 15 wrong
 * for 2 correct and did not ship — from a *field* it is the same trade, so a
 * brand the catalogue has never heard of states nothing.
 */
check(
  "no field at all stays silent",
  explainMatch('Samsung 55" QLED 4K Q60D', "55 Inch QLED TV, Q60D, 4K, Quantum Dot"),
  null,
);
check(
  "an empty field stays silent",
  explainMatch('Samsung 55" QLED 4K Q60D', "55 Inch QLED TV, Q60D, 4K, Quantum Dot", { statedBrand: "" }),
  null,
);
check(
  "a brand the catalogue has never seen states nothing",
  explainMatch('Samsung 55" QLED 4K Q60D', "55 Inch QLED TV, Q60D, 4K, Quantum Dot", { statedBrand: "Zosvoses" }),
  null,
);
/** A sub-brand is its parent — the `BRAND_PARENTS` rule, through the field. */
check(
  "PlayStation in the field is Sony, not a conflict",
  explainMatch("Sony PlayStation 5 DualSense Controller", "Playstation 5 Dualsense Wireless Controller, White", { statedBrand: "PlayStation" }),
  null,
);
/**
 * Bilingual, and written first rather than last. Every English-only vocabulary
 * addition in this project has shipped green on an all-English suite and failed
 * in the language amazon.sa actually serves.
 */
check(
  "an Arabic field value agrees with an Arabic query",
  explainMatch("سامسونج 55 QLED 4K Q60D", "55 Inch QLED TV, Q60D, 4K", { statedBrand: "سامسونج" }),
  null,
);
check(
  "an Arabic field value conflicts with an Arabic query",
  explainMatch("سامسونج 55 QLED 4K Q60D", HISENSE_ON_AMAZON, { statedBrand: "ابل" })?.split(":")[0],
  "brand-field",
);
/**
 * The Arabic reach is exactly `BRAND_TOKENS`' existing Arabic coverage — no
 * new vocabulary list, so no new gap, but no new coverage either. «هايسنس» has
 * no Arabic form anywhere in the tables, so an Arabic *field* value for
 * Hisense states nothing. A missing pair costs a rejection that should have
 * fired, never a wrong one, which is why this is pinned rather than fixed.
 */
check(
  "a brand with no Arabic form is silent in Arabic",
  explainMatch("سامسونج 55 QLED 4K Q60D", HISENSE_ON_AMAZON, { statedBrand: "هايسنس" }),
  null,
);
/** …and across languages, because the store and the query need not agree. */
check(
  "an English field value agrees with an Arabic query",
  explainMatch("سامسونج 55 QLED 4K Q60D", "55 Inch QLED TV, Q60D, 4K", { statedBrand: "Samsung" }),
  null,
);

// ---------------------------------------------------------------------------
// Price fidelity: we must never quote more than the store's own lowest price
// ---------------------------------------------------------------------------
/**
 * **The invariant that would have caught the Jarir defect on day one, and it
 * needs no ground truth.**
 *
 * Jarir's row carried `price: 379` and, inside a stringified blob,
 * `GTM_final_price: 349`. We quoted 379 on 43.9% of its rows. Nothing detected
 * it for as long as the field went unread, because every check in this project
 * asks *which product* a row is, and none asked whether the **number** was the
 * one the store charges.
 *
 * The rule is store-agnostic and deliberately blunt: collect every price-named
 * field on a row — descending into JSON held in strings, which is where Jarir
 * hides its — and require the price we publish to be **no higher than the
 * lowest of them**.
 *
 *  • a "was"/list price is always higher, so it never trips this;
 *  • a discount or saving is a *delta*, not a price, so `save`/`discount` are
 *    excluded by name — including them would flag every discounted row;
 *  • anything lower than what we quote is, by definition, a price the shopper
 *    could have paid and we did not offer.
 *
 * It needs no truth file and no hand classification: it is an internal
 * consistency check between the payload and our own output.
 */
type PriceField = { key: string; value: number };
const PRICE_NAME = /price/i;
const NOT_A_PRICE = /save|saving|discount|percent|off\b/i;

/** Every price-like number on a row, including inside stringified JSON. */
function priceFields(node: unknown, depth = 0, out: PriceField[] = []): PriceField[] {
  if (depth > 12) return out;
  if (Array.isArray(node)) {
    for (const v of node) priceFields(v, depth + 1, out);
  } else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      const n = typeof v === "number" ? v : typeof v === "string" && /^\d+(\.\d+)?$/.test(v) ? Number(v) : null;
      if (n !== null && n > 0 && PRICE_NAME.test(k) && !NOT_A_PRICE.test(k)) out.push({ key: k, value: n });
      priceFields(v, depth + 1, out);
    }
  } else if (typeof node === "string") {
    const t = node.trim();
    // The Jarir shape: JSON held in a string, one parse deeper than a key scan.
    if (t.startsWith("{") || t.startsWith("[")) {
      try {
        priceFields(JSON.parse(t), depth + 1, out);
      } catch {
        /* not JSON after all */
      }
    }
  }
  return out;
}

/**
 * The regression fixture, in the exact shape Jarir serves. Pre-fix this quoted
 * 379 against a stated 349 and the invariant fires; post-fix it quotes 349.
 */
{
  const jarirRow = {
    value: "Logitech MX Master 3S Mouse, Bluetooth, Optical, Darkfield 200-8000 DPI, Pale Grey",
    data: {
      price: 379,
      url: "https://www.jarir.com/logitech-mx-mouse-588265.html",
      metadata: {
        brand: "Logitech",
        additionalDataToReturn: JSON.stringify({ GTM_final_price: 349, GTM_product_save: "30.000000" }),
      },
    },
  };
  const fields = priceFields(jarirRow);
  check(
    "the invariant sees the price hidden inside a stringified blob",
    fields.some((f) => f.key === "GTM_final_price" && f.value === 349),
    true,
  );
  const parsed = STORE_SCRAPE_CONFIG.jarir.jsonSearch!.extract({ response: { results: [jarirRow] } })[0];
  const lowest = Math.min(...fields.map((f) => f.value));
  check("jarir: we quote no more than the store's lowest stated price", Number(parsed?.price) <= lowest, true);
  check("…and the pre-fix value would have failed it", 379 <= lowest, false);
}
/** eXtra's `wasPrice` is higher, so a was-price must never trip the rule. */
{
  const row = { nameEn: "x", price: 75, wasPrice: 249, available: "true", productCode: "1" };
  const fields = priceFields(row);
  check("extra: a was-price does not trip the invariant", 75 <= Math.min(...fields.map((f) => f.value)), true);
}

/**
 * …and the same invariant over **every captured row of every JSON store**, so
 * it is checked against real payloads rather than only the fixture. Skipped
 * with a stated count when there are no captures, i.e. in CI — the fixtures
 * above are what fail there.
 */
{
  const violations: string[] = [];
  let scanned = 0;
  let files = 0;
  /**
   * Each raw row is extracted **on its own**, rather than pairing the parsed
   * list back to the payload by title.
   *
   * Pairing by title was the first attempt and it reported four violations
   * that were not real: eXtra returns the same `nameEn` twice at different
   * prices (`Samsung, 65 inch 4K Smart TV Frame` at 4,799 and 6,099), so the
   * lookup matched the dearer extracted row against the cheaper raw one. A
   * scanner whose false positives look exactly like the defect it hunts is
   * worse than no scanner — extracting one row at a time is exact.
   */
  const single: Record<string, (row: unknown) => unknown> = {
    jarir: (row) => ({ response: { results: [row] } }),
    extra: (row) => ({ response: { products: [row] } }),
  };
  try {
    for (const name of readdirSync("tmp/captures").filter((f) => f.endsWith(".json"))) {
      const store = (["jarir", "extra"] as const).find((s) => name.startsWith(s));
      if (!store) continue;
      const config = STORE_SCRAPE_CONFIG[store];
      if (!config.jsonSearch) continue;
      files += 1;
      const raw = JSON.parse(readFileSync(`tmp/captures/${name}`, "utf8"));
      const rows: unknown[] =
        store === "jarir"
          ? ((raw as { response?: { results?: unknown[] } }).response?.results ?? [])
          : ((raw as { response?: { products?: unknown[] } }).response?.products ?? []);
      for (const row of rows) {
        const [parsed] = config.jsonSearch.extract(single[store](row));
        if (!parsed || typeof parsed.price !== "number") continue;
        scanned += 1;
        const fields = priceFields(row);
        if (fields.length === 0) continue;
        const lowest = Math.min(...fields.map((f) => f.value));
        if (parsed.price > lowest + 0.001) {
          violations.push(`${name} quotes ${parsed.price} over ${lowest} — ${parsed.name.slice(0, 54)}`);
        }
      }
    }
  } catch {
    /* no captures — the fixtures above are the CI gate */
  }
  check(
    `price fidelity over ${scanned} real rows in ${files} JSON captures (${violations.slice(0, 2).join("; ") || "clean"})`,
    violations.length,
    0,
  );
}

// ---------------------------------------------------------------------------
// Naming the product in a compatibility clause is not naming the product
// ---------------------------------------------------------------------------
/**
 * The required token was checked against the whole title, so a listing that
 * names the product only in its *compatibility* clause satisfied it. noon's
 * `MACALLY Wireless Bluetooth Keyboard for Mac - Compatible Apple Keyboard or
 * MacBook Pro/Air` is a keyboard, and it answered queries for **seven**
 * different MacBooks and six iPads because `macbook` appears in the half of the
 * title listing what it plugs into.
 *
 * Measured: 58 accepted rows removed, **all 58 hand-classified wrong**, zero
 * correct cells lost. noon's wrong count went 81 -> 29.
 *
 * `looksLikeCompatibilityItem` cannot reach these, and widening it is the wrong
 * move: it reads the **head field** on purpose so that a genuine peripheral
 * naming a console after `for` stays a product. The Macally head is
 * `MACALLY Wireless Bluetooth Keyboard for Mac`, which names none of the
 * query's distinctive tokens on either side of its `for` — the damaging word
 * sits past the ` - ` delimiter, outside the head entirely.
 */
const MACALLY = "MACALLY Wireless Bluetooth Keyboard for Mac - Compatible Apple Keyboard or MacBook Pro/Air, iMac - Multi-Device";
check(
  "a keyboard is not a MacBook because it lists MacBooks",
  explainMatch('Apple MacBook Air 13" M2 8GB 256GB', MACALLY, { baseModel: "macbook" })?.split(":")[0],
  "base-model",
);
check(
  "…and the message says which of the two base-model failures it is",
  explainMatch('Apple MacBook Air 13" M2 8GB 256GB', MACALLY, { baseModel: "macbook" })?.includes("compatible with"),
  true,
);
/**
 * The safety cases, and the first is the one that looks most at risk: Apple's
 * own AirPods Max listing really does end `Bluetooth Headphones for iPhone`.
 * It passes because the requirement only has to be met *somewhere* before the
 * boundary, and `AirPods` is the first word.
 */
check(
  "Apple's own 'Headphones for iPhone' title still matches AirPods Max",
  explainMatch(
    "Apple AirPods Max (USB-C)",
    "AirPods Max Wireless Over-Ear Headphones, Pro-Level Active Noise Cancellation, USB-C Charging, Bluetooth Headphones for iPhone – Midnight",
    { baseModel: "airpods" },
  ),
  null,
);
check(
  "a DualSense named before the 'For' is still the controller",
  explainMatch(
    "Sony DualSense Wireless Controller",
    "Sony DualSense Wireless Controller, Wireless, For PlayStation 5",
    { baseModel: "dualsense" },
  ),
  null,
);
check(
  "a title with no compatibility boundary is untouched",
  explainMatch('Apple MacBook Air 13" M2 8GB 256GB', "Apple MacBook Air 13 inch M2 8GB 256GB Midnight", { baseModel: "macbook" }),
  null,
);
/** Bilingual, written with the English. «لجهاز» is the fused Arabic form. */
check(
  "an Arabic compatibility clause does not satisfy the requirement either",
  explainMatch("ابل ماك بوك اير 13 انش ام 2", "كيبورد لاسلكي لجهاز ماك بوك اير", { baseModel: "بوك" })?.includes("compatible with"),
  true,
);
check(
  "…and an Arabic listing naming it first still matches",
  explainMatch("ابل ماك بوك اير 13 انش ام 2", "ماك بوك اير 13 انش ام 2 ميدنايت", { baseModel: "بوك" }),
  null,
);

// ---------------------------------------------------------------------------
// The same words in a different order are not a contradiction
// ---------------------------------------------------------------------------
/**
 * `numberSlots` keys a number by the word beside it, so a store re-ordering the
 * same words moves it into a different slot. Every other notation defect in
 * this project produced *silence* when that happened. This one produces a false
 * **rejection**, because both sides key the same word with different values:
 *
 *   catalogue  Philips Airfryer 3000 Series 4.2L  ->  airfryer:3000  series:4
 *   eXtra      Philips 3000 Series Airfryer 4.2L  ->  philips:3000   airfryer:4
 */
check(
  "a re-ordered airfryer is still the same airfryer",
  explainMatch("Philips Airfryer 3000 Series 4.2L", "Philips 3000 Series Airfryer 4.2L"),
  null,
);
check(
  "…and a different capacity of it still conflicts",
  explainMatch("Philips Airfryer 3000 Series 4.2L", "Philips 3000 Series Airfryer 6.2L")?.split(":")[0],
  "generation",
);
/**
 * **Set equality, not subset — the whole safety argument.** These are the cases
 * a subset test would have silenced, and each is a defect this project already
 * paid for.
 */
check(
  "Series 10 46mm still does not answer Series 11 46mm",
  explainMatch("Apple Watch Series 11 46mm GPS", "Apple Watch Series 10 46mm GPS")?.split(":")[0],
  "generation",
);
// Rejected by `model-number`, which runs first — asserted as "still rejected"
// rather than by rule name, because which guard gets there first is not the
// requirement and pinning it would break on an unrelated reordering.
check(
  "a 75-inch TV still does not answer a 27-inch monitor",
  explainMatch('HP M27f 27" FHD Monitor', "75 Inch Neo QLED TV, QN70F, 4K, Mini LED") !== null,
  true,
);
check(
  "an iPhone 15 whose chip donates a 16 is still rejected",
  explainMatch("Apple iPhone 16 128GB", "Apple iPhone 15, 128 GB, Black, 5G, Apple A16") !== null,
  true,
);

// ---------------------------------------------------------------------------
// Jarir hides the price it charges one JSON.parse deep
// ---------------------------------------------------------------------------
/**
 * `price` is the pre-discount figure; `GTM_final_price`, inside the
 * `additionalDataToReturn` **string**, is what Jarir charges. Reading the
 * wrong one overstated 107 of 244 captured rows (43.9%), always upward — the
 * MX Master 3S at 379 against 349 charged, and one monitor at 1279 against
 * 699.
 *
 * The audit that concluded Jarir had one price field was right about the keys
 * and wrong about the payload: a field nested inside a JSON string cannot be
 * found by enumerating keys.
 */
const blob = (o: Record<string, unknown>) => JSON.stringify(o);
check(
  "the discounted price wins over the list price",
  finalPriceFromJarirBlob(blob({ GTM_final_price: 349, GTM_product_save: "30.000000" }), 379),
  349,
);
check(
  "an undiscounted row keeps its price",
  finalPriceFromJarirBlob(blob({ GTM_final_price: 599, GTM_product_save: "" }), 599),
  599,
);
/**
 * Both fallbacks, and they matter more than the happy path: this function's
 * failure mode is to quietly overstate a price, not to throw. Every one of
 * these returns the list price, which is what shipped before it existed.
 */
check("a missing blob falls back to the list price", finalPriceFromJarirBlob(undefined, 379), 379);
check("an empty blob falls back", finalPriceFromJarirBlob("", 379), 379);
check("an unparseable blob falls back", finalPriceFromJarirBlob("{not json", 379), 379);
check("a blob without the field falls back", finalPriceFromJarirBlob(blob({ GTM_sku: "1" }), 379), 379);
check("a non-numeric final price falls back", finalPriceFromJarirBlob(blob({ GTM_final_price: "349" }), 379), 379);
/**
 * A "discount" dearer than the list price, or zero, or negative, means the
 * field is not what we think it is — never a price to show. Jarir raising a
 * price between two payload fields must not become a markup we invented.
 */
check("a dearer final price falls back", finalPriceFromJarirBlob(blob({ GTM_final_price: 999 }), 379), 379);
check("a zero final price falls back", finalPriceFromJarirBlob(blob({ GTM_final_price: 0 }), 379), 379);
check("a negative final price falls back", finalPriceFromJarirBlob(blob({ GTM_final_price: -5 }), 379), 379);
/** End to end, through the store's own extractor, including the was-price. */
{
  const row = {
    value: "Logitech MX Master 3S Mouse, Bluetooth, Optical, Darkfield 200-8000 DPI, Pale Grey",
    data: {
      price: 379,
      url: "https://www.jarir.com/logitech-mx-mouse-588265.html",
      metadata: { brand: "Logitech", additionalDataToReturn: blob({ GTM_final_price: 349, GTM_product_save: "30.000000" }) },
    },
  };
  const out = STORE_SCRAPE_CONFIG.jarir.jsonSearch!.extract({ response: { results: [row] } });
  check("extractor reports the charged price", out[0]?.price, 349);
  check("…and the list price becomes the struck was-price", out[0]?.wasPrice, 379);
  const plain = STORE_SCRAPE_CONFIG.jarir.jsonSearch!.extract({
    response: { results: [{ ...row, data: { ...row.data, metadata: { brand: "Logitech", additionalDataToReturn: blob({ GTM_final_price: 379, GTM_product_save: "" }) } } }] },
  });
  check("an undiscounted row carries no was-price", plain[0]?.wasPrice, undefined);
}

// ---------------------------------------------------------------------------
// A title that leads with its screen size
// ---------------------------------------------------------------------------
/**
 * `numberSlots` looped from index 1, because two of its three qualifier rules
 * read the word *before* the number. The first rule does not — a unit
 * following the number names it — so starting at 1 made that branch
 * unreachable at index 0, and a title leading with its size stated no size.
 *
 * amazon writes televisions exactly that way. `75 Inch QLED TV, Q60D, …` keyed
 * `q:60` and `qa:75` and **no `inch` at all**, so a 75-inch set answered a
 * 55-inch query with every other rule correctly agreeing — the model code
 * really does match, because it really is a Q60D.
 */
check("a leading size is slotted", [...(numberSlots(tokenizeForMatch("75 Inch QLED TV")).get("inch") ?? [])].join(), "75");
check(
  "a 75-inch Q60D does not answer a 55-inch Q60D query",
  explainMatch('Samsung 55" QLED 4K Q60D', "75 Inch QLED TV, Q60D, 4K, 100% Color Volume with Quantum Dot")?.split(":")[0],
  "generation",
);
check(
  "…and the same title at the right size still matches",
  explainMatch('Samsung 55" QLED 4K Q60D', "55 Inch QLED TV, Q60D, 4K, 100% Color Volume with Quantum Dot"),
  null,
);
/**
 * Index 0 must reach **rule 1 only**. `previous` is undefined there, so rules 2
 * and 3 have nothing to key on and must fall through rather than invent a
 * slot — a leading number with no unit after it qualifies nothing, exactly as
 * a trailing one does.
 */
check("a leading number with no unit after it slots nothing", numberSlots(tokenizeForMatch("16 Pro Max")).size, 0);
check("a leading year is still not a generation", numberSlots(tokenizeForMatch("2024 iPad mini")).size, 0);
/**
 * The safety argument is one-directional and worth pinning as a fact rather
 * than a claim: **no catalogue name leads with a number**, so this can only
 * ever add a slot to the listing side — it can reject more, never accept more.
 */
check(
  "no catalogue name leads with a number a unit follows",
  PRODUCTS.filter((p) => {
    const t = tokenizeForMatch(p.name);
    return t.length > 1 && /^\d+$/.test(t[0]) && SLOT_UNITS.has(t[1]);
  }).length,
  0,
);

// ---------------------------------------------------------------------------
// The panel line, once brand and size have agreed
// ---------------------------------------------------------------------------
/**
 * A `Samsung 55" QLED 4K Q60D` query took its price from **Neo QLED** rows on
 * four separate stores. Every other rule is correctly silent: the brand field
 * says Samsung on all of them, the size is 55 on all of them, and `modelCodes`
 * compares only codes sharing digits, so `q:60:d` against `qn:85:f` says
 * nothing. Measured at 7 wrong rows removed, 0 correct cells lost.
 */
const Q60D = 'Samsung 55" QLED 4K Q60D';
check(
  "Neo QLED does not answer a plain QLED query",
  explainMatch(Q60D, "55 Inch Neo QLED 4K TV, QN1EH, Quantum Mini LED, HDR 10+")?.split(":")[0],
  "panel",
);
check(
  "…and the reverse, because Neo is a family and not a modifier",
  explainMatch('Samsung 65" Neo QLED 4K QN90D', "65 Inch QLED TV, Q60D, 4K, Quantum Dot")?.split(":")[0],
  "panel",
);
check(
  "a QNED does not answer an OLED query",
  explainMatch('LG 65" OLED evo G4 4K', "LG, 65 inch , QNED evo, 4K Smart TV, AI, 144 Hz VRR")?.split(":")[0],
  "panel",
);
check("a plain QLED still answers its own listing", explainMatch(Q60D, "55 Inch QLED TV, Q60D, 4K, Quantum Dot"), null);
/**
 * Absence is silence, on the side that matters: a store is free to sell a
 * television without naming the panel, and rejecting that manufactures empty
 * cells across the category.
 */
check(
  "a listing naming no panel says nothing",
  explainMatch(Q60D, "Samsung 55 Inch Smart TV, 4K, Tizen, QA55Q60DAUXSA"),
  null,
);
/**
 * The read is from the **whole title, not the identity prefix** — the reverse
 * of every other exclusion rule, and forced by eXtra's comma-first format:
 * `identityPrefix` cuts `LG, 65 inch , QNED evo, …` down to "LG", so an
 * identity-scoped rule sees no panel at all on the store that produced two of
 * the seven catches.
 */
check(
  "eXtra's comma-first format still yields a panel",
  explainMatch('LG 65" OLED evo C4 4K', "LG, 65 inch , QNED evo, 4K Smart TV, AI, 144 Hz VRR")?.split(":")[0],
  "panel",
);
/**
 * `uled` folds to `qled`, and this is the calibration that cost six accepted
 * rows before it was made. eXtra writes Hisense's ULED sets as plain "QLED" —
 * `uled` is in 2 catalogue names and **0 of 1,189 captured titles**. The six
 * rows reduce to two distinct hand-classified titles, both `accept`.
 */
check(
  "eXtra's QLED spelling of a ULED set still matches",
  explainMatch('Hisense 65" ULED U8N 4K', "Hisense, 65 inch, QLED 4K Smart TV,144Hz ,8 Years OS update AI"),
  null,
);
check(
  "…and an OLED does not answer that same ULED query",
  explainMatch('Hisense 65" ULED U8N 4K', "Hisense, 65 inch, OLED 4K Smart TV, 144Hz")?.split(":")[0],
  "panel",
);
/**
 * **The tokenisation round-trip.** `tokenizeForMatch` splits on digit/letter
 * boundaries only, so eXtra's one-word `NeoQLED` arrives as the single token
 * `neoqled` and matches neither `neo` nor `qled`. That is the shape `5g`, `4g`
 * and `i5` are recorded under — an entry that reads as a working rule and has
 * never once fired.
 *
 * Asserted directly rather than trusted, because the failure is invisible: the
 * rule stays silent and a Neo QLED goes on answering a QLED query.
 */
check("NeoQLED really does tokenise to one word", tokenizeForMatch("NeoQLED").join("|"), "neoqled");
check(
  "…and the fusion list decomposes it anyway",
  explainMatch(Q60D, "Samsung, 55 inch, 4K Smart, NeoQLED, 120 Hz DLG, support AI")?.split(":")[0],
  "panel",
);
/**
 * Why the fusion is an explicit list and not a substring test. All three of
 * these contain a panel word and none of them is one; `amoled` is the sharpest,
 * being in two catalogue names, where reading it as OLED would have a phone's
 * display answer a television query.
 */
for (const trap of ["neodymium", "neon", "amoled"]) {
  check(`${trap} is not a panel word`, panelFamilies([trap]).size, 0);
}
check("neoqled is", [...panelFamilies(["neoqled"])].join(), "neo-qled");
/**
 * Bilingual, in the same commit and written before the English passed. Every
 * English-only vocabulary addition in this project has shipped green on an
 * all-English suite and failed in the language amazon.sa actually serves.
 */
check(
  "an Arabic Neo QLED does not answer an Arabic QLED query",
  explainMatch("سامسونج تلفزيون 55 بوصة كيوليد", "سامسونج تلفزيون 55 بوصة نيو كيوليد")?.split(":")[0],
  "panel",
);
check(
  "an Arabic OLED does not answer an Arabic QLED query",
  explainMatch("سامسونج تلفزيون 55 بوصة كيوليد", "سامسونج تلفزيون 55 بوصة اوليد")?.split(":")[0],
  "panel",
);
check(
  "…and an Arabic QLED still matches its own listing",
  explainMatch("سامسونج تلفزيون 55 بوصة كيوليد", "سامسونج تلفزيون 55 بوصة كيوليد"),
  null,
);
check(
  "the Arabic ULED spelling folds to QLED too",
  explainMatch("هايسنس تلفزيون 65 بوصة يوليد", "هايسنس تلفزيون 65 بوصة كيوليد"),
  null,
);
check("Arabic «نيو كيوليد» yields the Neo family", [...panelFamilies(["نيو", "كيوليد"])].join(), "neo-qled");
/**
 * `qned` has no Arabic form and cannot have one — the catalogue writes it
 * «كيو ان اي دي», four tokens against a one-token key. Pinned so the gap is a
 * recorded limitation rather than something a later reader quietly "fixes"
 * with a wrong spelling. It costs a rejection that should have fired, never a
 * wrong one.
 */
check("an Arabic QNED listing states no panel", panelFamilies(tokenizeForMatch("كيو ان اي دي")).size, 0);

// ---------------------------------------------------------------------------
// A store's own house label is not a manufacturer
// ---------------------------------------------------------------------------
/**
 * eXtra's brand facet enumerates `IN HOUSE` alongside its nine real makers. It
 * is the store's own label, not a maker, and it is the marketplace hazard
 * recorded for noon's seller shop names wearing different clothes — with one
 * difference that makes it worse: noon publishes `store_name` separately, so
 * the two can be told apart, while a house label arrives in the *same* field as
 * `SAMSUNG` and looks exactly like a manufacturer.
 *
 * It appears on **no captured row**, so this is a latent hazard rather than a
 * defect, and the assertions below are in two halves accordingly.
 *
 * **Half one: the behaviour.** A house label states nothing today, and for a
 * principled reason rather than by luck — `IN HOUSE` yields no `BRAND_TOKENS`
 * member, and the field rule is known-against-known only. That is the same
 * silence `Zosvoses` gets two blocks up. Pinned so the day someone adds a word
 * like `house` to `BRAND_TOKENS`, this goes red instead of a house label
 * starting to reject genuine Samsung rows.
 */
const HOUSE_LABELS: Partial<Record<string, string[]>> = {
  /** From eXtra's own `brandEn_uFilter` facet. */
  extra: ["IN HOUSE"],
  /**
   * The other three are empty because they were **looked for and not found**,
   * not because nobody checked. noon's hazard is the seller's shop name
   * (`Raxoom`, `BURAQ`), which is a different field and already measured;
   * jarir publishes no seller field at all; and amazon's own name is a
   * *genuine* manufacturer in this catalogue — see the Echo pin below.
   */
  amazon: [],
  jarir: [],
  noon: [],
};
for (const [store, labels] of Object.entries(HOUSE_LABELS)) {
  for (const label of labels ?? []) {
    check(
      `${store}'s "${label}" does not reject a genuine row`,
      explainMatch('Samsung 55" QLED 4K Q60D', "55 Inch QLED TV, Q60D, 4K, Quantum Dot", { statedBrand: label }),
      null,
    );
    check(
      `${store}'s "${label}" does not confirm a brand either`,
      scoreMatch('Samsung 55" QLED 4K Q60D', "55 Inch QLED TV, Q60D, 4K, Quantum Dot", { statedBrand: label })
        .unstated.includes("brand"),
      true,
    );
  }
}
/**
 * The reason the list cannot simply be "the store's own name": amazon sells
 * Echo, Fire TV and Fire HD, and the catalogue carries four of them under the
 * brand `Amazon`. Its byline field says `Amazon` on exactly those rows and is
 * telling the truth. Blanket-blocking a store's own name would empty them.
 */
check(
  "amazon's own name is a real manufacturer here, not a house label",
  explainMatch("Amazon Echo Show 8", "Echo Show 8 (2nd Gen) Smart Display with Alexa", { statedBrand: "Amazon" }),
  null,
);
check(
  "…and it still confirms the brand",
  scoreMatch("Amazon Echo Show 8", "Echo Show 8 (2nd Gen) Smart Display with Alexa", { statedBrand: "Amazon" })
    .unstated.includes("brand"),
  false,
);
/**
 * **Half two: the tripwire.** The assertion the hazard actually needs is not
 * about the matcher at all — it is "has a house label started appearing in a
 * manufacturer field". `real-corpus-titles.tsv` carries the brand field in
 * column 4 and is committed, so this runs in CI where `tmp/captures` does not
 * exist.
 *
 * It lags by exactly one regeneration of that file, which is the same lag the
 * real-corpus gate already has and the reason it is a tripwire rather than a
 * guard: it fires when a human next refreshes the evidence, and a human is who
 * has to decide what the label means.
 */
const houseInEvidence: string[] = [];
try {
  const rows = readFileSync("scripts/real-corpus-titles.tsv", "utf8").split(/\r?\n/);
  for (const line of rows) {
    if (!line.trim() || line.startsWith("#")) continue;
    const [store, capture, , brand] = line.split("\t");
    if (!brand) continue;
    if ((HOUSE_LABELS[store] ?? []).some((l) => normalize(l) === normalize(brand))) {
      houseInEvidence.push(`${capture}: ${brand}`);
    }
  }
} catch {
  houseInEvidence.push("real-corpus-titles.tsv unreadable — the tripwire measured nothing");
}
check(
  `no house label in any captured brand field (found ${houseInEvidence.length}: ${houseInEvidence.slice(0, 3).join(", ") || "none"})`,
  houseInEvidence.length,
  0,
);

/**
 * An agreeing field confirms the brand without the `BRAND_EXCLUSIVE_TOKENS`
 * inference — which is the rule that read `qled` as evidence of Samsung.
 */
check(
  "an agreeing field confirms brand on a title that names none",
  scoreMatch('Samsung 55" QLED 4K Q60D', "55 Inch QLED TV, Q60D, 4K, Quantum Dot", { statedBrand: "Samsung" })
    .unstated.includes("brand"),
  false,
);


/** noon publishes brand and seller as two separate fields; only one is read. */
check(
  "noon's brand comes off the flight payload, not the seller",
  extractNoonProducts(
    'data-qa="plp-product-box"<a href="/saudi-en/N70270628V/p/">' +
      '<div data-qa="plp-product-box-name" title="55-Inch QLED 4K TV QA55QEF1AUXSA"></div>' +
      '<div data-qa="plp-product-box-price"><strong class="_amount_1o2w0_59">1749</strong></div>' +
      'sku:"N70270628V",sku_config:"N70270628V",brand:"Samsung",name:"x",store_name:"Raxoom Store"',
  )[0]?.brand,
  "Samsung",
);
check(
  "noon's brand:null is absence, not a value",
  extractNoonProducts(
    'data-qa="plp-product-box"<a href="/saudi-en/N53419040A/p/">' +
      '<div data-qa="plp-product-box-name" title="HyperX Cloud III Wired"></div>' +
      '<div data-qa="plp-product-box-price"><strong class="_amount_1o2w0_59">349</strong></div>' +
      'sku:"N53419040A",sku_config:"N53419040A",brand:null,name:"x"',
  )[0]?.brand,
  undefined,
);

// ---------------------------------------------------------------------------
// The TSVs the gates read must be LF, and this is the check that says so
// ---------------------------------------------------------------------------
/**
 * `core.autocrlf=true` is set globally on the machine this repo is developed
 * on, so every text file checked out grows CRLF endings — and a loader
 * splitting on `"\n"` then leaves a trailing `\r` on the **last column of every
 * line**.
 *
 * Whether that breaks a gate is pure luck. `check-product-baseline.tsv` has two
 * columns, so every key became `<id>|sibling\r`, nothing matched, and the gate
 * reported `KNOWN=0 NEW=626 FIXED=605`: it had stopped comparing anything at
 * all while still exiting non-zero, which reads as noise rather than as a
 * broken gate. `real-corpus-truth.tsv` survived the identical treatment only
 * because its verdict is column 4 of 5 and a free-text note absorbed the `\r`.
 *
 * Both ends are now fixed — `.gitattributes` pins `*.tsv` to LF, and every
 * loader splits on `/\r?\n/`. Neither is self-announcing, so this asserts the
 * outcome directly: split the way the *broken* loaders did, deliberately, and
 * require that no field comes back carrying a carriage return.
 *
 * It covers a stale working tree as well as a hand-edit, which is what it
 * caught when it was written: two files were still CRLF on disk while the
 * attribute claimed LF, because they had not been checked out since the
 * attribute landed. That is invisible to `git status`, which normalises on
 * read.
 */
const crlfFiles: string[] = [];
for (const name of readdirSync("scripts").filter((f) => f.endsWith(".tsv"))) {
  // The naive split, on purpose: this is the failure being asserted against.
  const lines = readFileSync(`scripts/${name}`, "utf8").split("\n");
  const dirty = lines.filter((line) => line.includes("\r")).length;
  if (dirty > 0) crlfFiles.push(`${name} (${dirty}/${lines.length} lines)`);
}
check(
  `every scripts/*.tsv is LF, so the last column is not \\r-tainted (${crlfFiles.join(", ") || "all clean"})`,
  crlfFiles.length,
  0,
);

// --- the product tile stays legible at every hue ---------------------------
/**
 * `productImage` paints a per-brand hue, so its contrast is a property of the
 * whole colour wheel rather than of any one product — and it fails at one end
 * of that wheel first. The previous tile put white initials on a mid-tone fill,
 * which measures 4.4:1 at blue and **2.07:1 at yellow**: legible everywhere a
 * developer happens to look, mushy for Nikon and Ferrari-orange brands. That is
 * the same shape as every other defect in this file — correct for the case it
 * was written against, silent for the rest.
 *
 * Sampled every degree, so the yellow corner cannot be stepped over.
 */
{
  const srgb = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luminance = (h: number, s: number, l: number) => {
    const sat = s / 100;
    const light = l / 100;
    const a = sat * Math.min(light, 1 - light);
    const channel = (n: number) => {
      const k = (n + h / 30) % 12;
      return light - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
    };
    return 0.2126 * srgb(channel(0)) + 0.7152 * srgb(channel(8)) + 0.0722 * srgb(channel(4));
  };
  const contrast = (a: number, b: number) =>
    (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

  const [lowBg, highBg] = TILE_BANDS.bgLightness;
  let worst = Infinity;
  let worstHue = -1;
  for (let hue = 0; hue < 360; hue += 1) {
    const ink = luminance(hue, TILE_BANDS.ink.saturation, TILE_BANDS.ink.lightness);
    for (let l = lowBg; l <= highBg; l += 1) {
      const ratio = contrast(luminance(hue, TILE_BANDS.bgSaturation, l), ink);
      if (ratio < worst) {
        worst = ratio;
        worstHue = hue;
      }
    }
  }

  check(
    `product tile initials clear ${TILE_BANDS.minInkContrast}:1 at every hue ` +
      `(worst ${worst.toFixed(2)}:1 at hue ${worstHue})`,
    worst >= TILE_BANDS.minInkContrast,
    true,
  );
}

console.log(`
${pass} passed, ${fail} failed`);

process.exit(fail > 0 ? 1 : 0);
