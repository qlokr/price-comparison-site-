import type { Product } from "../types";
import { PRODUCTS } from "../products";
import { ACCESSORY_TERMS, FITS_ALIASES, SYNONYMS, normalize } from "../search";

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
export const TRANSLITERATIONS: Record<string, string[]> = {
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
  // Variant words that name a dearer SKU. `ti` keeps no Arabic form: stores
  // write it in Latin inside an otherwise Arabic title, and «تي اي» is two
  // tokens against a one-token key — the same limitation Huawei's `GT` has.
  super: ["سوبر"],
  edge: ["ايدج"],
  core: ["كور"],

  /**
   * Words promoted to a `baseModel` requirement, listed here **before** the
   * catalogue started requiring them.
   *
   * A required token that exists only in English is a guaranteed empty cell on
   * amazon.sa, which is the one store that answers an English URL with an
   * Arabic title — the mistake `series` and `isChipSuffix` each shipped once.
   * All three forms are the catalogue's own Arabic spelling for these products.
   */
  lightning: ["لايتننج"],
  touch: ["تاتش"],
  numeric: ["ارقام"],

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
  /**
   * Both spellings, and the second was the gap.
   *
   * «بادز» (alif) was here alone; every catalogue `nameAr` writes «بودز» (waw)
   * — `سامسونج جالكسي بودز 3 برو`. So the pair existed, passed a bilingual
   * audit, and could not match the catalogue's own Arabic. It stayed invisible
   * while `galaxy-buds*` required only `galaxy`; promoting the requirement to
   * `buds` turned it into two `arabic-parity` failures immediately.
   */
  buds: ["بادز", "بودز"],
  tab: ["تاب"],
  book: ["بوك"],

  /**
   * The other 67 catalogue brands.
   *
   * `BRAND_TOKENS` held 41 of the catalogue's 108 brands, and the conflict rule
   * fails *in both directions* on a brand it does not know: an unknown query
   * brand leaves `queryBrands` empty and short-circuits the whole block, and an
   * unknown listing brand is never found as conflicting. That is how
   * `Corsair M75` accepted an `Attack Shark X3` at a score of 1.00 and
   * `Apple Silicone Case` accepted a `Gear4` case live on noon.
   *
   * Arabic on the same commit, because an English-only vocabulary has shipped
   * green twice already (`سيريز`, `برو`) while failing in the language
   * amazon.sa actually serves.
   */
  honor: ["هونر"],
  vivo: ["فيفو"],
  oneplus: ["ونبلس"],
  motorola: ["موتورولا"],
  infinix: ["انفينكس"],
  tecno: ["تكنو"],
  amazon: ["امازون"],
  sennheiser: ["سينهايزر"],
  beats: ["بيتس"],
  marshall: ["مارشال"],
  sonos: ["سونوس"],
  edifier: ["ايديفاير"],
  benq: ["بنكيو"],
  // `shark` (Attack Shark) is already mapped further up.
  valve: ["فالف"],
  meta: ["ميتا"],
  cougar: ["كوجر"],
  garmin: ["جارمن"],
  amazfit: ["امازفيت"],
  fitbit: ["فيتبت"],
  nvidia: ["نفيديا"],
  zotac: ["زوتاك"],
  intel: ["انتل"],
  noctua: ["نوكتوا"],
  western: ["ويسترن"],
  crucial: ["كروشال"],
  sandisk: ["سانديسك"],
  fujifilm: ["فوجي"],
  gopro: ["جوبرو"],
  dyson: ["دايسون"],
  roborock: ["روبوروك"],
  ninja: ["نينجا"],
  nespresso: ["نسبريسو"],
  longhi: ["ديلونجي"],
  breville: ["بريفيل"],
  spigen: ["سبايجن"],
  belkin: ["بيلكن"],
  ugreen: ["يوجرين"],
  satechi: ["ساتيشي"],
  targus: ["تارجس"],

  /**
   * Television brands the catalogue does not stock but every Saudi store does.
   *
   * The TV column is where the closed brand list hurt most, because a shopper
   * searching one manufacturer's set is shown fifty rows of everyone else's.
   * Measured on four TV captures: of 42 accepted TV rows, **34 are the wrong
   * product**, and the largest single cause is a maker the list had never
   * heard of. `Samsung 55" QLED 4K Q60D` took its price from
   * `Skyworth, 55 inch, QLED 4K Google TV` at 1,899 SAR on eXtra and
   * `Haier 55" Smart TV, 4K QLED, 60 Hz` at 2,999 on Jarir.
   *
   * These conflict only — an absent brand still says nothing — so the cost of
   * a wrong entry is a rejection that should not have fired, and the cost of a
   * missing one is a wrong price. That asymmetry is why the list is worth
   * extending past what the captures happen to contain.
   */
  skyworth: ["سكايورث"],
  haier: ["هاير"],
  toshiba: ["توشيبا"],
  nikai: ["نيكاي"],
  dansat: ["دانسات"],
  sansui: ["سانسوي"],
  konka: ["كونكا"],
  changhong: ["تشانغهونغ"],
  seren: ["سيرين"],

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
  /**
   * Everyday Arabic product nouns, added for `toLatinQuery`.
   *
   * A shopper's Arabic term has to reach an English storefront as English, and
   * these are the words that survived the catalogue audit as both common and
   * unambiguous. Arabic *letter names* (اكس = X, اس = S, جي = G) were the bulk
   * of that audit and are deliberately excluded: «اس» is S or Es depending on
   * the product, and a wrong expansion is worse than a passed-through token.
   */
  tv: ["تلفزيون", "تليفزيون"],
  smart: ["ذكي", "ذكيه"],
  device: ["جهاز"],
  tablet: ["لوحي"],
  controller: ["يد تحكم", "تحكم"],
  mechanical: ["ميكانيكي"],
  wireless: ["لاسلكي", "لاسلكيه"],
  oled: ["اوليد"],
  /**
   * The panel vocabulary, for `panelFamilies`. Every form here is real
   * catalogue text — «كيوليد» is how `samsung-q60d-55` spells its `nameAr`,
   * «نيو كيوليد» how the three Neo QLED sets spell theirs, «يوليد» Hisense's
   * ULED and «كريستال» Samsung's Crystal UHD.
   *
   * `qned` has **no entry and cannot have one**: the catalogue writes it
   * «كيو ان اي دي», four tokens against a one-token key. That is the «جي تي»
   * limitation exactly, and it is recorded in `vocab-exemptions.tsv` rather
   * than left to look like an oversight. It costs a rejection that should have
   * fired on an Arabic QNED listing, never a wrong one.
   */
  qled: ["كيوليد"],
  neo: ["نيو"],
  uled: ["يوليد"],
  crystal: ["كريستال"],
  disk: ["قرص"],
  hard: ["هارد"],
  memory: ["ذاكره"],
  battery: ["بطاريه"],
  camera: ["كاميرا"],
  fridge: ["ثلاجه"],
  washer: ["غساله"],
  oven: ["فرن"],
  /**
   * The body/lens pair, for `explainMatch`'s body-only rule.
   *
   * The catalogue already spells the distinction out — `Canon EOS R6 Mark II
   * Body` against `Canon EOS R50 + 18-45mm Kit` — and writes the Arabic side
   * «بودي», so both forms are real catalogue text rather than a guess. «عدسة»
   * normalises to «عدسه».
   */
  body: ["بودي", "هيكل"],
  lens: ["عدسه", "عدسات"],
  // Product-type words used by the type group in PRODUCT_LINE_GROUPS.
  card: ["كرت"],
  vacuum: ["مكنسه"],
  console: ["كونسول"],
  watt: ["واط"],
  w: ["واط"],
  /**
   * Product-line words that `DISCRIMINATING_HEADS` derives from the catalogue.
   *
   * The derivation reads English catalogue names, so a head only ever fires on
   * an Arabic title if the word is bridged here — and amazon.sa is the store
   * that actually answers in Arabic. `cloud` is the pair the head rule was
   * built for («سماعة هايبر اكس كلاود» is how amazon writes it); the rest are
   * heads whose Arabic form a store prints as one token. A missing pair costs
   * a rejection that should have fired, never a wrong one, but the English
   * tests will not tell you — so the Arabic case is asserted alongside.
   */
  cloud: ["كلاود"],
  alloy: ["الوي"],
  surface: ["سيرفس"],
  // `switch` is already listed above, with the console vocabulary.
};

/**
 * Sub-brands that name their parent, and the reason they cannot be plain
 * `BRAND_TOKENS` entries.
 *
 * The brand rule compares the query's brands against the listing's, so both
 * sides have to canonicalise to the *same* word. A listing reading
 * `Xbox Elite Wireless Controller Series 2` states no "Microsoft" at all, so
 * `Sony DualSense` found nothing to conflict with and took the Xbox controller.
 * Adding a bare `xbox` token would only move the failure: amazon answers
 * `Sony DualSense Wireless Controller` with `Playstation 5 Dualsense Wireless
 * Controller` — a **correct** match, and a standalone `playstation` brand token
 * would reject it, trading a wrong price for an empty cell.
 *
 * Canonicalised **inside the brand rule only** (`brandOf`), not linked into
 * the global `tokenVariants` map. Linking it globally had two side effects
 * neither of which was intended:
 *
 *  • `coverage()` auto-satisfies any token whose variants include a brand, so
 *    `playstation` — the word that names the product — became free. A query
 *    for `PlayStation 5 Pro 2TB` scored **1.00** against a portable SSD that
 *    never says "PlayStation", up from 0.75.
 *  • `PRODUCT_LINES` groups are built through `tokenVariants` too, so `sony`
 *    leaked into the console line group and `dell` into its own laptop group.
 */
