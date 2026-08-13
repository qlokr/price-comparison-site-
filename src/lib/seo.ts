import { CATEGORY_LABELS, isCategory } from "./products";
import type { Category } from "./types";

/**
 * Everything the crawlers read, in one place.
 *
 * Three things lived nowhere before this file: the site's own absolute URL,
 * the keyword vocabulary, and the structured data. The first is the one that
 * silently breaks the other two — without `metadataBase` Next emits `og:image`
 * and `canonical` as *relative* paths, which every crawler and every chat
 * preview resolves against its own origin, i.e. not ours.
 */

/**
 * The origin every absolute URL is built from.
 *
 * Order matters: an explicit value wins, then Vercel's own injected host (so a
 * preview deployment canonicalises to itself rather than to production), then
 * localhost so `next build` does not fail on a machine with no env at all.
 *
 * `NEXT_PUBLIC_` because `opengraph-image` and the JSON-LD blocks are rendered
 * in places that reach the browser bundle; a bare `SITE_URL` would be
 * `undefined` there and produce exactly the relative-URL bug above.
 */
export const SITE_URL = (
  process.env.NEXT_PUBLIC_SITE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : "") ||
  "http://localhost:3000"
).replace(/\/$/, "");

export const SITE_NAME_AR = "مقارن";
export const SITE_NAME_EN = "MQARIN";

/**
 * The names a shopper types when looking for *this site* rather than for the
 * category, in both languages.
 *
 * «قارِن» on its own is an ordinary Arabic verb and "Qarin" is a person's
 * name, so a bare brand query reaches everything except us. The variants that
 * have a chance of ranking are the ones carrying the *idea* — «موقع مقارنة
 * أسعار», "Qarin price comparison" — which is also why the diacritic-free
 * «قارن» is listed beside the diacritic'd form: a crawler folds neither, and
 * nobody types the kasra.
 *
 * These go into `alternateName` (schema.org takes an array) as well as the
 * keyword tag, because a name is a stronger signal to a crawler than a keyword
 * is.
 */
export const SITE_NAME_ALIASES = [
  SITE_NAME_EN,
  "مقارن",
  "موقع مقارن",
  "مقارن الأسعار",
  "موقع مقارنة الأسعار",
  "مقارنة الأسعار السعودية",
  "Qarin price comparison",
  "Qarin KSA",
  "Saudi price comparison site",
  "مقارنة اسعار المتاجر",
  "مقارنة اسعار السعودية",
  "مقارنة اسعار السعودية اون لاين",
  "مقارنة اسعار السعودية اونلاين",
  "قارن",
  "قارِن",

  
  "mqarin",
  "mqaren",
  "mqaran",
  "moqarin",
  "moqaren",
  "muqarin",
  "muqaren",
  "mokaren",
  "mokarin",
  "mqarin.com",
  "mqarin ksa",
  "mqarin saudi",
  "mqarin price comparison",
  "MQARIN مقارن",

 
  "مقارنه اسعار",
  "مقارنه الاسعار",
  "مقارن اسعار",
  "مقارن الاسعار",
  "موقع مقارنه اسعار",
  "مقارنة اسعار",
];


export const KEYWORDS_AR = [
  "مقارنة أسعار",
  "أفضل سعر",
  "أرخص منتج",
  "قارن الأسعار",
  "عروض وتخفيضات",
  "مقارنة الأسعار في السعودية",
  "أسعار أمازون السعودية",
  "أسعار جرير",
  "أسعار نون",
  "أسعار إكسترا",
  "كوبونات وخصومات",
  "موقع مقارنة أسعار",
  "مقارنة أسعار الجوالات",
  "مقارنة أسعار اللابتوبات",
  "أين أشتري بأرخص سعر",
  "أسعار علي إكسبريس بالريال",
  "مقارنة اسعار المتاجر",
  "اسعار امازون و نون",
  "مقارنة اسعار السعودية اون لاين",
  "مقارنة اسعار السعودية اونلاين",
  "مقارن",
];

export const KEYWORDS_EN = [
  "price comparison",
  "best deals",
  "compare products",
  "lowest price",
  "affiliate offers",
  "price comparison Saudi Arabia",
  "compare prices KSA",
  "Amazon.sa vs Jarir vs noon",
  "SAR price tracker",
  "price comparison site",
  "compare phone prices Saudi Arabia",
  "compare laptop prices KSA",
  "cheapest price in Saudi Arabia",
  "online shopping deals Saudi Arabia",
];

export const KEYWORDS = [...KEYWORDS_AR, ...KEYWORDS_EN, ...SITE_NAME_ALIASES];


export function categoryLanding(
  query: string,
  params: Record<string, string | string[] | undefined>,
): Category | null {
  const read = (value: string | string[] | undefined) =>
    (Array.isArray(value) ? value[0] : value) ?? "";

  const category = read(params.category);
  if (!isCategory(category)) return null;
  if (query !== CATEGORY_LABELS[category].ar) return null;
  if (read(params.brands) || read(params.min) || read(params.max)) return null;

  const page = read(params.page);
  if (page !== "" && page !== "1") return null;

  return category;
}

/** The publisher, referenced by `@id` from every other block instead of repeated. */
export const organizationLd = {
  "@type": "Organization",
  "@id": `${SITE_URL}/#organization`,
  name: SITE_NAME_AR,
  alternateName: SITE_NAME_ALIASES,
  url: SITE_URL,
  logo: `${SITE_URL}/icon.svg`,
};

/**
 * The site itself, plus the search box Google may render under the result.
 *
 * `SearchAction` points at `/results/{query}` — the real route, so a crawler
 * following it lands on the same page a shopper does. The old `/search?q=`
 * still 308s there, but a permanent redirect in a machine-readable contract is
 * a wasted hop.
 */
export const websiteLd = {
  "@context": "https://schema.org",
  "@graph": [
    organizationLd,
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      url: SITE_URL,
      name: SITE_NAME_AR,
      alternateName: SITE_NAME_ALIASES,
      inLanguage: ["ar-SA", "en"],
      publisher: { "@id": `${SITE_URL}/#organization` },
      potentialAction: {
        "@type": "SearchAction",
        target: {
          "@type": "EntryPoint",
          urlTemplate: `${SITE_URL}/results/{search_term_string}`,
        },
        "query-input": "required name=search_term_string",
      },
    },
  ],
};
