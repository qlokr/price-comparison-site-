import { FITS_ALIASES, SYNONYMS, normalize } from "../search";

/**
 * Arabic ↔ English equivalents for matching a catalogue name against a store
 * listing.
 *
 * This exists because of something only a live request revealed: **Amazon.sa
 * lists its products in Arabic.** A search for `Apple iPhone 16 Pro` returns
 * `جوال ابل ايفون 16 برو`, and a token-for-token comparison rejects all 60
 * results — not because the guard is wrong, but because the two sides are
 * written in different languages.
 *
 * The site's own catalogue has the same problem in reverse and solves it with
 * `SYNONYMS` / `FITS_ALIASES` in `search.ts`. Those are reused here rather than
 * copied; the additions below are the parts a shopper never types but a store
 * always prints — model qualifiers (Pro → برو), capacity units, and brand
 * transliterations.
 *
 * Every Arabic form here was taken from a real amazon.sa result page, not
 * guessed: برو ×270, ماكس ×39, بلس ×15, الترا ×17 on a single search.
 * `بلاس` and `ميني` appeared zero times and are included only as alternates.
 */

/**
 * English → Arabic. Reversed automatically below, so list each pair once.
 * Deliberately excludes ambiguous words: `جيجابايت` means both "gigabyte" and
 * appears in capacity strings, which is fine, but a token like `pro` must not
 * map to anything that could match a different product line.
 */
const TRANSLITERATIONS: Record<string, string[]> = {
  // Model qualifiers — the tokens that decide *which* variant a listing is.
  pro: ["برو"],
  max: ["ماكس"],
  plus: ["بلس", "بلاس"],
  mini: ["ميني"],
  ultra: ["الترا"],
  air: ["اير"],
  note: ["نوت"],
  fold: ["فولد"],
  flip: ["فليب"],
  lite: ["لايت"],

  // Capacity / units.
  gb: ["جيجابايت", "جيجا"],
  tb: ["تيرابايت", "تيرا"],
  inch: ["بوصه", "انش"],

  /**
   * Product *lines*, which stores transliterate rather than translate:
   * "ASUS TUF Gaming A15" is listed as "اسوس تاف جيمنج A15". Without these the
   * identity tokens never match and the laptop gets no price at all — the
   * single biggest source of missing prices outside Apple products.
   *
   * `gaming` already maps to العاب via `SYNONYMS`; جيمنج is the transliterated
   * form stores actually print, and both are needed.
   */
  /**
   * Console edition vocabulary, which stores write four different ways.
   *
   * Jarir lists the disc console as "Blu-ray Edition" and the digital one as
   * "(DIG)". Without these, a query for the Disc Edition scored both variants
   * identically (neither contains "disc") and the tie broke on price — quoting
   * the *digital* console, a different machine ~220 SAR cheaper.
   */
  disc: ["blu", "bluray", "بلوراي"],
  digital: ["dig", "رقمي"],

  gaming: ["جيمنج", "قيمنق"],
  tuf: ["تاف"],
  rog: ["روج"],
  strix: ["ستريكس"],
  zephyrus: ["زفيروس"],
  legion: ["ليجن", "ليجيون"],
  omen: ["اومن"],
  victus: ["فيكتوس"],
  predator: ["بريديتور"],
  nitro: ["نيترو"],
  alienware: ["الين وير"],
  inspiron: ["انسبايرون"],
  latitude: ["لاتيتيود"],
  pavilion: ["بافيليون"],
  thinkpad: ["ثينك باد"],
  ideapad: ["ايديا باد"],
  vivobook: ["فيفو بوك"],
  zenbook: ["زين بوك"],
  spectre: ["سبكتر"],
  envy: ["انفي"],

  // Gaming-accessory brands. These sell mostly through marketplaces, where
  // Arabic transliteration is inconsistent — hence several spellings each.
  gamesir: ["جيمسير", "جيم سير", "قيمسير"],
  attack: ["اتاك", "أتاك"],
  shark: ["شارك"],
  redragon: ["ريدراجون", "ريد دراجون"],
  wooting: ["ووتنج", "ووتينج"],
  pulsar: ["بولسار"],
  glorious: ["جلوريس", "جلوريوس"],
  keychron: ["كيكرون"],
  elgato: ["الجاتو", "إلجاتو"],
  turtle: ["تيرتل"],
  beach: ["بيتش"],
  thrustmaster: ["ثرست ماستر", "ثرستماستر"],
  hyperx: ["هايبر اكس"],
  steelseries: ["ستيل سيريز"],
  // `razer` and `rog` are already mapped further up with the product lines.

  // Brands the catalogue spells in English and stores spell in Arabic.
  // Several have two common spellings in the wild; list both.
  galaxy: ["جالاكسي", "جالكسي"],
  sony: ["سوني"],
  dell: ["ديل"],
  lenovo: ["لينوفو", "لينوفوو"],
  asus: ["اسوس", "ايسوس"],
  acer: ["ايسر"],
  xiaomi: ["شاومي"],
  huawei: ["هواوي"],
  oppo: ["اوبو"],
  realme: ["ريلمي"],
  nokia: ["نوكيا"],
  canon: ["كانون"],
  nikon: ["نيكون"],
  bose: ["بوز"],
  anker: ["انكر"],
  logitech: ["لوجيتك"],
  razer: ["رايزر"],
  microsoft: ["مايكروسوفت"],
  google: ["جوجل"],
  pixel: ["بكسل"],
  nintendo: ["نينتندو"],
  switch: ["سويتش"],
  watch: ["واتش", "ساعه"],
  // `series` is the word Apple's generation number qualifies, and `numberSlots`
  // keys a number by exactly that word. Without the pair, an Arabic
  // «واتش سيريز 10» and an English "Watch Series 11" land in *different* slots
  // and the generation conflict goes unseen — the English-only fix passing while
  // the Arabic title, which is what amazon.sa actually serves, still matched.
  series: ["سيريز"],
  buds: ["بادز"],
  tab: ["تاب"],
  book: ["بوك"],

  // Product nouns. Stores write the category word in Arabic even when the rest
  // of the title is English ("شاحن لابتوب أنكر"), so an English catalogue name
  // like "Anker Charger" matches nothing without these.
  charger: ["شاحن", "شاحن"],
  cable: ["كيبل", "كابل"],
  // Arabic has several everyday words for "case", and stores mix them freely
  // within one results page (حافظة, جراب, كفر, غطاء all appeared on one).
  case: ["جراب", "كفر", "حافظه", "غطاء"],
  cover: ["غطاء", "حافظه"],
  sleeve: ["حافظه", "جراب"],
  protector: ["واقي", "حمايه"],
  screen: ["شاشه"],
  stand: ["حامل", "ستاند"],
  bag: ["حقيبه", "شنطه"],
  hub: ["هاب", "موزع"],
  laptop: ["لابتوب", "محمول"],
  phone: ["جوال", "هاتف", "موبايل"],
  headphones: ["سماعه", "سماعات"],
  headset: ["سماعه"],
  mouse: ["ماوس", "فاره"],
  keyboard: ["كيبورد", "لوحه مفاتيح"],
  monitor: ["شاشه"],
  speaker: ["مكبر", "سماعه"],
  adapter: ["محول", "ادابتر"],
  watt: ["واط"],
  w: ["واط"],
};