export const BRAND_PARENTS: Record<string, string> = {
  xbox: "microsoft",
  playstation: "sony",
  alienware: "dell",
  redmi: "xiaomi",
  poco: "xiaomi",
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
 * An Arabic query rewritten in English, for **outbound store URLs only**.
 *
 * Every store is asked on its English locale — `amazon.sa/-/en/s`,
 * `jarir.com/sa-en`, `noon.com/saudi-en` — so the search term should be
 * English too; sending Arabic to an English storefront asks the question in
 * the wrong language and gets a worse answer for it.
 *
 * Token by token, never phrase by phrase, and **nothing is ever dropped**. A
 * word the vocabulary does not know passes through as written: an incomplete
 * query still finds something, where a truncated one silently changes what was
 * asked. Words already in Latin pass through, as do Arabic-Indic digits, which
 * `normalize` folds to Western ones.
 *
 * Applied at URL construction, *after* the cache key is derived, so no cached
 * entry is orphaned — `cacheKey` still hashes the catalogue name it was always
 * given.
 */
export function toLatinQuery(query: string): string {
  const isArabic = (value: string) => /[؀-ۿ]/.test(value);
  return query
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      /**
       * A Latin word goes out **verbatim**, never normalised.
       *
       * The first cut returned `normalize(word)` here, and `normalize` maps
       * every non-alphanumeric run to a space — which quietly deleted the one
       * mark that names a model. `Samsung Galaxy S25+ 256GB` went out as
       * `samsung galaxy s25 256gb`, so the store answered with the S25 and the
       * matcher then correctly rejected every row for a missing `plus`: a
       * guaranteed empty cell on 16 catalogue products, `S25+`, `Tab S10+`,
       * `Tab A9+`, `Pro+`, `60HE+` and `Max+` among them. Sending the store
       * exactly what the catalogue says is both simpler and right.
       */
      if (!isArabic(word)) return word;
      return tokenVariants(word).find((variant) => !isArabic(variant)) ?? word;
    })
    .join(" ");
}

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
 * `43"` → `43 inch`, so a screen size can be compared at all.
 *
 * The same shape as `spellOutPlus` and the same cause: `normalize()` erases the
 * mark, and here the mark is what says the number is a *size*. The catalogue
 * writes `Hisense 43" 4K A6N`, stores write `Hisense 50 Inch …`, and the two
 * produced different slot keys — `hisense:43` against `inch:50` — so the sizes
 * never met. Absence is silence, so a 50-inch TV answered a 43-inch query, and
 * the same held for **85 catalogue products** that state a size this way: every
 * TV, monitor, laptop and tablet.
 *
 * Measured on a real noon capture: of 50 rows, 5 were accepted for that Hisense
 * query and all 5 were the wrong size.
 *
 * **A screen size is its integer inches** — the fraction is dropped on purpose.
 * `13.6"` and `13"` are the same panel class and the two sides disagree about
 * whether to print the fraction, which is exactly the trap CLAUDE.md records:
 * Jarir's `MacBook Air … 13.6"` tokenises to `13` + `6`, and reading the `6` as
 * the size emptied four MacBooks. Truncating makes both sides say `inch:13`,
 * while 43 against 50 still conflicts.
 *
 * Capped at three digits: a screen is never 1080 inches, and `1080` next to a
 * quote is a resolution.
 */
