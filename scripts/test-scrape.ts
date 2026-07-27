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
import { parsePrice, detectCurrency } from "../src/lib/scrape/parsePrice.ts";
import { evaluateRobots } from "../src/lib/scrape/robots.ts";
import { explainMatch, isPlausibleMatch, looksBlocked, parseSearchHtml, pickFromCandidates } from "../src/lib/scrape/priceFetcher.ts";
import { extractNoonProducts } from "../src/lib/scrape/noonExtract.ts";
import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import { findProductsInJson, readEmbeddedJson } from "../src/lib/scrape/embeddedJson.ts";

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
  check(
    "M3 does not answer M4",
    explainMatch('Apple MacBook Air 13" M4 16GB 256GB', "Apple MacBook Air Laptop, 13.6\", M3, 16 GB RAM, 256 GB SSD") !== null,
    true,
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
    explainMatch('Apple MacBook Air 13" M3 8GB 256GB', "Apple iPad Air 13-inch with M3 chip", false) !== null,
    true,
  );
  check(
    "...and the rejection names the line, not the capacity",
    /^product-line/.test(
      explainMatch('Apple MacBook Air 13" M3 8GB 256GB', "Apple iPad Air 13-inch with M3 chip", false) ?? "",
    ),
    true,
  );
  check(
    "the reverse also holds: an iPad query returns no MacBook",
    /^product-line/.test(
      explainMatch("Apple iPad Air 13 M3 256GB", "Apple MacBook Air 13-inch M3 256GB", false) ?? "",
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

console.log(`
${pass} passed, ${fail} failed`);

process.exit(fail > 0 ? 1 : 0);