/** Built once: every token mapped to all of its known counterparts. */
const VARIANTS: Map<string, string[]> = (() => {
  const map = new Map<string, Set<string>>();

  const link = (from: string, to: string) => {
    const a = normalize(from);
    const b = normalize(to);
    if (!a || !b || a === b) return;
    if (!map.has(a)) map.set(a, new Set());
    map.get(a)!.add(b);
  };

  for (const [english, arabicForms] of Object.entries(TRANSLITERATIONS)) {
    for (const arabic of arabicForms) {
      link(english, arabic);
      link(arabic, english);
      // Alternate Arabic spellings of the same word are equivalent too
      // (بلس ↔ بلاس), or "plus" would match only one of them.
      for (const other of arabicForms) link(arabic, other);
    }
  }

  // The catalogue's own device-name aliases, both directions.
  for (const [english, arabic] of Object.entries(FITS_ALIASES)) {
    link(english, arabic);
    link(arabic, english);
  }

  // The catalogue's own query synonyms (بلوتوث ↔ bluetooth, العاب ↔ gaming).
  // Reused rather than restated so the store-matching vocabulary and the
  // on-site search vocabulary cannot drift apart.
  for (const [word, equivalents] of Object.entries(SYNONYMS)) {
    for (const equivalent of equivalents) {
      link(word, equivalent);
      link(equivalent, word);
    }
  }

  return new Map([...map].map(([key, set]) => [key, [...set]]));
})();

/**
 * A normalised token plus every equivalent form. Always includes the token
 * itself, so callers can treat the result as the complete set to test.
 */
export function tokenVariants(token: string): string[] {
  const normalised = normalize(token);
  const variants = VARIANTS.get(normalised);
  return variants ? [normalised, ...variants] : [normalised];
}

