import { CATEGORY_LABELS, PRODUCTS } from "./products";
import type { Category, FacetOption, Product, SearchFilters } from "./types";

/**
 * Search logic. Two rules matter more than the scoring itself:
 *
 *  1. AND semantics — every query token must hit, so "iPhone 16" cannot pull in
 *     an unrelated Samsung just because it matched one word.
 *  2. No mixing — accessories never answer a device query, and a precise
 *     product query is confined to the category it clearly identified.
 */

const ARABIC_DIACRITICS = /[ؐ-ًؚ-ٰٟۖ-ۭ]/g;
const TATWEEL = /ـ/g;

/**
 * Lowercases, strips punctuation and folds Arabic letter variants so "أيفون",
 * "ايفون" and "إيفون" all collapse to one form, alongside Arabic-Indic digits.
 */
export function normalize(value: string): string {
  return value
    .toLowerCase()
    .replace(ARABIC_DIACRITICS, "")
    .replace(TATWEEL, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function tokenize(value: string): string[] {
  return normalize(value).split(" ").filter(Boolean);
}

/**
 * Words that mean "I am shopping for an accessory". Only a query containing one
 * of these can reach the accessory family at all.
 */
export const ACCESSORY_TERMS = new Set(
  [
    "جراب", "جرابات", "كفر", "كفرات", "حافظه", "غطاء", "case", "cover", "sleeve",
    /**
     * `folio` is a case, and it is the *head* word of the one shape `case` and
     * `cover` miss: `Apple Magic Keyboard **Folio**: iPad Keyboard for iPad
     * (A16 and 10th Generation), Detachable…`. Everything that would give it
     * away — the `for`, the word `cover` — sits past the colon, outside the
     * head field `looksLikeCompatibilityItem` reads and outside
     * `identityPrefix`, so an Apple accessory at 1,139 SAR answered a query for
     * the 1,599 SAR iPad itself. Price sanity cannot reach it either at 0.71×.
     *
     * It was `modelSuffixes` rejecting this by accident, on the `10th`, until
     * the ordinal rule stopped reading generations as model suffixes.
     * «فوليو» alongside it as usual, though Arabic listings normally write
     * «جراب», which is already here.
     */
    "folio", "فوليو",
    /**
     * Camera accessories, which the catalogue does not stock and so had nothing
     * naming them. noon answers `Fujifilm X100VI` with `SmallRig X100VI X100V
     * **Handgrip** L-Shape Grip` and `Square Metal Camera Lens **Hood** … for
     * X100VI` — both name the body verbatim, neither is a camera. They were
     * being rejected only because the product required the word `compact`,
     * which its own genuine listing does not carry either.
     */
    "grip", "handgrip", "مقبض", "hood", "حاجب",
    "واقي", "حمايه", "protector", "شاشه لاصقه", "لاصقه",
    "شاحن", "شواحن", "charger", "adapter", "محول", "ادابتر",
    "كيبل", "كابل", "كوابل", "cable", "وصله", "سلك",
    "باور", "بانك", "powerbank", "بطاريه",
    "حامل", "ستاند", "stand", "مسند", "قاعده",
    "حقيبه", "شنطه", "backpack", "bag",
    "موزع", "هاب", "hub", "دوك", "docking",
    "قلم", "pencil", "pen",
    "تتبع", "متعقب", "airtag", "tag",
    "باد", "mousepad", "اكسسوار", "اكسسوارات", "accessory", "accessories",
    /**
     * Spare-parts vocabulary. Amazon answered `Dyson V15 Detect Absolute
     * Vacuum` — a 3,199 SAR machine — with
     * `Attachments Kit for Dyson Vacuum GEN5 G5 V15 V11 V10 V8 V7 …` at
     * **89 SAR**. It names no case, no charger and no cable, so none of the
     * words above caught it; what it is, is a bag of spare parts.
     *
     * `remote` is the same shape one category over: noon answered
     * `Amazon Fire TV Stick 4K Max` with
     * `Replacement Voice Remote Control for Fire Smart TV Stick 4K`.
     */
    "kit", "طقم", "attachment", "attachments", "ملحق", "ملحقات",
    "bundle", "remote", "ريموت", "replacement", "بديل", "spare", "قطع غيار",
  ].map((term) => normalize(term)),
);

/**
 * English device words that appear in an accessory's `fits` list, mapped to how
 * a shopper would type them in Arabic. Only used when the query already asks
 * for an accessory, so this can never leak accessories into a device search.
 */
export const FITS_ALIASES: Record<string, string> = {
  iphone: "ايفون",
  ipad: "ايباد",
  macbook: "ماك بوك",
  airpods: "ايربودز",
  watch: "ساعه",
  galaxy: "جالكسي",
  samsung: "سامسونج",
  redmi: "ريدمي",
  poco: "بوكو",
  playstation: "بلايستيشن",
  xbox: "اكس بوكس",
  surface: "سيرفس",
  apple: "ابل",
};

/**
 * Query-side synonyms. Specs are written in English ("Bluetooth 5.3") but
 * shoppers type Arabic ("بلوتوث"), so each token also tries its counterparts
 * before being counted as a miss.
 */
export const SYNONYMS: Record<string, string[]> = {
  بلوتوث: ["bluetooth"],
  bluetooth: ["بلوتوث"],
  لاسلكي: ["wireless", "bluetooth", "لاسلكيه"],
  wireless: ["لاسلكي"],
  سلكي: ["wired", "usb"],
  العاب: ["gaming", "game"],
  gaming: ["العاب"],
  كمبيوتر: ["pc", "حاسب", "حاسوب"],
  حاسوب: ["pc", "كمبيوتر"],
  جوال: ["هاتف", "phone", "موبايل"],
  موبايل: ["هاتف", "جوال", "phone"],
  هاتف: ["جوال", "phone", "موبايل"],
  ذاكره: ["memory", "ram", "تخزين"],
  تخزين: ["storage", "ذاكره"],
  شاشه: ["display", "screen", "monitor"],
  كاميرا: ["camera"],
  camera: ["كاميرا"],
  بوصه: ["inch", "انش"],
  انش: ["inch", "بوصه"],
  رام: ["ram", "memory"],
  معالج: ["cpu", "processor"],
  نقال: ["محمول", "portable"],
  محمول: ["portable", "نقال"],
};

interface Haystack {
  name: string;
  nameAr: string;
  brand: string;
  model: string;
  type: string;
  keywords: string;
  /** Technical specs — matched at the weakest tier. */
  specs: string;
  /** Everything above joined — the fallback substring index. */
  blob: string;
  /** Compatibility text, indexed only for accessory-intent queries. */
  fits: string;
}

const INDEX = new WeakMap<Product, Haystack>();

function haystack(product: Product): Haystack {
  let entry = INDEX.get(product);
  if (entry) return entry;

  const name = normalize(product.name);
  const nameAr = normalize(product.nameAr);
  const brand = normalize(product.brand);
  const model = normalize(product.model ?? "");
  const type = normalize(product.type);
  const keywords = normalize(product.keywords.join(" "));
  const categoryLabel = normalize(
    `${CATEGORY_LABELS[product.category].ar} ${CATEGORY_LABELS[product.category].en} ${product.category}`,
  );

  const fitsRaw = normalize((product.fits ?? []).join(" "));
  const fitsAliased = fitsRaw
    .split(" ")
    .map((word) => FITS_ALIASES[word] ?? "")
    .filter(Boolean)
    .join(" ");

  const specs = normalize(Object.values(product.specs).filter(Boolean).join(" "));

  entry = {
    name,
    nameAr,
    brand,
    model,
    type,
    keywords,
    specs,
    // Specs are deliberately NOT in the blob. The blob is matched by substring,
    // and a spec like "Apple A16 Bionic" would then make an iPhone 15 answer a
    // search for "iPhone 16". Specs are reachable only through the whole-word
    // tier in `scoreToken`, which is enough for "بلوتوث" → "Bluetooth 5.3".
    blob: [name, nameAr, brand, model, type, keywords, categoryLabel].join(" "),
    fits: `${fitsRaw} ${fitsAliased}`.trim(),
  };
  INDEX.set(product, entry);
  return entry;
}

/** Whole-word containment, so "pro" does not match "processor". */
function hasWord(text: string, token: string): boolean {
  if (!text) return false;
  return (
    text === token ||
    text.startsWith(`${token} `) ||
    text.endsWith(` ${token}`) ||
    text.includes(` ${token} `)
  );
}

/** A phrase match on the product name is the strongest signal we have. */
const STRONG_MATCH_BONUS = 40;

/**
 * Scores one token against one product, best field first. Returns 0 when the
 * token (and every synonym of it) misses entirely.
 */
function scoreToken(hay: Haystack, token: string, includeFits: boolean): number {
  const variants = [token, ...(SYNONYMS[token] ?? [])];

  for (const variant of variants) {
    const exact = variant === token;
    // Synonym hits score slightly lower than the word the shopper actually typed.
    if (hasWord(hay.name, variant) || hasWord(hay.nameAr, variant)) return exact ? 12 : 8;
    if (hasWord(hay.model, variant) || hay.model.includes(variant)) return exact ? 10 : 7;
    if (hasWord(hay.brand, variant)) return exact ? 9 : 6;
    if (hasWord(hay.type, variant)) return exact ? 7 : 5;
    if (hasWord(hay.keywords, variant)) return exact ? 6 : 4;
    if (includeFits && hasWord(hay.fits, variant)) return exact ? 6 : 4;
    if (hasWord(hay.specs, variant)) return exact ? 4 : 3;
    if (hay.blob.includes(variant)) return exact ? 3 : 2;
  }

  // Tolerate a trailing plural / typo on the original token only.
  if (token.length >= 4 && hay.blob.includes(token.slice(0, -1))) return 2;
  return 0;
}

function scoreProduct(
  product: Product,
  tokens: string[],
  normalizedQuery: string,
  includeFits: boolean,
): number {
  const hay = haystack(product);
  let score = 0;

  for (const token of tokens) {
    const hit = scoreToken(hay, token, includeFits);
    if (hit === 0) return 0; // AND semantics: one miss disqualifies the product
    score += hit;
  }

  if (hay.name.includes(normalizedQuery) || hay.nameAr.includes(normalizedQuery)) {
    score += STRONG_MATCH_BONUS;
  }
  if (hay.name.startsWith(tokens[0]) || hay.nameAr.startsWith(tokens[0])) score += 6;

  return score;
}

export interface MatchSet {
  /** Ranked products after the no-mixing rules, before user filters. */
  matches: Product[];
  brandFacets: FacetOption[];
  categoryFacets: FacetOption[];
  priceBounds: { min: number; max: number } | null;
}

/**
 * Runs a query and applies the no-mixing rules.
 *
 * `filters.category` is treated as the shopper overriding our category guess,
 * so an explicit filter replaces the dominant-category restriction instead of
 * stacking with it (otherwise picking "لابتوبات" for "rtx 4070" would return
 * nothing, because the guess had already narrowed to graphics cards).
 */
export function runSearch(rawQuery: string, filters: SearchFilters = {}): MatchSet {
  const normalizedQuery = normalize(rawQuery);
  const tokens = tokenize(normalizedQuery);
  const accessoryIntent = tokens.some((token) => ACCESSORY_TERMS.has(token));

  let pool: Array<{ product: Product; score: number }>;

  if (tokens.length === 0) {
    // Empty query = browsing. Show devices unless a category was picked.
    const wantsAccessories = filters.category === "accessories";
    pool = PRODUCTS.filter((p) => (wantsAccessories ? p.family === "accessory" : p.family === "device")).map(
      (product) => ({ product, score: 1 }),
    );
  } else {
    const scored = PRODUCTS.map((product) => ({
      product,
      score: scoreProduct(
        product,
        tokens,
        normalizedQuery,
        accessoryIntent && product.family === "accessory",
      ),
    })).filter((row) => row.score > 0);

    const devices = scored.filter((row) => row.product.family === "device");
    const accessories = scored.filter((row) => row.product.family === "accessory");

    // Rule 1: accessories answer only accessory questions. A device query keeps
    // devices; an accessory query keeps accessories. Each falls back to the
    // other family only when its own side found nothing at all.
    if (accessoryIntent) pool = accessories.length > 0 ? accessories : devices;
    else pool = devices.length > 0 ? devices : accessories;
  }

  pool.sort((a, b) => b.score - a.score || a.product.basePrice - b.product.basePrice);

  // Rule 2: when the query clearly named a product, stay inside that product's
  // category — "rtx 4070" means graphics cards, not laptops that contain one.
  const best = pool[0];
  const explicitCategory = filters.category;
  if (!explicitCategory && best && best.score >= STRONG_MATCH_BONUS) {
    const dominant = best.product.category;
    pool = pool.filter((row) => row.product.category === dominant);
  }

  const matches = pool.map((row) => row.product);

  return {
    matches,
    brandFacets: facets(matches, (p) => p.brand),
    categoryFacets: facets(matches, (p) => p.category).map((facet) => ({
      ...facet,
      label: CATEGORY_LABELS[facet.value as Category].ar,
    })),
    priceBounds: bounds(matches),
  };
}

/** Applies the shopper's own filters on top of a match set. */
export function applyFilters(products: Product[], filters: SearchFilters): Product[] {
  const brands = filters.brands?.length ? new Set(filters.brands) : null;
  return products.filter((product) => {
    if (filters.category && product.category !== filters.category) return false;
    if (brands && !brands.has(product.brand)) return false;
    if (filters.minPrice !== undefined && product.basePrice < filters.minPrice) return false;
    if (filters.maxPrice !== undefined && product.basePrice > filters.maxPrice) return false;
    return true;
  });
}

function facets(products: Product[], pick: (p: Product) => string): FacetOption[] {
  const counts = new Map<string, number>();
  for (const product of products) {
    const value = pick(product);
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([value, count]) => ({ value, label: value, count }))
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value, "ar"));
}

function bounds(products: Product[]): { min: number; max: number } | null {
  if (products.length === 0) return null;
  let min = Infinity;
  let max = 0;
  for (const product of products) {
    if (product.basePrice < min) min = product.basePrice;
    if (product.basePrice > max) max = product.basePrice;
  }
  return { min: Math.floor(min), max: Math.ceil(max) };
}

/**
 * Typeahead. Returns English product names to match what the cards show, even
 * when the shopper typed Arabic — `nameAr` is still what made the row match, it
 * is just not what gets displayed.
 */
export function suggest(rawQuery: string, limit: number): string[] {
  const normalizedQuery = normalize(rawQuery);
  const tokens = tokenize(normalizedQuery);
  if (tokens.length === 0) return [];

  const accessoryIntent = tokens.some((token) => ACCESSORY_TERMS.has(token));

  return PRODUCTS.filter((p) => (accessoryIntent ? true : p.family === "device"))
    .map((product) => ({
      product,
      score: scoreProduct(
        product,
        tokens,
        normalizedQuery,
        accessoryIntent && product.family === "accessory",
      ),
    }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score || a.product.basePrice - b.product.basePrice)
    .slice(0, limit)
    .map((row) => row.product.name);
}