function spellOutInches(value: string): string {
  return value.replace(/(\d{1,3})(?:\.\d+)?\s*(?:["″]|-?\s*inch(?:es)?\b)/gi, "$1 inch");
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
  return normalize(spellOutInches(spellOutPlus(value)))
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
  const head = (tokens.length > 20 ? tokens.slice(0, 20).join(" ") : trimmed) || name;

  /**
   * ...plus any model code from the rest of the title.
   *
   * The cut above is right for the *exclusion* rules — a feature list
   * legitimately contains «بطارية» and «برو موشن» — and wrong for the rules
   * that compare model numbers, because a TV puts its model code past the
   * first comma and in no fixed field:
   *
   *   55 Inch OLED TV, **S85F**, 4K, Gaming TV, NQ4 AI Gen2 Processor  (amazon)
   *   Samsung 55" Smart TV, 4K OLED, 120 Hz, Graphite Black, **S85F**  (jarir)
   *
   * With the code outside the identity there were no numbers to disagree with,
   * so `S90D` accepted `S85F`, `QN900D` accepted `QN900C`, and `U8N` accepted
   * `E8Q` — the whole TV column, and a class the generated corpus cannot
   * produce because its titles have no commas.
   *
   * Scanning the *whole* title for slots instead was tried and reverted: it
   * harvests `144 Hz` and `13.6"` out of marketing copy and invents slots that
   * collide with real ones. A model code is a specific shape — letters and
   * digits fused into one token — so only that shape is admitted, and unit
   * suffixes (`128GB`, `144Hz`, `65W`) are excluded because they are
   * measurements rather than names.
   */
  const tail = name.slice(head.length);
  // The trailing run is generous because Samsung's full regional code is long
  // — `QA75QN990FUXSA` — and a `{0,3}` tail could not reach the end of it, so
  // the code never matched at all and the 8K TV kept accepting a QN990.
  const codes = (tail.match(/\b[A-Za-z]{1,4}\d{1,5}[A-Za-z0-9]{0,12}\b/g) ?? []).filter(
    (code) => code.length >= 3 && !UNIT_SUFFIX.test(code),
  );
  return codes.length > 0 ? `${head} ${codes.join(" ")}` : head;
}

/**
 * A model code **starts with a letter**, and both halves of that matter.
 *
 * Anchoring the shape to a leading letter keeps `S85F`, `QN900C`, `CU7000`,
 * `U8000H` and `E8Q` — every code the TV column needed — while dropping two
 * things that are not names:
 *
 *  • `1080p` and `720p`, resolutions Amazon prints in the feature list. Read
 *    as a model number, `1080` disagreed with a `MacBook Air 13"` query and
 *    rejected the machine against its own listing.
 *  • `43A61N`, noon's way of writing the 43-inch A6N. Fusing the size onto the
 *    front produced an `a:61` slot against the query's `a:6` — the one
 *    over-rejection the Phase 0 census found, now gone as a side effect.
 *
 * The trailing-unit filter covers the rest: `128GB`, `144Hz`, `65W` are
 * measurements wearing the same shape.
 */
const UNIT_SUFFIX = /(gb|tb|mb|kb|hz|ghz|mhz|khz|mah|wh|nm|fps|bit|dpi|ips|ms|cm|mm|kg|ml|p|i)$/i;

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
   "digital", "disc", "fe", "se", "tab", "super", "ti", "edge", "core"].flatMap((word) => tokenVariants(word)),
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
export const PRODUCT_LINE_GROUPS: string[][] = [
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
  /**
   * Product *types*, which is the category rule the matcher never had.
   *
   * `search.ts` confines a phrase hit to one category, so "rtx 4070" returns
   * graphics cards rather than the laptops containing one. The matcher had no
   * equivalent, and noon proved it: a query for
   * `NVIDIA GeForce RTX 5090 32GB Graphics Card` took
   * `ASUS ROG Strix Scar 18 Laptop … 24GB Nvidia GeForce RTX 5090 Graphics`
   * at **17,449 SAR** against an 11,499 reference. Every token agreed —
   * the listing really does contain an RTX 5090 — and the price-sanity floor
   * could not help, because 1.52× a reference is not implausibly *cheap*.
   *
   * Only types that are genuinely exclusive and unlikely to collide through an
   * Arabic synonym are listed. `tv` and `monitor` are deliberately absent:
   * both render as «شاشة», so an Arabic TV listing would conflict with a `tv`
   * query on the strength of the translation alone.
   */
  /**
   * `pc` and `desktop` sit **after** `laptop`, and the order is the rule.
   *
   * noon answers `NVIDIA GeForce RTX 4070 12GB Graphics Card` with
   * `BOLT Customized Gaming PC,Core i7-14700KF/32GB RAM/1TB SSD/12GB GeForce
   * RTX 4070 Graphics Card` at **10,222 SAR**, and the RTX 4060 query with the
   * same seller's other build at 4,222. Every token agrees — the machine really
   * does contain the card — and the price-sanity floor cannot help, because
   * 3.9× a reference is not implausibly cheap. This is the `laptop` case the
   * type group was written for, in a second chassis.
   *
   * `productLines` returns the **first** word it finds per group, so a listing
   * naming two of them resolves to whichever is listed earlier. That is what
   * makes this safe in Arabic without a new mapping: `pc` already carries
   * «كمبيوتر»/«حاسوب» in `tokenVariants`, and «كمبيوتر محمول» is literally how
   * Arabic writes *laptop* — so a bare `pc` entry ahead of `laptop` would have
   * conflicted every Arabic laptop listing with a `laptop` query. Behind it,
   * «كمبيوتر محمول» resolves to `laptop` and only a machine that says PC and
   * never says laptop reads as one. `card` stays first for the same reason: a
   * genuine `Graphics Card for Desktop PC` resolves to `card`.
   *
   * Measured before shipping: of 12 real cached titles containing "PC", ten are
   * peripherals advertising compatibility (`Gaming Mouse for PC`, `Headset For
   * PC`) whose queries name no type word at all, so the rule stays silent on
   * every one. `computer` is deliberately **not** listed — it appears in
   * compatibility copy far more often than as a product type
   * (`for Laptop/PC Desktop Computer/CPU`).
   */
  ["card", "laptop", "ssd", "hdd", "console", "vacuum", "pc", "desktop"],

  /**
   * Accessory types, which are lines in exactly the same sense.
   *
   * `accessories` is the worst category measured — 27 of its classified rows
   * are wrong — and the largest tractable share is one accessory answering a
   * query for a *different kind* of accessory. The family guard cannot see it:
   * it only asks whether the query wants an accessory at all, and here both
   * sides do. Jarir answered `Anker Nano 3 30W USB-C **Charger**` with an
   * `Anker 30W PD **Power Bank**, 20000 mAh`; noon answered `Apple **Smart
   * Folio**` with the `Magic **Keyboard** Folio`, and `Apple **Pencil** Pro`
   * with a trifold **stand**.
   *
   * Both sides must name a type, as everywhere else in this table — an
   * accessory listing that names none stays silent, which is what keeps the
   * generically-titled rows matching.
   *
   * `case`/`cover`/`folio`/`sleeve` share one entry because stores use them
   * interchangeably for the same object, and splitting them rejected a real
   * cell in testing. `keyboard` is here as a *type*, which is not the same as
   * putting it in `ACCESSORY_TERMS` — that set decides site-search family
   * routing for all 28 catalogue keyboards and is measured separately.
   */
  [
    "case", "جراب", "cover", "غطاء", "folio", "فوليو", "sleeve", "حافظه",
    "charger", "شاحن",
    "powerbank", "باور",
    "cable", "كيبل",
    "stand", "حامل",
    "hub", "موزع",
    "protector", "واقي",
    "keyboard", "كيبورد",
    "pencil", "قلم", "stylus",
    "backpack", "حقيبه",
    "mount", "قاعده",
  ],

  /**
   * Sub-lines within one brand — the **contradiction subset** of the 41
   * "line-word" conflations, and deliberately only that subset.
   *
   * The whole group is one shape: the query names a line, the listing names a
   * *different* line of the same maker, and coverage forgives the swap because
   * the missing word is worth exactly one token out of six. `HUAWEI Mate 70
   * Pro` took a `Pura 70 Pro`, `Dell Vostro 3520` took an `Inspiron 15 3520`,
   * `Marshall Emberton III` took a `Stanmore III`.
   *
   * What is **not** here is the far larger half of those 41, where the query
   * names a line and the listing simply does not — `SteelSeries Apex Pro TKL
   * Gen 3 Keyboard` against `SteelSeries Apex Pro TKL Gen 3` differs by a
   * category noun a store is free to drop. `productLine` only fires when both
   * sides name a line, so absence stays silent, which is the property that
   * makes this safe to extend and unsafe to generalise.
   *
   * Every word is a proper noun or a device type. Generic adjectives were
   * tried and left out: `mechanical` (MX Keys S vs MX Mechanical) and `wireless`
   * appear in half the peripheral titles in the catalogue.
   */
  ["mate", "pura", "nova"],
  ["xps", "inspiron", "vostro", "latitude", "alienware"],
  ["emberton", "stanmore", "woburn", "acton"],
  ["master", "anywhere", "lift", "ergo"],
  ["deathadder", "viper", "basilisk", "naga", "cobra"],
  ["virtuoso", "void"],
  ["venu", "instinct", "fenix", "forerunner", "vivoactive"],
  ["elements", "passport"],
  ["magnifica", "dedica", "eletta"],
  ["pencil", "keyboard", "mouse", "adapter"],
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
export function productLines(tokens: string[], name: string): Map<number, string> {
  const found = new Map<number, string>();
  const tokenSet = new Set(tokens);
  const text = normalize(name);
  for (let group = 0; group < PRODUCT_LINE_GROUPS.length; group += 1) {
    for (const word of PRODUCT_LINE_GROUPS[group]) {
      if (matchesToken(word, tokenSet, text)) {
        found.set(group, word);
        break;
      }
    }
  }
  return found;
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

    /**
     * The remaining catalogue brands. Listed as the token they actually
     * **tokenise to**, which is not always the brand as written: `8BitDo`
     * splits into `8` + `bitdo`, `G.SKILL` into `g` + `skill`, `Insta360` into
     * `insta` + `360`, `De'Longhi` into `de` + `longhi`. The set is a token
     * set, so the brand-as-spelled never matched for any of these.
     */
    "honor", "vivo", "oneplus", "nothing", "motorola", "infinix", "tecno",
    "gigabyte", "amazon", "sennheiser", "beats", "marshall", "sonos", "edifier",
    "aoc", "benq", "shark", "valve", "meta", "bitdo", "secretlab", "dxracer",
    "cougar", "turtle", "garmin", "amazfit", "fitbit", "nvidia", "zotac", "amd",
    "intel", "skill", "asrock", "noctua", "deepcool", "nzxt", "lian", "western",
    "wd", "crucial", "sandisk", "xgimi", "fujifilm", "gopro", "dji", "insta",
    "dyson", "roborock", "ninja", "kitchenaid", "nespresso", "longhi",
    "breville", "spigen", "uag", "otterbox", "esr", "tomtoc", "belkin",
    "whitestone", "paperlike", "ugreen", "satechi", "lamicall", "targus",
    "xbox", "playstation", "alienware", "redmi", "poco",

    /**
     * Television makers. See the note beside their transliterations above:
     * four TV captures, 42 accepted rows, 34 of them the wrong product.
     *
     * `classpro` is listed only in its fused spelling. The brand also writes
     * itself "Class Pro", and `class` is a common noun (an SD card's speed
     * class) while `pro` is a `MODEL_QUALIFIERS` entry — so the spaced form is
     * unreachable here by the same rule that keeps **Cooler Master** out.
     *
     * Three of the brands originally proposed for this list were measured
     * against the 1,187 captured titles and rejected:
     *
     *  • **Sharp** — `sharp` occurs in `WATCH GT 5 Pro 46 mm Smartwatch,
     *    **Sharp**-Edged Design`, which is Huawei's own listing and a
     *    *correct* accepted cell today. Adding it rejects the watch against
     *    itself. Exactly the Cooler Master shape.
     *  • **General Supreme** — both words are ordinary. `general` already
     *    appears inside a Fujifilm case listing.
     *  • **DTD** — occurs only fused (`DTD55QLED120HZ`), never as a token, so
     *    the entry would be unreachable the way `5g` and `i5` are.
     */
    "skyworth", "haier", "toshiba", "nikai", "dansat", "sansui", "konka",
    "changhong", "seren", "classpro",
  ].flatMap((brand) => tokenVariants(brand)),
);

/**
 * Brands whose only distinctive token is an ordinary word, left out on purpose.
 *
 * `BRAND_TOKENS` does two things to a token: it makes the token free on the
 * coverage side (`present()` returns true for any brand word) and it makes the
 * token *conflicting* on the listing side. Both are wrong for a common noun.
 *
 *  • **Cooler Master** — `cooler` is a CPU cooler and `master` is
 *    `Logitech MX Master`. Adding either would reject the MX Master against
 *    every MX listing.
 *  • **Instant Pot** — `pot` is a cooking vessel, `instant` is marketing copy.
 *  • **Rain Design** — `design` appears in a third of peripheral titles.
 *
 * Arabic is skipped for two more, for the same class of reason:
 *
 *  • **Gigabyte** — «جيجابايت» is the Arabic *capacity unit*. Mapping the brand
 *    to it would make every `128 جيجابايت` listing carry a Gigabyte brand token
 *    in its identity and conflict with every non-Gigabyte query.
 *  • **OnePlus / DJI / Secretlab** — the Arabic is two tokens («ون بلس»،
 *    «دي جي اي») and a slot key is one, the same limitation Huawei's `GT` has.
 *
 * A brand left out costs a rejection that should have fired; a common noun
 * added costs a rejection that should not have. The second is worse.
 */

/**
 * Brands that make the parts inside other brands' products.
 *
 * The brand rule treats these asymmetrically — see the note at its call site
 * in `priceFetcher.ts`. Listed separately rather than inferred, because the
 * distinction is about what the *catalogue* is selling, not about the token.
 */
export const COMPONENT_VENDORS: Set<string> = new Set(
  ["intel", "amd", "nvidia"].flatMap((brand) => tokenVariants(brand)),
);

/**
 * Words naming a console edition, which only distinguish when the query names
 * one. See the note at the `extraQualifier` check in `priceFetcher.ts`.
 */
export const EDITION_QUALIFIERS: Set<string> = new Set(
  ["digital", "disc"].flatMap((word) => tokenVariants(word)),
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
/**
 * Name tokens that only ever appear under one brand in the catalogue.
 *
 * Amazon states the brand in a separate field, not the title: `Galaxy S25 Cell
 * Phone, 128GB AI Smartphone` names no Samsung, `AirPods Max Wireless Over-Ear
 * Headphones` names no Apple, `Cloud III Wireless` names no HyperX. That is
 * exactly why brand matching is *soft* in `explainMatch` — and it means a
 * confidence rule that asks the title to state the brand would mark most of one
 * whole store as unconfirmed, on the store that is often the cheapest.
 *
 * A line word answers it instead. `airpods` belongs to Apple and nobody else,
 * `galaxy` to Samsung, `ornata` to Razer — so a listing that confirms the line
 * has confirmed the maker just as firmly as one that prints the brand. Derived
 * from the catalogue rather than listed, so it stays true as products are added,
 * and restricted to tokens seen under exactly one brand: `pro`, `wireless` and
 * `gaming` are shared by dozens and name nothing.
 */
export const BRAND_EXCLUSIVE_TOKENS: Map<string, string> = (() => {
  /**
   * A word that describes a **screen** is a technology, not a maker.
   *
   * `QLED` is the whole reason this exists. The catalogue writes Samsung's
   * televisions as `Samsung 55" QLED 4K Q60D` and everyone else's under their
   * own marketing word — Hisense `ULED`, TCL `QD-Mini LED` — so the dominance
   * test saw `qled` under one brand and read it as **evidence of Samsung**. In
   * the world it is a panel type every manufacturer sells. Counting only
   * titles that *lead* with a known brand, i.e. that maker's own listing:
   *
   *     qled -> samsung 13 · hisense 10 · tcl 7 · skyworth 6 · seren 1 · haier 1
   *
   * Samsung's share is 34%. That mis-inference is what let amazon's unbranded
   * `55 inch QLED 4K Smart TV 55E7Q,HSR` — a **Hisense**, confirmed by its own
   * URL slug — confirm "brand" against a Samsung query, reach `high`
   * confidence, and take «السعر الأرخص» at 1,499 SAR.
   *
   * Derived, not listed, exactly like the map it filters: any token the
   * catalogue uses in a `specs.display` string is describing the panel. That
   * removes `qled`, `qned`, `crystal`, `neo`, `oled`, `retina`, `liquid`,
   * `mini` and `led`, and correctly leaves `galaxy`, `frame`, `bravia`,
   * `uled` and `nanocell` alone — those are named in products, never in a
   * display spec.
   *
   * The direction is safe by construction: removing a token can only move a
   * row from `high` to `medium`, never the other way, so the worst case is a
   * correct price shown under «تطابق محتمل» instead of headlined. Measured
   * over the captured corpus, **17 rows lose brand confirmation and every one
   * is hand-classified wrong; zero correct cells are demoted.**
   */
  const displayVocab = new Set(
    PRODUCTS.flatMap((product) =>
      tokenizeForMatch(String(product.specs?.display ?? "")).map(canonicalToken),
    ),
  );

  const usage = new Map<string, Map<string, number>>();
  for (const product of PRODUCTS) {
    const brand = normalize(product.brand);
    for (const token of new Set(tokenizeForMatch(product.name).map(canonicalToken))) {
      let counts = usage.get(token);
      if (!counts) usage.set(token, (counts = new Map()));
      counts.set(brand, (counts.get(brand) ?? 0) + 1);
    }
  }

  const exclusive = new Map<string, string>();
  for (const [token, counts] of usage) {
    // A single letter or a bare number is never evidence of a maker, however
    // exclusive the catalogue happens to make it look.
    if (token.length < 3 || /^\d+$/.test(token)) continue;
    // ...and neither is the name of a panel technology. See above.
    if (displayVocab.has(token)) continue;

    /**
     * **Dominance, not strict exclusivity.** `galaxy` names 52 Samsung products
     * and one colour — `Microsoft Xbox Series X 2TB **Galaxy** Black` — and
     * under a strict rule that single mention disqualified the most
     * brand-specific word Samsung has. A colour, a finish or a marketing
     * adjective borrowed by one other product must not erase the signal, while
     * a genuinely shared word (`evo` across MSI, Secretlab, Lian Li, Samsung and
     * LG; `titan` across MSI and Secretlab) still has to fail.
     */
    const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
    const [brand, top] = [...counts.entries()].reduce((a, b) => (b[1] > a[1] ? b : a));
    if (top / total >= 0.9) exclusive.set(token, brand);
  }
  return exclusive;
})();

/**
 * Words that name the *class* of thing, not the instance.
 *
 * Used by `coverage`'s `discriminating` set only, never to change a score — a
 * category noun stays a required token and still contributes to coverage. What
 * it must not do is stand in as evidence that a listing is about *this* product,
 * because every competitor in the category carries it and so do rows from other
 * categories.
 *
 * `Intel Core i5-14600K Processor` is the case that named this. Its `baseModel`
 * is `processor`, and amazon's `Galaxy A36 5G, Android Smartphone, 128GB
 * Storage, 8GB RAM, …` states "Processor" further along the title, so the
 * required token was satisfied by a **phone**, `core` was satisfied by "Octa
 * Core", and the row scored 0.800. 42 catalogue products carry a category noun
 * as their `baseModel`, so this is a class rather than two CPUs.
 *
 * Deliberately hand-listed rather than derived by frequency, because frequency
 * does not separate the two kinds: `iphone` appears in 23 product names and is
 * the most discriminating token there is, while `processor` appears in 5 and is
 * worth nothing. The distinction is semantic, which is also why `NOISE_TOKENS`
 * next door is hand-listed.
 *
 * Arabic alongside English as usual — «معالج» and «لوحه مفاتيح» are what
 * amazon.sa prints, and an English-only list would leave the rule silent on the
 * one store that answers in Arabic.
 */
export const CATEGORY_NOUNS: Set<string> = new Set(
  [
    "processor", "cpu", "keyboard", "mouse", "monitor", "headset", "headphones",
    "earbuds", "speaker", "laptop", "tablet", "camera", "charger", "cable",
    "controller", "printer", "router", "ssd", "hdd", "drive", "adapter",
    "powerbank", "chair", "desk", "cooler", "psu", "motherboard", "console",
    "sleeve", "backpack", "stand", "hub", "tracker", "pad", "case", "smartphone",
    "phone", "smartwatch", "display", "card", "combo", "wheel",
  ].flatMap((word) => tokenVariants(word)),
);

export const NOISE_TOKENS: Set<string> = new Set([
  // Connectivity every unit in the class has anyway.
  "wifi", "wi", "fi", "5g", "4g", "lte", "gsm",
  "واي", "فاي",
  // Packaging and revision words. "PlayStation 5 Slim Disc **Edition**" is the
  // same console as "... Disc **Version**"; `disc` is what distinguishes it.
  "edition", "version", "gen", "generation", "model",
  "اصدار", "نسخه",
  /**
   * Panel type and resolution class, when the *catalogue name* states them.
   *
   * `BenQ GW2790 27" IPS 100Hz` is seven identity tokens, of which a store
   * prints four: Jarir sells it as `BenQ GW2790 27 Monitor` and the missing
   * `ips`/`100`/`hz` scored it 0.57, under the 0.65 floor. A correct listing,
   * from the store the catalogue took the SKU from, with no price.
   *
   * This is the rule the file already states — "specs are conflict checks,
   * never requirements" — applied to the specs that leaked into a name rather
   * than a spec field. Nothing is lost by dropping them: no rule ever *rejected*
   * on a resolution class, so they only ever spent score.
   *
   * `oled` and `qled` are deliberately **not** here. They name 21 catalogue
   * products where the panel *is* the product — an OLED TV and its QLED sibling
   * are different models at very different prices — and the same word that is
   * noise on a monitor is the identity on a television.
   */
  "ips", "fhd", "qhd", "uhd",
  /**
   * The size *word*, not the size. `spellOutInches` turns `43"` into
   * `43 inch` so the number gets an `inch:` slot to be compared in; the word
   * itself must not become a required token on the 85 products that state a
   * size, because a store is free to write `43 A6N` with no unit at all.
   * `numberSlots` reads raw tokens, so the conflict check is unaffected.
   */
  "inch", "بوصه", "انش",
]);

/** Storage / memory units, in both languages. */
export const CAPACITY_UNITS: Record<string, string> = {
  gb: "gb",
  جيجابايت: "gb",
  جيجا: "gb",
  قيقابايت: "gb",
  tb: "tb",
  /**
   * `t` is deliberately **not** here, and neither is `g`.
   *
   * Reading a bare `t` as a capacity unit globally makes `Xiaomi 14T Pro` claim
   * a 14TB capacity, which strips `14` and `t` out of the query's identity
   * tokens — `no-identity` then has nothing left to require and a
   * `Fit Pro – True Wireless Earbuds` row answers the phone. One assertion
   * already in this file caught it.
   *
   * `g` fails the same way one step earlier: 24 catalogue phones carry a `5G`,
   * which would become a "5GB" capacity and stop each of them matching any
   * listing that omits the 5G — the `networkTokenIndexes` defect replayed.
   *
   * The short forms are resolved in `isCapacityNotation` instead, against the
   * capacity the *other* side states, where they cannot invent an identity.
   */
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
export const COMPONENT_MARKERS: Record<string, string> = {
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

/**
 * How many digits each component marker's number may have.
 *
 * `m` is Apple silicon and Apple has shipped M1 through M5 — one digit. The
 * marker matched any run of digits, so `Logitech **M331** Silent Plus Mouse`
 * was read as a chip: both `m` and `331` were struck out as a component, the
 * query was left with *no numbers at all*, and the model-number rule could not
 * fire. `B330 Silent Plus Wireless Optical Mouse` then answered it.
 *
 * Everything else keeps the open-ended form — `RTX 4060`, `Ryzen 7`,
 * `Snapdragon 8` — where the number genuinely varies in length.
 */
function isChipNumber(marker: string, value: string): boolean {
  return marker === "applem" ? /^\d$/.test(value) : /^\d+$/.test(value);
}

/** `["ryzen","7","rtx","4060"]` → `{ryzen7, rtx4060}`. */
export function extractComponents(tokens: string[]): Set<string> {
  const found = new Set<string>();
  for (let i = 0; i < tokens.length; i += 1) {
    const marker = COMPONENT_MARKERS[tokens[i]];
    if (!marker) continue;
    // `i7` already encodes its number; the rest take the token after them.
    if (/^corei\d$/.test(marker)) {
      found.add(marker);
    } else if (i + 1 < tokens.length && isChipNumber(marker, tokens[i + 1])) {
      found.add(`${marker}${tokens[i + 1]}`);
    }
  }
  // The bare `i5` form, which tokenises apart and so never reaches the table
  // above. Emitted in the table's own shape so an i5 listing conflicts with an
  // i7 query exactly like `ryzen5` conflicts with `ryzen7`.
  const core = intelCoreIndex(tokens);
  if (core !== -1) found.add(`corei${tokens[core + 1]}`);

  /**
   * The CPU's own model number — `Ryzen 7 **9800**X3D`, `i5-**14600**K`.
   *
   * `numberSlots` cannot separate these. Both sides key the model number under
   * the letter that follows it, and `X3D` then donates a `3` to that same
   * slot: `x:{9800,3}` against `x:{7800,3}` agrees on the 3 and the real
   * conflict never gets a vote — the "one agreeing number is not agreement"
   * failure, one level down. Intel is worse still, keying `14600` under `k`
   * and `12400` under `f`, which are not even the same slot.
   *
   * A processor's model number is what names it, so it belongs with the other
   * component conflicts, where the comparison is within one family and a
   * stated difference rejects outright.
   */
  for (let i = 0; i < tokens.length; i += 1) {
    const marker = tokens[i] === "i" ? "corei" : COMPONENT_MARKERS[tokens[i]];
    if (marker !== "ryzen" && marker !== "corei") continue;
    if (!/^\d$/.test(tokens[i + 1] ?? "") || !/^\d{4,5}$/.test(tokens[i + 2] ?? "")) continue;
    found.add(`${marker}model${tokens[i + 2]}`);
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
 * Ordinal endings. `7th` is a **generation**, not a model suffix.
 *
 * amazon.sa titles Apple's line by ordinal — `2024 iPad mini (Wi-Fi, 256GB) -
 * Blue (7th generation)` — which `modelSuffixes` read as a suffix the query had
 * not asked for, exactly the shape `16e` exists to catch. All **eight** genuine
 * iPad mini 7 rows on one live amazon page were rejected on it, the product's
 * whole amazon presence, and the same pattern covers every "(2nd generation)",
 * "3rd Gen" and "10th Generation" Apple, Kindle and Echo listing that store
 * writes.
 *
 * The generation itself is not lost by ignoring the ordinal: `7th` still
 * tokenises to `7` + `th`, so `numberSlots` keys the 7 and `model-number`
 * compares it — which is why amazon's `2021 iPad mini … 6Th Generation` is
 * still rejected, on `model-number`, as it should be.
 *
 * Arabic writes ordinals as words («الجيل السابع»), so there is no digit-plus-
 * suffix form to pair here — the rule reads a *shape*, not a vocabulary.
 */
const ORDINAL_SUFFIXES = new Set(["st", "nd", "rd", "th"]);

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
    if (NUMERIC_UNITS.has(match[2]) || ORDINAL_SUFFIXES.has(match[2])) continue;
    found.add(`${match[1]}${match[2]}`);
  }
  return found;
}

/**
 * `i5-12450H` — Intel's own shorthand, and the shape none of the above sees.
 *
 * `tokenizeForMatch` splits every digit/letter run, so `i5` arrives as `i` +
 * `5` and the literal `i5` key can never match. That made the whole
 * `i3`/`i5`/`i7`/`i9` block in `COMPONENT_MARKERS` dead code, and left
 * `cpuFamily` returning undefined for any listing that writes the chip without
 * the word "Core": Amazon's `IdeaPad Slim 3 15IAH8 | 15.6" FHD | i5-12450H`
 * answered a **Ryzen** query, because the rule needs a family on both sides
 * and only found one.
 *
 * `Corei7-13620H` already worked — it tokenises to `corei` + `7`, which the
 * table does list. The bare form is the gap.
 */
function intelCoreIndex(tokens: string[]): number {
  return tokens.findIndex(
    (token, i) => token === "i" && /^[3579]$/.test(tokens[i + 1] ?? ""),
  );
}

/** Which CPU family a name declares, if any. */
export function cpuFamily(tokens: string[]): string | undefined {
  const set = new Set(tokens);
  for (const [family, words] of Object.entries(CPU_FAMILIES)) {
    if (words.some((word) => set.has(normalize(word)))) return family;
  }
  return intelCoreIndex(tokens) === -1 ? undefined : "intel";
}

/** Indexes of tokens belonging to a component phrase, so identity skips them. */
export function componentTokenIndexes(tokens: string[]): Set<number> {
  const indexes = new Set<number>();
  for (let i = 0; i < tokens.length; i += 1) {
    const marker = COMPONENT_MARKERS[tokens[i]];
    if (!marker) continue;
    indexes.add(i);
    if (!/^corei\d$/.test(marker) && i + 1 < tokens.length && isChipNumber(marker, tokens[i + 1])) {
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
/**
 * Units that make a good slot key — deliberately **not** `NUMERIC_UNITS`.
 *
 * `NUMERIC_UNITS` exists to stop `modelSuffixes` reading `128gb` as a model
 * variant, so it contains every unit letter including the bare `m`, `g` and
 * `l`. Reused here it was actively harmful: Jarir writes
 * `MacBook Air Laptop, …, 13.6", M4, 16 GB RAM`, whose `6` is followed by
 * `m` — giving `m:6` against a query's `m:14` from `14" M4`, and rejecting
 * four MacBooks against their own listings. Apple silicon is `COMPONENT_MARKERS`
 * business and a screen size is not a metre.
 *
 * Only units that genuinely qualify a *distinguishing* number are listed:
 * case and screen size, refresh rate, resolution class (`4K`/`8K`), power and
 * battery capacity.
 */
export const SLOT_UNITS = new Set([
  "mm", "cm", "inch", "بوصه", "انش", "hz", "khz", "mhz", "ghz", "k", "w", "mah", "wh",
]);

/**
 * Product-type nouns that stand in for the unit, and the unit they mean.
 *
 * Jarir drops the unit and keeps the category noun: `Apple Watch Series 11 **46
 * Smartwatch**, GPS, Jet Black Aluminum Case`. The catalogue writes the same
 * watch as `Apple Watch Series 11 46mm GPS`, so one side keyed `mm:46` and the
 * other `smartwatch:46` — two slots that can never meet, and absence is
 * silence. Nothing compared the case sizes at all, so a 46 answered a 42 query
 * and back. Same shape as the `43"` vs `50 Inch` gap, one level further along:
 * there the *spelling* of the unit differed, here the unit is simply absent and
 * the noun is standing where it was.
 *
 * Only a noun that can never be followed by a *generation* belongs here.
 * `smartwatch` qualifies: every generation the catalogue stocks is written
 * before it (`Watch Series 11`, `Galaxy Watch8`), never after. Bare `watch`
 * does **not** — `Galaxy Watch 8` is a generation, and mapping it would compare
 * an 8 against a 44 and empty the category the other way. That asymmetry is the
 * whole reason this is a two-entry map and not a rule about category nouns.
 *
 * No Arabic entry, and it is a real gap rather than an oversight: «ساعة ذكية»
 * is two tokens against a one-token key, the same limitation recorded for
 * «جي تي». An Arabic title stating «46 ملم» is unaffected — it has its unit.
 */
const SIZE_NOUNS: Record<string, string> = { smartwatch: "mm" };

export function numberSlots(tokens: string[]): Map<string, Set<string>> {
  const skip = capacityTokenIndexes(tokens);
  for (const index of componentTokenIndexes(tokens)) skip.add(index);

  const slots = new Map<string, Set<string>>();
  /**
   * From **0**, not 1, and rule 1 below is the whole reason.
   *
   * This loop started at 1 because two of the three qualifier rules read
   * `tokens[i - 1]`. The first does not — a unit *following* the number names
   * it, and needs nothing before it — so starting at 1 made that branch
   * unreachable at index 0 and a title leading with its screen size stated no
   * size at all. amazon writes televisions exactly that way:
   * `75 Inch QLED TV, Q60D, …` keyed `q:60` and `qa:75` but **no `inch`**, so
   * a 75-inch set answered a 55-inch query with every other rule agreeing —
   * the model code genuinely matches, because it genuinely is a Q60D.
   *
   * 41 of 1,189 captured titles are in this shape, and 32 of the 50 rows on
   * one amazon TV page. **0 of 681 catalogue names lead with a number**, so
   * this can only ever add a slot to the *listing* side: it can reject more,
   * never accept more, which is the safe direction for a change nobody can
   * exhaustively re-measure.
   *
   * Index 0 reaches rule 1 only. `previous` is `undefined` there, so rule 2's
   * digit test is false and rule 3 yields `undefined` — both fall through to
   * the `continue` below rather than inventing a slot out of nothing.
   */
  for (let i = 0; i < tokens.length; i += 1) {
    const value = tokens[i];
    if (skip.has(i) || !/^\d+$/.test(value)) continue;
    // A year dates the product; it does not identify the model.
    if (/^(19|20)\d{2}$/.test(value)) continue;
    const previous = tokens[i - 1];
    const next = tokens[i + 1];

    /**
     * What the number qualifies, in priority order.
     *
     * 1. **A unit that follows it.** `46mm` is a case size and `144 Hz` is a
     *    refresh rate; both are qualified by the word *after* them, and keying
     *    on the word before produced two opposite failures. `Series 10 46mm`
     *    left the case size unslotted entirely, so a 42mm answered a 46mm
     *    query — while `4K OLED, 144 Hz` invented an `oled:144` slot that
     *    collided with the `oled:4` of a `4K OLED` query and rejected a
     *    Samsung S90D against its own listing.
     * 2. **The word after it, when the word before is another number.**
     *    `Ryzen 7 9800X3D` and `Surface Laptop 7 15"` both put a number in
     *    front of the one that identifies the model. Skipping those outright
     *    was the old rule and it exempted every CPU model number and screen
     *    size from comparison.
     * 3. **The word before it** — the ordinary case, `Series 10`, `iPhone 16`.
     *
     * A number with nothing usable on either side qualifies nothing and is
     * left to the coverage score, as before.
     */
    let qualifier: string | undefined;
    if (next && SLOT_UNITS.has(next)) qualifier = next;
    // `previous` is genuinely undefined at index 0, and both remaining rules
    // need it. Written out rather than left to `test(undefined)` coercing to
    // the string "undefined" — that works, and reads like an accident.
    else if (previous === undefined) qualifier = undefined;
    else if (/^\d+$/.test(previous)) qualifier = next && !/^\d+$/.test(next) ? next : undefined;
    else qualifier = previous;
    if (!qualifier) continue;

    // The smallest variant is an arbitrary but stable choice of canonical form;
    // all that matters is that both sides pick the same one. A product-type
    // noun standing in for a unit keys to the unit, so `46 Smartwatch` and
    // `46mm` land in the same slot.
    const key = SIZE_NOUNS[canonicalToken(qualifier)] ?? canonicalToken(qualifier);
    if (!slots.has(key)) slots.set(key, new Set());
    slots.get(key)!.add(value);
  }
  return slots;
}

/**
 * Model codes of the shape `<letter><digits>`, keyed by the word they follow.
 *
 * `Galaxy S25` and `Galaxy A36` both hang their identity on one letter plus a
 * number, so `numberSlots` keys them `s:25` and `a:36` — two slots that can
 * never meet, and absence is silence. A live noon page answered
 * `Samsung Galaxy S25 128GB` with a **Galaxy A36 at 1025 SAR** straight through
 * that gap, and Amazon's page for the same query admitted five Galaxy A57/A37
 * rows at 0.667, all cheaper than the genuine S25, with only the score tier
 * keeping them off the card. This is the `43"`-versus-`50 Inch` shape one level
 * down: not missing vocabulary, but one field landing in two different slots.
 *
 * Keying `s25` and `a36` both under `galaxy` puts them in one place. It is a
 * separate field rather than a change to `numberSlots` for a reason that cost
 * eight assertions to learn: re-keying there fuses **Apple silicon** into the
 * product's own slot, so a listing's `iPad mini A17 Pro` reads `mini:a17` and
 * contradicts an `iPad mini 7` query's `mini:7`. Here the two live in different
 * maps, and the rule below only speaks when *both* sides name a code — an
 * `iPad mini 7` query has no letter code at all, so the listing's `A17` finds
 * nothing to contradict, exactly as CLAUDE.md requires.
 *
 * Fails safe in the direction that matters: a listing writing `Samsung S25`
 * with no line word keys `samsung:s25`, which does not meet `galaxy:s25`. A
 * catch is lost, never a wrong rejection invented.
 */
export function letterCodes(tokens: string[]): Map<string, Set<string>> {
  const skip = capacityTokenIndexes(tokens);
  for (const index of componentTokenIndexes(tokens)) skip.add(index);

  const codes = new Map<string, Set<string>>();
  for (let i = 2; i < tokens.length; i += 1) {
    const value = tokens[i];
    if (skip.has(i) || !/^\d+$/.test(value)) continue;
    if (/^(19|20)\d{2}$/.test(value)) continue;

    const letter = tokens[i - 1];
    const head = tokens[i - 2];
    // One letter, and a word — not another number — naming what it belongs to.
    if (letter.length !== 1 || !/^[a-z]$/.test(letter)) continue;
    if (/^\d+$/.test(head)) continue;
    // A unit after the number means the number is a measurement, not a model:
    // `Series 10 46mm` must not read the `46` as a code behind some letter.
    if (SLOT_UNITS.has(tokens[i + 1] ?? "")) continue;

    const key = canonicalToken(head);
    if (!codes.has(key)) codes.set(key, new Set());
    codes.get(key)!.add(`${letter}${value}`);
  }
  return codes;
}

/**
 * The smallest variant, as a stable canonical form. Arbitrary — all that
 * matters is that both sides of a comparison pick the same one.
 */
function canonicalToken(token: string): string {
  return [...tokenVariants(token)].sort()[0];
}

/**
 * The same idea as `numberSlots`, applied to words instead of digits — and
 * with the vocabulary **derived from the catalogue** rather than hand-listed.
 *
 * `HyperX Cloud III` was answered by `HyperX Cloud Jet Wireless Gaming Headset`
 * at a perfect score. Every rule stayed silent for the same reason: the word
 * that distinguishes the two is `jet`, which appears in no product, in no
 * vocabulary table, and in no list anyone could have written — because it names
 * a model the catalogue does not stock. A flat set of "line words" cannot
 * contain a word nobody has seen, so no amount of curation reaches this.
 *
 * Keying by the **head** does. Within one brand+category family, a token that
 * two products share and then diverge after is naming a line: HyperX headphones
 * give `Cloud III` and `Cloud Stinger 2`, so `cloud` is a head and whatever
 * follows it is that product's value for it. `cloud:iii` against `cloud:jet` is
 * then an ordinary slot contradiction, and it works on a value the catalogue has
 * never contained. The rule completes itself as products are added.
 *
 * Three filters, each of which cost a real cell when it was missing:
 *
 *  • **A brand is not a head.** Families are keyed by brand, so the brand token
 *    is constant inside one and *always* looks like it discriminates. It is a
 *    derivation artefact: `samsung:galaxy` against amazon's
 *    `Samsung Smartphone Galaxy S25` would read `samsung:smartphone` and reject
 *    the phone against its own listing. Same for `MODEL_QUALIFIERS`, which
 *    already reject in both directions and would be counted twice here.
 *
 *  • **A head must be specific**, measured as the number of families the token
 *    appears in anywhere in the catalogue. A line word is brand-specific by
 *    nature — `cloud` is in 1 family, `alloy` 1, `osmo` 1 — while `wireless` is
 *    in 29 and `gaming` in 17. That is the same signal CLAUDE.md records for
 *    sub-lines ("generic adjectives were tried and reverted"), except counted
 *    rather than judged, so it stays true as the catalogue grows.
 *
 * A **value** is then read only in the two cases where it means something, and
 * this is the half that keeps the rule from manufacturing empty cells:
 *
 *  • a value the catalogue already gives this head — `cloud:iii`, `slim:dig` —
 *    where agreement and contradiction are both real;
 *  • a word **no vocabulary table here has ever had to name**, which is the
 *    whole point: `jet` and `flight` name lines nobody stocks, and they are
 *    exactly what no hand-written list can hold.
 *
 * Everything in between is store padding and stays silent. `PlayStation 5 Slim
 * **Console** Blu-ray Edition` puts a category noun where a line word goes, and
 * reading it as one rejected three genuine consoles. Testing product names
 * alone was not enough to stop it: no catalogue *name* contains "console", so
 * the word read as unseen. It is in `TRANSLITERATIONS` — every common noun a
 * store prints has had to be listed somewhere by now — and that is the test
 * that separates a padding noun from a model nobody stocks.
 *
 * Absence is still silence, as everywhere else: `wordSlots` is compared by the
 * same loop `numberSlots` is, so a head the listing states no value for never
 * rejects. Numbers are left alone — `Cloud 2` yields a *number* slot, so it can
 * never be read as contradicting `Cloud III` on a roman/arabic spelling.
 */
const HEAD_SPREAD_LIMIT = Number(process.env.MATCH_HEAD_SPREAD_LIMIT ?? 3);

const { DISCRIMINATING_HEADS, HEAD_FAMILIES } = (() => {
  const spread = new Map<string, Set<string>>();
  const names: Array<{ family: string; tokens: string[] }> = [];

  for (const product of PRODUCTS) {
    const family = `${product.brand}|${product.category}`;
    const tokens = tokenizeForMatch(product.name).map(canonicalToken);
    names.push({ family, tokens });
    for (const token of tokens) {
      let seen = spread.get(token);
      if (!seen) spread.set(token, (seen = new Set()));
      seen.add(family);
    }
  }

  const specific = (token: string) => (spread.get(token)?.size ?? 0) <= HEAD_SPREAD_LIMIT;
  /**
   * The spread test is for **heads only**. Applied to values it removed the
   * pair the rule exists for: `iii` is a generation numeral shared by
   * `Cloud III`, `PowerLine III` and `QuietComfort` across four families, so it
   * failed as "generic", `cloud` was left with one value, and stopped
   * discriminating. A value is judged by which head it follows, not by how
   * common it is.
   */
  const valueShaped = (token: string) =>
    token.length >= 2 && !/^\d+$/.test(token) && !NOISE_TOKENS.has(token);
  const headShaped = (token: string) =>
    token.length >= 3 &&
    !/^\d+$/.test(token) &&
    specific(token) &&
    !BRAND_TOKENS.has(token) &&
    !MODEL_QUALIFIERS.has(token) &&
    !NOISE_TOKENS.has(token);

  // family -> head -> the values products in that family give it.
  const byFamily = new Map<string, Map<string, Set<string>>>();
  for (const { family, tokens } of names) {
    for (let i = 0; i < tokens.length - 1; i += 1) {
      if (!headShaped(tokens[i]) || !valueShaped(tokens[i + 1])) continue;
      let heads = byFamily.get(family);
      if (!heads) byFamily.set(family, (heads = new Map()));
      let values = heads.get(tokens[i]);
      if (!values) heads.set(tokens[i], (values = new Set()));
      values.add(tokens[i + 1]);
    }
  }

  // head -> every value the catalogue gives it, across all families.
  const derived = new Map<string, Set<string>>();
  const families = new Set<string>();
  for (const [family, heads] of byFamily) {
    for (const [head, values] of heads) {
      // Two products sharing a head but agreeing after it have not
      // distinguished anything — the head has to *separate* them.
      if (values.size < 2) continue;
      families.add(family);
      let known = derived.get(head);
      if (!known) derived.set(head, (known = new Set()));
      for (const value of values) known.add(value);
    }
  }

  return { DISCRIMINATING_HEADS: derived, HEAD_FAMILIES: families };
})();

/**
 * A word no vocabulary table here has ever had to name.
 *
 * `tokenVariants` returning more than the token itself means the word is in
 * `TRANSLITERATIONS` / `SYNONYMS` / `FITS_ALIASES`, i.e. someone has already
 * had to name it — which is true of every noun a store pads a title with
 * (`console`, `gaming`, `mechanical`) and false of a model line nobody stocks.
 *
 * Testing the *catalogue* as well was the first cut and it was too strict by
 * exactly the cases that matter. noon answered a `Cloud III` query with
 * `Cloud Alpha 2` and `Cloud II` earpads; both `alpha` and `ii` appear in
 * catalogue names — Sony's Alpha cameras, `EOS R6 II` — so they read as
 * "known", the slot stayed silent, and six accessory rows survived to
 * selection. A sibling line word existing somewhere else in the catalogue says
 * nothing about the head it follows here. Dropping that half of the test cost
 * nothing measurable (corpus, cells and self-match all identical) and took
 * those six rows to zero.
 */
function isUnknownWord(token: string): boolean {
  return (
    tokenVariants(token).length === 1 &&
    !ACCESSORY_TERMS.has(token) &&
    !MODEL_QUALIFIERS.has(token) &&
    !BRAND_TOKENS.has(token) &&
    !NOISE_TOKENS.has(token) &&
    !CONDITION_TERMS.has(token) &&
    !EDITION_QUALIFIERS.has(token)
  );
}

export function wordSlots(tokens: string[]): Map<string, Set<string>> {
  const slots = new Map<string, Set<string>>();
  for (let i = 0; i < tokens.length - 1; i += 1) {
    const head = canonicalToken(tokens[i]);
    const known = DISCRIMINATING_HEADS.get(head);
    if (!known) continue;
    const value = canonicalToken(tokens[i + 1]);
    if (/^\d+$/.test(value) || value.length < 2) continue;
    // A value the catalogue gives this head, or a word nothing here has ever
    // heard of. Anything else is a noun the store padded the title with.
    if (!known.has(value) && !isUnknownWord(value)) continue;
    if (!slots.has(head)) slots.set(head, new Set());
    slots.get(head)!.add(value);
  }
  return slots;
}

/**
 * The catalogue product a query names, when the query *is* a catalogue name.
 *
 * Every path that matters asks the store with `product.name` — `/api/prices`
 * resolves `?p=` to it, the cache is keyed on it, and the corpus generates from
 * it — so the structured fields the catalogue already holds are one lookup
 * away, and `scoreMatch`'s four string arguments do not have to become five
 * through eight call sites that already drop two of them. A raw `?q=` search
 * finds nothing here and every spec rule stays silent, which is correct: there
 * is no product to read specs from.
 */
const BY_CATALOGUE_NAME = new Map(PRODUCTS.map((product) => [normalize(product.name), product]));

export function catalogueProduct(queryText: string): Product | undefined {
  return BY_CATALOGUE_NAME.get(normalize(queryText));
}

/**
 * Wired or wireless, when a text commits to one and not the other.
 *
 * `specs.connectivity` is populated on 427 of 658 products and was being used
 * for nothing. It is free-text and mostly unusable — 180 distinct values, no
 * controlled vocabulary — but it carries one axis cleanly, and that axis is a
 * real conflict: a wired keyboard and its wireless namesake are different SKUs
 * at very different prices. Jarir answered `SteelSeries Apex Pro TKL Gen 3`
 * (catalogue: `USB-C سلكي`) with `Apex Pro TKL **Wireless** Gen 3` at 1,399
 * against a real 899, and every title-only rule was silent because the title is
 * otherwise a perfect match.
 *
 * Tokens, not substrings: «سلكي» is a substring of «لاسلكي», so a plain
 * `includes` reads every Arabic *wireless* listing as wired. They are separate
 * tokens once normalised, and `ة → ه` folding makes «سلكية» agree with «سلكي».
 *
 * Deliberately **not** variant-expanded. `SYNONYMS` maps «سلكي» to both `wired`
 * and `usb`, and a wireless mouse whose title mentions its USB receiver would
 * then read as wired.
 */
const WIRED_TOKENS = new Set(["wired", "سلكي", "سلكيه"]);
const WIRELESS_TOKENS = new Set(["wireless", "لاسلكي", "لاسلكيه", "bluetooth", "بلوتوث"]);

export function connectivityAxis(text: string): "wired" | "wireless" | undefined {
  let wired = false;
  let wireless = false;
  for (const token of tokenizeForMatch(text)) {
    if (WIRED_TOKENS.has(token)) wired = true;
    if (WIRELESS_TOKENS.has(token)) wireless = true;
  }
  // A text that claims both — "Bluetooth/Wireless (2.4 GHz)/Wired" — states no
  // axis to contradict. Silence, as everywhere else.
  return wireless && !wired ? "wireless" : wired && !wireless ? "wired" : undefined;
}

/**
 * What the derivation found, for the corpus header. The third number is the
 * point: heads absent from every hand-written table are the curation that was
 * missing, and could not have been written by hand.
 */
export function derivedHeadStats(): { heads: number; families: number; unlisted: number } {
  const listed = new Set([...MODEL_QUALIFIERS, ...BRAND_TOKENS, ...NOISE_TOKENS, ...CONDITION_TERMS]);
  return {
    heads: DISCRIMINATING_HEADS.size,
    families: HEAD_FAMILIES.size,
    unlisted: [...DISCRIMINATING_HEADS.keys()].filter((head) => !listed.has(head)).length,
  };
}

/**
 * Single letters that stand as their own word — the letter that names a model.
 *
 * `identityTokensOf` drops every one-character token, on the reasoning that the
 * `A` in `A15` carries no signal. For a *fragment* of a fused code that is
 * right; for a letter the store printed as its own word it is the entire
 * product name. `Microsoft Xbox Series X` and `Series S` reduce to identical
 * required tokens and both score 1.00, and the same shape gave
 * `HyperX Cloud III` ← `Cloud III S`, `Razer Iskur V2` ← `Iskur V2 X` and
 * `Pulsefire Haste 2` ← `Haste 2 S`.
 *
 * Read from the **raw** string, not the token stream, because
 * `tokenizeForMatch` splits `Q60D` into `q`,`60`,`d` and those fragments are
 * indistinguishable from a real standalone letter once split. Only a letter
 * bounded by whitespace or punctuation counts, so a fused model code
 * contributes nothing here — it is compared by its slot instead.
 */
/**
 * Model codes, split into the three parts that distinguish them:
 * `S90D` → `{prefix:"s", digits:"90", suffix:"d"}`.
 *
 * `modelSuffixes` cannot see these. Its regex needs a word boundary *before*
 * the digits, so it fires on `16e` and never on `S90D` — the letters come
 * first. That left the whole TV column comparing equal: `S90D` and `S90F`
 * agree on the `s:90` slot, `QN900D` and `QN900C` agree on `qn:900`, and the
 * one letter that names the generation was dropped as a single-character
 * token.
 *
 * A capacity (`128GB`) and a resolution (`4K`) stay out: both are a digit run
 * followed by letters and nothing after, so neither can satisfy the
 * letters-digits-letters shape.
 *
 * **A screen size fused to the front does not swallow the code.** Televisions
 * are titled `55E7Q`, `65U8N`, `43A61N` — the size welded onto the model — and
 * requiring the code to start with a letter meant the whole token was skipped
 * and the set contributed *nothing at all* on the one category that names a
 * model code most consistently. An optional leading two-or-three digit run is
 * stripped, which is a size or nothing: `144Hz`, `50Hz`, `128GB` and `1080p`
 * all still fail the shape because no digit run follows their letters.
 *
 * Note what this does **not** reach, measured rather than assumed. The rule
 * compares only codes sharing the same digits, so `55E7Q` (`e:7:q`) against a
 * `Q60D` query (`q:60:d`) still says nothing — absence is silence, and that is
 * correct here, because the two really are different codes rather than
 * contradicting ones. Reading a rival's code shape as *brand* evidence is a
 * separate mechanism and is not this.
 */
export interface ModelCode {
  prefix: string;
  digits: string;
  suffix: string;
}

export function modelCodes(name: string): ModelCode[] {
  const codes: ModelCode[] = [];
  // Normalise per whitespace-word, then re-split: `i5-14600K` is two codes,
  // not one, and `M.2` is none.
  for (const word of name.split(/\s+/).flatMap((w) => normalize(w).split(/\s+/))) {
    const match = word.match(/^(?:\d{2,3})?([a-z]{1,4})(\d{1,5})([a-z]{0,3})$/);
    if (match) codes.push({ prefix: match[1], digits: match[2], suffix: match[3] });
  }
  return codes;
}

const INTERFACE_WORDS = new Set(["usb", "type", "نوع", "hdmi", "displayport"]);

/**
 * Generation numerals, which nothing compared until now.
 *
 * `Sony Alpha a7 IV Body` accepted `Alpha a7 III Mirrorless Digital Camera
 * (Body Only)` — four such rows on one live amazon.sa page — because `iv` and
 * `iii` are ordinary tokens: a missing one costs 0.20 of coverage and no rule
 * calls it a conflict. `modelSuffixes` never sees them (it needs digits),
 * `numberSlots` never sees them (they are not digits either), and the head-slot
 * rule only reaches the pairs whose head the catalogue happens to derive —
 * `cloud:iii` works, `a7:iv` does not.
 *
 * **Multi-character numerals only.** `i`, `v` and `x` alone are model
 * designators far more often than they are numbers — `Xbox Series X`,
 * `Iskur V2 X`, `Core i5` — and `standaloneLetters` already owns that job.
 * Nothing here is language-specific: a numeral is Latin in every store's
 * Arabic title too, and an Arabic listing writing «مارك 4» simply states no
 * numeral and stays silent, which is the correct outcome rather than a
 * vocabulary entry.
 */
const ROMAN_GENERATIONS = new Set(["ii", "iii", "iv", "vi", "vii", "viii", "ix", "xi", "xii"]);

export function romanGenerations(tokens: string[]): Set<string> {
  return new Set(tokens.filter((token) => ROMAN_GENERATIONS.has(token)));
}

/**
 * The panel technology, as a conflict field.
 *
 * Once brand and screen size are right, the panel line is what is left between
 * two televisions a thousand riyals apart, and nothing compared it: a
 * `Samsung 55" QLED 4K Q60D` query took its price from **Neo QLED** rows on
 * four separate stores — `QN1EH` at 2,699, `QN85F` at 3,799, jarir's `5QN1EF`
 * at 3,999 — and an `LG 65" OLED evo G4` query took a **QNED** at 4,650. Every
 * other rule is correctly silent on those: the brand field agrees, the size
 * agrees, and `modelCodes` compares only codes sharing the same digits, so
 * `q:60:d` against `qn:85:f` says nothing.
 *
 * Two axes, both measured over the real corpus at **7 wrong rows removed and
 * 0 correct cells lost**:
 *
 *  - the family — `qled` / `oled` / `qned` / `crystal`;
 *  - **Neo or not**, which is a family of its own rather than a modifier.
 *    Samsung's Neo QLED is a Mini-LED set and its plain QLED is not; treating
 *    `neo` as noise left five of the seven rows accepted.
 *
 * **`uled` maps to `qled`, and that is a measured store synonym rather than a
 * taxonomy.** eXtra writes Hisense's ULED sets as plain "QLED" — the word
 * `uled` appears in **2 catalogue names and 0 of 1,189 captured titles** — so
 * keeping them apart rejected six accepted rows for `hisense-u8n-65`, all
 * hand-classified `accept` and reducing to two distinct titles. Folding them
 * costs a real distinction and buys back all six.
 *
 * **`nanocell` is deliberately absent.** No catalogue name contains it, so the
 * entry would be unreachable in exactly the way `5g` and `i5` are — dead
 * vocabulary that reads as a working rule.
 *
 * Read from the **whole title, not the identity prefix**, which is the reverse
 * of every other exclusion rule here and is forced by the data: eXtra writes
 * `LG, 65 inch , QNED evo, 4K Smart TV`, so `identityPrefix` cuts at the first
 * comma and leaves just "LG". Scoped to the identity, this rule sees no panel
 * at all on the store that produced two of its seven catches.
 */
export const PANEL_FAMILIES: Map<string, string> = (() => {
  const map = new Map<string, string>();
  const add = (word: string, family: string) => {
    for (const variant of tokenVariants(word)) map.set(variant, family);
  };
  add("qled", "qled");
  add("oled", "oled");
  add("qned", "qned");
  add("crystal", "crystal");
  // The synonym, not a family of its own — see the note above.
  add("uled", "qled");
  return map;
})();

/**
 * Panel words a store welds into one token, and what they decompose to.
 *
 * eXtra writes `NeoQLED` as a single word on four captured rows, and
 * `tokenizeForMatch` splits only on digit/letter boundaries — so the token
 * that reaches the rule is `neoqled`, which matches neither `neo` nor `qled`.
 * That is the dead-vocabulary shape `5g`, `4g` and `i5` are recorded under,
 * and it is handled here rather than by a substring test **because a substring
 * test is measurably wrong**: across the captured titles, `neodymium` (×3),
 * `neon` (×2) and `amoled` (×1) all contain a panel word and none of them is
 * one. `amoled` is the sharpest — it is in two catalogue names, and reading it
 * as `oled` would have a phone's display answer a television query.
 *
 * An explicit list is the honest form: it says which fusions have been seen,
 * and a new one is a capture away from being noticed rather than silently
 * half-matched.
 */
const PANEL_FUSIONS: Map<string, string[]> = new Map([["neoqled", ["neo", "qled"]]]);

/**
 * The panel line a name states, or an empty set when it states none.
 *
 * `neo` is folded into the family it qualifies, so a Neo QLED yields
 * `neo-qled` and a plain QLED yields `qled` — one set-disjointness test then
 * covers both axes, with no second comparison to keep in step.
 */
export function panelFamilies(tokens: string[]): Set<string> {
  const expanded = tokens.flatMap((token) => PANEL_FUSIONS.get(token) ?? [token]);
  // Exact tokens only. `neodymium` and `neon` are not `neo`.
  const neo = expanded.includes("neo") || expanded.includes("نيو");
  const found = new Set<string>();
  for (const token of expanded) {
    const family = PANEL_FAMILIES.get(token);
    if (family) found.add(neo ? `neo-${family}` : family);
  }
  return found;
}

/**
 * Unit symbols a store spaces off from its number, and which are *not* a model
 * designator anywhere in this catalogue. Deliberately two entries — see the
 * rejection inside `standaloneLetters` for why `v`, `m`, `g` and `k` are not
 * here even though `NUMERIC_UNITS` lists them.
 */
const UNIT_LETTERS = new Set(["w", "l"]);

export function standaloneLetters(name: string): Set<string> {
  const found = new Set<string>();
  /**
   * Split on **whitespace only**, then normalise each word.
   *
   * Normalising first turns every punctuation run into a space, which invents
   * standalone letters that the store never wrote: `M.2 2280` becomes `m 2`
   * and the form factor of an SSD started reading as a model designator,
   * rejecting Samsung's own drive against its own listing. A letter is only a
   * designator when the store set it apart with a space.
   */
  const words = name.split(/\s+/).map((word) => normalize(word));
  for (let i = 0; i < words.length; i += 1) {
    if (!/^[a-z]$/.test(words[i])) continue;
    /**
     * ...unless it is separating two numbers, where it is a multiplication
     * sign. Intel's own card is listed as `ARC B580 Challenger … 7680 x 4320
     * Dual Fan`, and reading that `x` as a model designator rejected the
     * product against its own listing. Both neighbours must be numeric, so the
     * `S` in `Pulsefire Haste 2 S` — a number on one side, a word on the other
     * — still counts.
     */
    if (/^\d+$/.test(words[i - 1] ?? "") && /^\d+$/.test(words[i + 1] ?? "")) continue;
    /**
     * ...and not an interface letter. Stores write the connector with a space
     * — «شاحن لابتوب أنكر **USB C** بقوة 140 واط», "Type C Cable" — so the `C`
     * looks standalone while naming a plug, not a model. It rejected Anker's
     * own charger against its own listing.
     */
    if (INTERFACE_WORDS.has(words[i - 1] ?? "")) continue;
    /**
     * ...and not the letter half of a brand name. Logitech's gaming line is
     * written **`Logitech G`** by the store that sells it: Jarir lists the wheel
     * as `Logitech G Driving Force G29 Racing Wheel + Pedals`, and that lone `g`
     * read as a designator the query never asked for — the query spells the
     * model `G29`, fused, so it has no standalone letter of its own and *any*
     * letter is extra. A real product at 1,099 SAR, rejected.
     *
     * 628 of 657 catalogue names carry no standalone letter, so this rejects
     * against every store that prints a lettered sub-brand, not just this one.
     * Same shape as `isBrandPhrase` for «ون بلس» and `isChipSuffix` for `A17
     * Pro`: a token that is a genuine designator everywhere except directly
     * after the brand that owns it.
     *
     * Narrow on purpose — only the word *immediately* before. `Xbox Series X`
     * keeps its `X` (preceded by `series`), `Cloud III S` keeps its `S`, and
     * `Razer Iskur V2 X` keeps both.
     */
    if (BRAND_TOKENS.has(words[i - 1] ?? "")) continue;
    /**
     * ...and not a unit the store spaced off its number.
     *
     * noon writes the vacuum's specs into the title: `dyson V15 Detect Absolute
     * Cordless Vacuum **0.77 L 660 W** V15 Yellow/Iron/Nickel`. The `L` and the
     * `W` are litres and watts, set apart by spaces exactly as a designator
     * would be, and the `W` rejected the genuine product at 1,899 SAR against a
     * query for itself. The `L` escaped only by luck — it sits between two
     * numbers, which the multiplication-sign rule above already exempts.
     *
     * Two letters, not `NUMERIC_UNITS` wholesale, and the omission is the whole
     * point: that set contains `v`, and `v` is how Sony writes a camera
     * generation. amazon's `Alpha 7 V` must keep rejecting a query for the
     * `a7 IV`, so volts stay unlisted and a real unit letter loses to a real
     * designator wherever the two collide. `m`, `g` and `k` are omitted for the
     * same reason — each names a model somewhere in this catalogue.
     *
     * Requires a number immediately before, so `Cloud III S` and `Xbox Series
     * X` are untouched, and `Razer Iskur V2 X` keeps its `X` because `x` is not
     * a unit at all.
     *
     * Nothing to pair in Arabic: a unit *symbol* is Latin in an Arabic title
     * too — noon writes «660 واط» or «660 W», and the spelled-out Arabic word
     * is not a single letter, so it never reaches this rule.
     */
    /**
     * The test is "the previous word **ends** in a digit", not "is a number":
     * each word is normalised individually, so noon's `0.77` arrives here as
     * the two-token string `0 77` and an `^\d+$` test — the one the
     * multiplication-sign rule above uses — misses every decimal.
     */
    if (UNIT_LETTERS.has(words[i]) && /\d$/.test(words[i - 1] ?? "")) continue;
    found.add(words[i]);
  }
  return found;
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
 * `5G` is a network standard, not a model number.
 *
 * `NOISE_TOKENS` has listed `5g` and `4g` since it was written and **the entry
 * has never once matched**: `tokenizeForMatch` splits every digit/letter run, so
 * what arrives here is `5` + `g` and the literal key is unreachable. Exactly the
 * dead-vocabulary shape `intelCoreIndex` records for `i5`.
 *
 * The stray `5` is worse than noise, it *agrees*. `model-number` rejects only
 * when **no** query number appears in the listing, so between two phones that
 * both say 5G the `5` always agrees and the rule falls silent whatever the
 * generations are — "one agreeing number is not agreement", one table lower
 * down. `OnePlus 12 5G 256GB` accepted `OnePlus Nord 4 5G 256GB`: a 1,699 SAR
 * phone answering a 3,199 one, with `oneplus:12` against `nord:4` giving the
 * slot rule no shared key to compare either. 24 catalogue phones carry a 5G.
 *
 * Indexes rather than a token set, because only *this* `5` is meant — the one a
 * lone `g` follows. Single digits only, so `Ryzen 5 5600G` keeps its chip. Read
 * by **both** sides of every comparison, for the reason CLAUDE.md records
 * twice: filter the two sides differently and a product stops matching itself.
 */
export function networkTokenIndexes(tokens: string[]): Set<number> {
  const indexes = new Set<number>();
  for (let i = 0; i < tokens.length - 1; i += 1) {
    if (/^[2-6]$/.test(tokens[i]) && tokens[i + 1] === "g") {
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

/**
 * Tokens after which a title has stopped saying what the thing *is* and
 * started saying what it *fits*.
 *
 * Bilingual by construction rather than by a second table: «ل» is a prefix
 * Arabic fuses to the noun (`لجهاز`), so the two Arabic entries here are whole
 * tokens the tokeniser really produces, and `متوافق` is already in
 * `COMPATIBILITY_MARKERS` above.
 */
const COMPATIBILITY_BOUNDARY = new Set(["for", "compatible", "fits", "لجهاز", "متوافق", "يناسب"]);

/**
 * The part of a title that describes the product itself, as tokens.
 *
 * Everything from the first compatibility boundary onward is what the listing
 * *fits*, not what it is — and the distinction is the whole of the
 * `base-model` defect below. `MACALLY Wireless Bluetooth Keyboard **for** Mac -
 * Compatible Apple Keyboard or **MacBook** Pro/Air` is a keyboard, and the only
 * reason it satisfied a `macbook` requirement is that the word appears in the
 * half of the title listing the laptops it plugs into.
 *
 * Returns the whole token list when there is no boundary, which is the common
 * case and must stay free.
 */
export function selfDescribedTokens(tokens: string[]): string[] {
  const boundary = tokens.findIndex((token) => COMPATIBILITY_BOUNDARY.has(token));
  return boundary === -1 ? tokens : tokens.slice(0, boundary);
}

/**
 * How far into a title to look.
 *
 * Was a flat 10 tokens, which is where `64GB Red Dual Drive Type C OTG USB
 * Memory Stick **compatible with** Amazon Fire HD 10` got through — the marker
 * is the twelfth token. The identity prefix is the better boundary and already
 * means "the product, not the marketing copy": it stops at the first delimiter
 * or 20 tokens, so a device description that mentions compatibility in a
 * feature list is still out of scope, while an accessory that declares itself
 * anywhere in its own name is caught.
 */
const COMPATIBILITY_TOKEN_WINDOW = 20;

/**
 * A bare `for`, and why it is only trusted at the very start of a title.
 *
 * Amazon's accessory house style leads with it — `for AirPods Pro 2 Case
 * (USB-C/Lightning)`, `for Airpods Pro Case Cover 2nd/1st Generation` — and
 * those rows carry every token of the device they wrap.
 *
 * Anywhere later it is the opposite signal. Jarir titles genuine products
 * `Sony DualSense Edge Controller, Wireless, **for** PlayStation 5` and
 * `SteelSeries Apex Pro TKL Wireless Gen 3 Gaming Keyboard, …, **for** PC`;
 * treating that as compatibility would reject two real cached cells and every
 * console peripheral in the catalogue. So the window is the first three
 * tokens, where "for" can only mean the title is naming someone else's product.
 */
const LEADING_FOR_WINDOW = 3;

/**
 * True when the title presents itself as an accessory for something else.
 * Only the opening of the title is examined, so a long device description that
 * happens to mention compatibility further down is not caught.
 */
export function looksLikeCompatibilityItem(name: string, queryTokens?: string[]): boolean {
  /**
   * The **head field only** — everything before the first delimiter.
   *
   * `identityPrefix` now appends model codes harvested from the tail, and a
   * marker must not be read out of that. More importantly this is what makes a
   * bare `for` usable at any position rather than only the first three tokens:
   *
   *   Sony Disc Drive **for** PlayStation 5 Digital Edition Slim   → accessory
   *   Sony DualSense Edge Controller, Wireless, **for** PlayStation 5 → product
   *
   * Both name a console after `for`. What separates them is which side of the
   * comma it falls on: the head is what the thing *is*, the fields after it
   * are attributes. Jarir writes every genuine peripheral in the second shape,
   * so position-within-the-head is the signal, not position-in-the-title.
   */
  const head = name.split(/[:：,،؛|]|\s[-–—]\s/)[0];
  const tokens = tokenizeForMatch(head).slice(0, COMPATIBILITY_TOKEN_WINDOW);

  /**
   * A bare `for` splits the title into "what this is" and "what it fits", and
   * which side the *queried* product lands on is the whole answer:
   *
   *   Sony **Disc Drive** for | PlayStation 5 Digital Edition Slim  → accessory
   *   Sony **DualSense Wireless Controller** For | PlayStation 5    → product
   *
   * Both name a console after `for`, so no rule reading the title alone can
   * separate them — position, window and marker lists were all tried and all
   * reject the DualSense, which is a real cached cell. The query is what
   * distinguishes them: ask whether the words identifying it sit before the
   * `for` (this *is* the product) or after it (this is something for it).
   *
   * Brand and one-or-two-character tokens are ignored on both sides — a brand
   * is printed by accessory and product alike, and short tokens are noise.
   */
  const forIndex = tokens.indexOf("for");
  if (forIndex !== -1) {
    if (!queryTokens) return forIndex < LEADING_FOR_WINDOW;
    const before = new Set(tokens.slice(0, forIndex));
    const after = new Set(tokens.slice(forIndex + 1));
    const distinctive = queryTokens.filter(
      (token) => token.length > 2 && !BRAND_TOKENS.has(token),
    );
    const namedAfter = distinctive.filter((t) => after.has(t) && !before.has(t)).length;
    const namedBefore = distinctive.filter((t) => before.has(t)).length;
    if (namedAfter > namedBefore) return true;
  }

  const opening = tokens.join(" ");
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