/**
 * `S25+` → `S25 plus`, so the qualifier survives normalisation.
 *
 * `normalize()` maps every non-alphanumeric run to a space, which is right for
 * the punctuation stores sprinkle through titles and catastrophic for the one
 * mark that names a model: `Galaxy S25+` and `Galaxy S25` normalise to the
 * *same string*. Both rows then score 1.00, and since the plain S25 is cheaper,
 * cheapest-within-tier hands the S25+ query a phone that is 800 SAR less and not
 * the one the shopper asked for. `MODEL_QUALIFIERS` already knows `plus`; it
 * simply never saw a token.
 *
 * Fixing `normalize()` itself is not an option — it is the site search's
 * tokeniser too, and a bare `+` there would change what every query matches.
 * This runs only on the matcher's own path.
 *
 * Two conditions keep it off text where `+` means "and" or "or better":
 *
 *  • the run before `+` must **start with a letter** — `S25+`, `A9+`, `FE+`,
 *    `Pro+` qualify; `Dimensity 9400+` and `PCIe 4.0+` do not, and those appear
 *    in real store titles for products with no Plus variant at all.
 *  • nothing alphanumeric may follow — `48MP + 48MP` and `Laptop + Mouse` keep
 *    their `+` as the separator it is.
 */
function spellOutPlus(value: string): string {
  return value.replace(/(?<![\p{L}\p{N}])(\p{L}[\p{L}\p{N}]*)\+(?![\p{L}\p{N}])/gu, "$1 plus");
}

/**
 * Splits a normalised string into match tokens, breaking digit/letter runs
 * apart: `128gb` → `["128", "gb"]`.
 *
 * Required because the two sides write capacity differently — the catalogue
 * says `iPhone 16 Pro 128GB` (one token) and the store says `... 128 جيجابايت`
 * (two). Without the split, `128gb` matches nothing and every result is
 * rejected, which is indistinguishable in the UI from "no stock".
 */
export function tokenizeForMatch(value: string): string[] {
  return normalize(spellOutPlus(value))
    .split(/\s+/)
    .flatMap((token) => token.match(/\d+|\D+/g) ?? [])
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * The product-identity part of a store title, before the marketing copy.
 *
 * Amazon.sa titles run to a paragraph:
 *
 *   جوال آبل آيفون 17 برو 256 GB: شاشة 6.3 بوصة مع برو موشن حتى 120 هرتز،
 *   شريحة A19 برو، عمر بطارية متطور، نظام كاميرا برو فيوجن…
 *
 * Everything before the first `:` `،` `؛` `-` `|` is the SKU; the rest is a
 * feature list. That distinction is load-bearing twice over — the description
 * contains "بطارية" (battery), an accessory word, and "برو موشن" (ProMotion),
 * which repeats a model qualifier. Judging either against the full string
 * rejects correct products, so the exclusivity checks read only this prefix.
 */
export function identityPrefix(name: string): string {
  // The ASCII comma matters as much as the Arabic one: Jarir writes
  // "Apple iPhone 15, 128 GB, Black, 5G, Apple A16", and without splitting on
  // it the chip name `A16` sits inside the "identity" and satisfies a query for
  // the iPhone 16.
  const cut = name.split(/[:：,،؛|]|\s[-–—]\s/)[0];
  const trimmed = cut.trim();
  // A title with no delimiter at all falls back to a token budget, so a long
  // run-on description cannot defeat the split.
  /**
   * Token budget for titles with no delimiter at all.
   *
   * 20, not 12: model numbers must now be found inside this prefix, and a
   * run-on Arabic title ("جهاز ماك بوك اير 2025 من ابل بشاشة 13 بوصة وشريحة
   * ابل M3 …") puts the chip past the twelfth word. Cutting there rejected the
   * very product it was meant to identify. Long spec lists still fall outside.
   */
  const tokens = trimmed.split(/\s+/);
  return (tokens.length > 20 ? tokens.slice(0, 20).join(" ") : trimmed) || name;
}

/**
 * Tokens that identify *which variant* a product is. A listing carrying one of
 * these that the query does not ask for is a different SKU: "iPhone 16 Pro"
 * must not be priced from an "iPhone 16 Pro Max" listing, and plain "iPhone 16"
 * must not be priced from the Pro.
 */
export const MODEL_QUALIFIERS: Set<string> = new Set(
  // `cellular` sits here rather than in NOISE_TOKENS: a Wi-Fi tablet and a
  // Wi-Fi + Cellular tablet are separate SKUs, typically a few hundred riyals
  // apart, so a listing offering one the query did not ask for is the wrong
  // product — exactly what this guard is for.
  //
  // `digital` / `disc` name two different consoles at a ~400 SAR gap, and the
  // pair caught a live miss: a query for the Disc Edition matched "Sony Disc
  // Drive for PlayStation 5 **Digital** Edition Slim" — a 649 SAR add-on drive
  // that carries every token of the console's name. As an unrequested
  // qualifier, "digital" now rejects it.
  // `fe` is Samsung's cheaper "Fan Edition" of a flagship — a Galaxy S25 FE
  // answered a Galaxy S25 query, and a Tab S10 FE answered a Tab S10 Ultra.
  // `se` is Apple's equivalent.
  //
  // `tab` is Samsung's device-class word, and it belongs here rather than in
  // PRODUCT_LINES because the signal is an *absence*: "Galaxy S10" is a phone
  // precisely because it does not say "Tab". A line group only fires when the
  // query names a line, so it could never catch a Galaxy Tab S10 answering a
  // Galaxy S10 query — while the two-way qualifier rules below catch it in
  // exactly the same way they catch a Pro Max answering a Pro.
  //
  // Samsung's `book` is deliberately **not** here. Arabic writes MacBook as
  // two words (`ماك بوك`), so `بوك` is a standalone token: adding `book` made
  // every Arabic MacBook listing carry an unrequested qualifier against an
  // English "MacBook" query, and took out six passing tests including the
  // Arabic laptop match. Galaxy Book is rare enough not to be worth that.
  ["pro", "max", "plus", "mini", "ultra", "air", "lite", "fold", "flip", "cellular",
   "digital", "disc", "fe", "se", "tab"].flatMap((word) => tokenVariants(word)),
);

/**
 * Product **lines** — the word that says which device class a listing is.
 *
 * A qualifier says which variant of a product you have; a line says which
 * product. `MODEL_QUALIFIERS` cannot express the difference, and that gap
 * shipped a wrong price: querying `Apple MacBook Air 13" M3 8GB 256GB` against
 * Amazon's `Apple iPad Air 13-inch with M3 chip` scored **0.75** and was
 * accepted, because a tablet and a laptop share "Apple", "Air", "13" and "M3"
 * and `macbook` was just one missing token out of four — comfortably above
 * `SEARCH_MIN_SCORE`. A shopper was quoted 4,724.20 SAR for the wrong device.
 *
 * Token coverage can never separate these: the two names genuinely are 75%
 * identical. Only the line word carries the distinction, so it is a **hard
 * conflict** rather than a score component, and it holds on the relaxed
 * capacity pass too — that pass exists to offer a different configuration of
 * the same product, never a different kind of product.
 *
 * Grouped by what a line can plausibly be confused with. Cross-group pairs are
 * not compared, so a "surface" listing is not judged against an "iphone" query
 * (the brand guard already covers that, and doing both would double-reject on
 * one signal).
 */
const PRODUCT_LINE_GROUPS: string[][] = [
  // Apple. `macbook`/`imac` are laptops and desktops; `ipad` a tablet;
  // `iphone` a phone; `airpods` and `watch` are neither.
  ["macbook", "imac", "ipad", "iphone", "airpods", "watch"],
  // Samsung's `tab` / `book` are handled as MODEL_QUALIFIERS instead — see the
  // note there. They are the *absence* case ("Galaxy S10" is a phone precisely
  // because it does not say "Tab"), which the qualifier rules already check in
  // both directions; a line group only fires when the query names a line.
  //
  // Consoles vs handhelds — a "PlayStation Portal" is not a PlayStation 5.
  ["playstation", "xbox", "switch", "portal"],
];

/**
 * Line tokens grouped with their in-language variants, ready for lookup.
 * `ماك بوك` is two words, so membership is tested by `matchesToken`, which
 * already handles multi-word aliases — not by set lookup alone.
 */
export const PRODUCT_LINES: Array<Set<string>> = PRODUCT_LINE_GROUPS.map(
  (group) => new Set(group.flatMap((word) => tokenVariants(word))),
);

/**
 * The line a name belongs to, as `groupIndex:canonicalWord`, or null.
 *
 * Returns the **first** line word found. A title naming two lines is either an
 * accessory ("case for iPad, works with iPhone") — which the family guard
 * already rejects — or a bundle, which is not a price we can attribute anyway.
 */
export function productLine(tokens: string[], name: string): string | null {
  for (let group = 0; group < PRODUCT_LINE_GROUPS.length; group += 1) {
    for (const word of PRODUCT_LINE_GROUPS[group]) {
      if (matchesToken(word, new Set(tokens), normalize(name))) return `${group}:${word}`;
    }
  }
  return null;
}

/**
 * Brand words, in both languages.
 *
 * Brands are matched *softly*: real listings often drop the brand from the
 * title (`ايفون 17 سعة 256 جيجابايت` — no ابل), so requiring it throws away
 * correct results. Instead a missing brand is tolerated, and a **conflicting**
 * brand rejects — which is what still keeps an Apple query off a Samsung
 * listing.
 */
export const BRAND_TOKENS: Set<string> = new Set(
  [
    "apple", "samsung", "sony", "dell", "hp", "lenovo", "asus", "acer", "msi",
    "xiaomi", "huawei", "oppo", "realme", "nokia", "canon", "nikon", "bose",
    "jbl", "anker", "logitech", "razer", "microsoft", "google", "nintendo",
    "lg", "tcl", "hisense", "philips", "seagate", "kingston", "corsair",
    // Gaming-accessory brands. Listed so a GameSir query cannot be answered by
    // an Attack Shark listing, and vice versa — these sit side by side in the
    // same marketplace search results.
    "gamesir", "redragon", "razer", "steelseries", "hyperx", "glorious",
    "pulsar", "wooting", "keychron", "elgato", "thrustmaster", "8bitdo",
  ].flatMap((brand) => tokenVariants(brand)),
);

/**
 * Condition markers. A refurbished unit is a different product at a different
 * price, and Amazon ranks them among the new listings (`جوال ايفون 15
 * برو(مجدد) من ابل`). Letting one through would plant an artificially cheap
 * price at the top of a comparison of new items — the exact failure a price
 * comparison exists to avoid.
 */
export const CONDITION_TERMS: Set<string> = new Set([
  "مجدد", "مجدده", "refurbished", "renewed", "مستعمل", "مستعمله", "used", "open", "box",
  "refurb", "preowned", "secondhand",
]);

/**
 * Condition markers the **tokeniser destroys**, so `CONDITION_TERMS` cannot see them.
 *
 * AliExpress answered a 256GB iPhone query with
 * `هاتف iPhone 16 الأصلي الجديد بنسبة 97%` at 3,467 — a graded unit that calls
 * itself الجديد ("the new"). Not one token in it is in `CONDITION_TERMS`; the
 * entire signal is the phrase «بنسبة 97%», a number-plus-percent pattern that
 * tokenises into `بنسبه` + `97` and vanishes. A listing that has to state a
 * percentage of newness is not new.
 *
 * Phrases rather than tokens for the same reason `identityPrefix` exists: the
 * meaning is in the adjacency. «ممتازة» alone is marketing on a new item;
 * «بحالة ممتازة» is how a used one is sold.
 *
 * Applied to the raw title *and* its normalised form, because normalisation
 * folds ة→ه and أ→ا and a pattern written for one spelling misses the other.
 */
const CONDITION_PATTERNS: RegExp[] = [
  // «بنسبة 97%», «نسبة 95 %» — a stated grade, in any of the usual spellings.
  /(?:بنسب|نسب)[ةه]\s*\d{2}\s*%/,
  // "97% new", "٩٧٪ جديد" — the same claim with the words the other way round.
  /\d{2}\s*[%٪]\s*(?:new|جديد)/i,
  /(?:new|جديد)\s*\d{2}\s*[%٪]/i,
  /بحال[ةه]\s*ممتاز[ةه]/,
  /\bpre[\s-]?owned\b/i,
  /\bopen[\s-]?box\b/i,
  /\bgrade\s*[abc]\b/i,
  /\brefurb(?:ished)?\b/i,
  /\brenewed\b/i,
  /\bsecond[\s-]?hand\b/i,
];

/**
 * The condition marker this text carries, or null when it reads as new.
 *
 * One function so the rejection rule and the offer tag cannot drift: a listing
 * the matcher refuses and a listing the UI badges «مجدد» must be exactly the
 * same set.
 */
export function conditionMarker(text: string): string | null {
  const haystack = `${text} ${normalize(text)}`;
  for (const pattern of CONDITION_PATTERNS) {
    const hit = pattern.exec(haystack);
    if (hit) return hit[0].trim();
  }
  return null;
}

/**
 * `CONDITION_ALLOW_REFURBISHED=1` lets graded units through — **off by default**.
 *
 * A refurbished unit at a refurbished price is not a cheaper version of a new
 * one, and the shopper cannot see the difference in a price grid. If this is
 * ever turned on, such rows carry a visible «مجدد» badge and are excluded from
 * the cheapest comparison exactly like a different-capacity row.
 */
export function allowRefurbished(): boolean {
  const raw = (process.env.CONDITION_ALLOW_REFURBISHED ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

/**
 * Words that say how a product connects or how it is packaged, not what it is.
 *
 * These are dropped from the set of tokens a listing must contain. They are
 * never a *reason* to match — a listing that states one gains nothing — but
 * their absence must never reject, because the two sides spell them
 * differently or omit them entirely.
 *
 * This is the bug that made "iPad 13 Pro" show no price at all. The catalogue
 * writes `Apple iPad Pro 13" M4 256GB WiFi`; every store writes **`Wi-Fi`**,
 * which tokenises to `wi` + `fi` and can never equal `wifi`. Jarir returned 11
 * real iPad Pro rows and all 11 were rejected — including on the relaxed
 * different-capacity pass, which exists precisely to catch that case. Verified
 * live: removing this one word from the query turned the rejection into a
 * match. It affected all 11 tablets in the catalogue.
 *
 * `cellular` is deliberately **not** here. A Wi-Fi iPad and a Wi-Fi + Cellular
 * iPad are different SKUs at different prices, so an unrequested "Cellular" has
 * to reject — that is `MODEL_QUALIFIERS`' job, and it is listed there instead.
 */
export const NOISE_TOKENS: Set<string> = new Set([
  // Connectivity every unit in the class has anyway.
  "wifi", "wi", "fi", "5g", "4g", "lte", "gsm",
  "واي", "فاي",
  // Packaging and revision words. "PlayStation 5 Slim Disc **Edition**" is the
  // same console as "... Disc **Version**"; `disc` is what distinguishes it.
  "edition", "version", "gen", "generation", "model",
  "اصدار", "نسخه",
]);

/** Storage / memory units, in both languages. */
const CAPACITY_UNITS: Record<string, string> = {
  gb: "gb",
  جيجابايت: "gb",
  جيجا: "gb",
  قيقابايت: "gb",
  tb: "tb",
  تيرابايت: "tb",
  تيرا: "tb",
  mb: "mb",
  ميجابايت: "mb",
};

/**
 * Capacities stated in a name, normalised — `"…M4 16GB 256GB"` → `{16gb, 256gb}`.
 *
 * Kept separate from identity tokens because they behave differently. A
 * catalogue entry names one exact configuration (256GB), while a store's first
 * results page often carries a different one (512GB). Requiring an exact match
 * is right when the store states a capacity, but it is also why perfectly
 * findable products came back with no price at all.
 */
export function extractCapacities(tokens: string[]): Set<string> {
  const found = new Set<string>();
  for (let i = 0; i < tokens.length - 1; i += 1) {
    if (!/^\d+$/.test(tokens[i])) continue;
    const unit = CAPACITY_UNITS[tokens[i + 1]];
    if (unit) found.add(`${tokens[i]}${unit}`);
  }
  return found;
}

/**
 * Component families that are followed by a model number in a product name:
 * `RTX 4060`, `Ryzen 7`, `Core i7`, `M4`.
 *
 * These behave exactly like capacities and for the same reason. A catalogue
 * entry reads `ASUS TUF Gaming A15 Ryzen 7 RTX 4060 16GB` — nine tokens, and
 * requiring every one of them to appear in a store's title meant *no gaming
 * laptop ever matched*. Stores write the model line and leave the silicon to
 * the bullet points.
 *
 * So they stop being *required* and become *conflict checks*: an RTX 4070
 * listing must still never answer an RTX 4060 query, because that is a
 * different laptop at a different price.
 */
const COMPONENT_MARKERS: Record<string, string> = {
  /**
   * Apple silicon. `M3` and `M4` are different machines at different prices,
   * and nothing else caught the difference once token coverage became a score:
   * `model-number` sees the query's other number (the 13" screen) agree with
   * the listing and stops there, so an M3 query matched an M4 MacBook.
   *
   * Treating it as a component makes it a *conflict* check — a stated M4 kills
   * an M3 query, while a listing that never names the chip is still allowed,
   * which is the behaviour every other spec token already has.
   *
   * `M.2` SSDs tokenise the same way and are harmless: components only reject
   * on a stated conflict, and an M.2 query against an M.2 listing agrees.
   */
  m: "applem",
  rtx: "rtx",
  gtx: "gtx",
  ryzen: "ryzen",
  رايزن: "ryzen",
  radeon: "radeon",
  geforce: "geforce",
  snapdragon: "snapdragon",
  dimensity: "dimensity",
  exynos: "exynos",
  i3: "corei3",
  i5: "corei5",
  i7: "corei7",
  i9: "corei9",
};

/** `["ryzen","7","rtx","4060"]` → `{ryzen7, rtx4060}`. */
export function extractComponents(tokens: string[]): Set<string> {
  const found = new Set<string>();
  for (let i = 0; i < tokens.length; i += 1) {
    const marker = COMPONENT_MARKERS[tokens[i]];
    if (!marker) continue;
    // `i7` already encodes its number; the rest take the token after them.
    if (/^corei\d$/.test(marker)) {
      found.add(marker);
    } else if (i + 1 < tokens.length && /^\d+$/.test(tokens[i + 1])) {
      found.add(`${marker}${tokens[i + 1]}`);
    }
  }
  return found;
}

/**
 * Mutually exclusive CPU families.
 *
 * `extractComponents` compares like with like — an RTX 4070 against an RTX 4060
 * — but it cannot see that Ryzen and Intel are alternatives to each other. A
 * real English result proved the gap: a query for
 * `ASUS TUF Gaming A15 Ryzen 7 RTX 4060` matched
 * `TUF Gaming A15 FX507VV-I7161G / Intel Corei7-13620H`, an **Intel** laptop, at
 * a price 2,000 SAR different from the AMD model.
 *
 * The token forms are deliberately loose (`corei` appears because
 * `Corei7-13620H` tokenises to `corei` + `7`).
 */
const CPU_FAMILIES: Record<string, string[]> = {
  amd: ["ryzen", "رايزن", "amd", "ايه ام دي"],
  intel: ["intel", "انتل", "core", "corei", "celeron", "pentium"],
};

/**
 * Letters that follow a number as a *unit*, not as part of a model name.
 * `128gb` is a capacity; `16e` is a different phone.
 */
const NUMERIC_UNITS = new Set([
  "gb", "tb", "mb", "kb", "w", "kw", "hz", "khz", "ghz", "mhz",
  "mm", "cm", "m", "k", "mah", "wh", "ml", "l", "g", "kg", "in", "fps", "nm", "bit",
]);

/**
 * Model suffixes: a number immediately followed by a short letter run that is
 * not a unit — `16e`, `24h`, `5c`.
 *
 * These make a *different product*. Tokenisation splits `16e` into `16` + `e`,
 * and single letters are dropped as noise, so "Apple iPhone 16e (128 GB)"
 * satisfied every token of "Apple iPhone 16". Harmless while the first match
 * won; the moment selection switched to the cheapest match, the 16e — a cheaper
 * phone — started answering iPhone 16 queries at SAR 2,109 instead of 3,019.
 */
export function modelSuffixes(name: string): Set<string> {
  const found = new Set<string>();
  for (const match of normalize(name).matchAll(/\b(\d+)([a-z]{1,3})\b/g)) {
    if (!NUMERIC_UNITS.has(match[2])) found.add(`${match[1]}${match[2]}`);
  }
  return found;
}

/** Which CPU family a name declares, if any. */
export function cpuFamily(tokens: string[]): string | undefined {
  const set = new Set(tokens);
  for (const [family, words] of Object.entries(CPU_FAMILIES)) {
    if (words.some((word) => set.has(normalize(word)))) return family;
  }
  return undefined;
}

/** Indexes of tokens belonging to a component phrase, so identity skips them. */
export function componentTokenIndexes(tokens: string[]): Set<number> {
  const indexes = new Set<number>();
  for (let i = 0; i < tokens.length; i += 1) {
    const marker = COMPONENT_MARKERS[tokens[i]];
    if (!marker) continue;
    indexes.add(i);
    if (!/^corei\d$/.test(marker) && i + 1 < tokens.length && /^\d+$/.test(tokens[i + 1])) {
      indexes.add(i + 1);
    }
  }
  return indexes;
}

/**
 * Apple's silicon prefixes. `A17`, `M4` — a number here names a chip, not a
 * generation, and Jarir's "Apple iPhone 15, …, Apple A16" is the title that
 * proved it: the chip donated a "16" to an iPhone 16 query.
 *
 * Lives here rather than beside its reader in `priceFetcher.ts` because both
 * the qualifier rule (`isChipSuffix`) and `numberSlots` below have to agree on
 * what a chip looks like; two copies is how they stop agreeing.
 */
export const CHIP_PREFIXES = new Set(["a", "m"]);

/**
 * Numbers keyed by the word they qualify: `Series 11` → `series:11`,
 * `Watch8` → `watch:8`, `iPhone 16` → `iphone:16`.
 *
 * The model-number rule this feeds asks "does *any* query number appear in the
 * listing?", and that is exactly one number too generous. `Apple Watch Series
 * 11 46mm` against `Apple Watch Series 10 46mm GPS` agrees on **46** — the case
 * size, identical across every generation — so the 11-vs-10 contradiction never
 * got a vote and a Series 10 answered a Series 11 query. Same shape for
 * `Galaxy Watch8` ← `Watch7` (44mm), `Watch Ultra 3` ← `Ultra 2` (49mm) and
 * `WH-1000XM5` ← `XM4` (the 1000 agrees).
 *
 * Keying by the preceding word is what separates the two numbers: `series` and
 * `mm` are different slots, so an agreement in one cannot excuse a conflict in
 * the other. It is also why `iPhone 16` vs `iPhone 15` was caught all along and
 * the watches were not — there the generation happened to be the *only* number
 * the query offered, so "any" and "the right one" were the same test.
 *
 * Three kinds of number are left out, each because it is not a generation:
 * capacities (a different configuration is the relaxed pass's business, not a
 * conflict), components (`RTX 4060` has its own rule), and model years. A
 * number whose predecessor is itself a number — the `46` in `Series 10 46mm` —
 * qualifies nothing and is skipped: it is compared by the coverage score
 * instead, where a missing case size costs points rather than rejecting.
 *
 * **A chip-shaped number gets a slot rather than an exemption**, and the
 * distinction is the whole reason `Galaxy A16` can be told from `Galaxy A06`.
 * `A16` is a slot like any other — `a:16` — so it is compared when the query
 * states one and ignored when it does not. That is what makes it safe for
 * Apple: the catalogue keeps silicon in `specs.cpu`, never in `name`, so an
 * Apple *query* has no `a` slot and a listing's `(A17 Pro)` finds nothing to
 * contradict. Exempting the number instead was the mistake — it made the same
 * string mean two different things depending on which side it was read from,
 * and cost seven products their price entirely.
 *
 * `M3`/`M4` never reach here: `COMPONENT_MARKERS` claims them first, so Apple
 * silicon proper is still the `component` rule's business.
 *
 * Keys are canonicalised through `tokenVariants`, so `ايفون 16` and `iPhone 16`
 * land in the same slot and an Arabic title is judged by the same rule as an
 * English one.
 */
export function numberSlots(tokens: string[]): Map<string, Set<string>> {
  const skip = capacityTokenIndexes(tokens);
  for (const index of componentTokenIndexes(tokens)) skip.add(index);

  const slots = new Map<string, Set<string>>();
  for (let i = 1; i < tokens.length; i += 1) {
    const value = tokens[i];
    if (skip.has(i) || !/^\d+$/.test(value)) continue;
    // A year dates the product; it does not identify the model.
    if (/^(19|20)\d{2}$/.test(value)) continue;
    const previous = tokens[i - 1];
    if (/^\d+$/.test(previous)) continue;
    // The smallest variant is an arbitrary but stable choice of canonical form;
    // all that matters is that both sides pick the same one.
    const key = [...tokenVariants(previous)].sort()[0];
    if (!slots.has(key)) slots.set(key, new Set());
    slots.get(key)!.add(value);
  }
  return slots;
}

/** True when a token is part of a capacity phrase, so identity checks skip it. */
export function capacityTokenIndexes(tokens: string[]): Set<number> {
  const indexes = new Set<number>();
  for (let i = 0; i < tokens.length - 1; i += 1) {
    if (/^\d+$/.test(tokens[i]) && CAPACITY_UNITS[tokens[i + 1]]) {
      indexes.add(i);
      indexes.add(i + 1);
    }
  }
  return indexes;
}

/**
 * Phrases that mark a listing as something bought *for* a device.
 *
 * `ACCESSORY_TERMS` catches accessories that name their own type ("جراب",
 * "شاحن"). It misses the ones that lead with a description — a real result for
 * "MacBook Air 13 M3" was:
 *
 *   شاشة خصوصية مغناطيسية **لجهاز** ماك بوك اير 13.6 بوصة …
 *
 * A privacy filter, priced at SAR 135, matching a laptop query. Every word in
 * it ("شاشة", "ماك بوك", "13") is legitimate on its own; what gives it away is
 * that it is *for* a MacBook rather than being one. On one Amazon results page
 * these markers appear 126× (متوافق) and 99× (لجهاز).
 *
 * Deliberately excludes "مناسب" ("suitable for"), which gaming laptops use
 * about themselves ("مناسب للألعاب").
 */
const COMPATIBILITY_MARKERS = ["لجهاز", "متوافق", "compatible", "بديل ل", "replacement for"];

/** How far into a title to look — accessories declare themselves up front. */
const COMPATIBILITY_TOKEN_WINDOW = 10;

/**
 * True when the title presents itself as an accessory for something else.
 * Only the opening of the title is examined, so a long device description that
 * happens to mention compatibility further down is not caught.
 */
export function looksLikeCompatibilityItem(name: string): boolean {
  const opening = tokenizeForMatch(name).slice(0, COMPATIBILITY_TOKEN_WINDOW).join(" ");
  return COMPATIBILITY_MARKERS.some((marker) => opening.includes(normalize(marker)));
}

/** True when `token` or any equivalent appears in `candidateTokens`. */
export function matchesToken(token: string, candidateTokens: Set<string>, candidate: string): boolean {
  for (const variant of tokenVariants(token)) {
    if (candidateTokens.has(variant)) return true;
    // Multi-word aliases ("ماك بوك") never appear as a single token.
    if (variant.includes(" ") && candidate.includes(variant)) return true;
  }
  return false;
}
