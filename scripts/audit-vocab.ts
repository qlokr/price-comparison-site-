/**
 * Three checks over every vocabulary list the matcher owns.
 *
 *   npm run audit:vocab
 *
 * All three replay the same defect, which is the one this project keeps
 * shipping: **a rule that was never wired to anything.** `5g` sat in
 * NOISE_TOKENS from the day it was written and never matched a token once,
 * because `tokenizeForMatch` splits every digit/letter run and what reaches the
 * rules is `5` + `g`. `i5` in `intelCoreIndex` was the same shape. Neither is
 * visible to a test that asserts behaviour, because the behaviour was never
 * wrong in a way anyone thought to assert — the entry simply never voted, and
 * the `5` it left loose went on agreeing with every other 5G phone.
 *
 *  1. **ROUND-TRIP** (fail) — an entry must survive `tokenizeForMatch` as a
 *     single token, or the rule that reads it can never fire. This is the
 *     structural version: it needs no corpus and no store, and it would have
 *     caught `5g` on the commit that added it.
 *  2. **DEAD ENTRY** (report) — an entry that survives tokenisation but never
 *     appears in any real text we hold. Zero is not proof of a bug; it is a
 *     question that always deserves an answer, and three real defects have had
 *     exactly this signature.
 *  3. **BILINGUAL** (fail) — an English entry with no Arabic form. amazon.sa
 *     answers an English URL with an Arabic title, so an English-only entry is
 *     silent on the store that is often cheapest. Four have shipped green.
 *
 * Legitimate gaps are recorded in `vocab-exemptions.tsv` **with a reason**,
 * never silently tolerated: «جي تي» is two tokens against a one-token key, and
 * that is a real limitation rather than an oversight — but it has to be written
 * down, because the next person cannot tell the two apart.
 */
import { readFileSync, readdirSync } from "node:fs";
import { PRODUCTS } from "../src/lib/products.ts";
import {
  BRAND_EXCLUSIVE_TOKENS,
  BRAND_PARENTS,
  BRAND_TOKENS,
  CAPACITY_UNITS,
  CATEGORY_NOUNS,
  CHIP_PREFIXES,
  COMPONENT_MARKERS,
  COMPONENT_VENDORS,
  CONDITION_TERMS,
  EDITION_QUALIFIERS,
  MODEL_QUALIFIERS,
  NOISE_TOKENS,
  PANEL_FAMILIES,
  PRODUCT_LINE_GROUPS,
  SLOT_UNITS,
  TRANSLITERATIONS,
  tokenVariants,
  tokenizeForMatch,
} from "../src/lib/scrape/tokenVariants.ts";
import {
  BRAND_PHRASES,
  CHIP_SUFFIXES,
  CPU_LINE_WORDS,

  htmlCandidateRows,
  scoreMatch,
  trustsBrandField,
} from "../src/lib/scrape/priceFetcher.ts";
import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import { ACCESSORY_TERMS, FITS_ALIASES, SYNONYMS, normalize } from "../src/lib/search.ts";
import type { StoreId } from "../src/lib/types.ts";

const isArabic = (value: string) => /[؀-ۿ]/.test(value);

/**
 * How a list is consulted, which decides what "survives tokenisation" means.
 *
 *  • `set` — membership is `SET.has(token)`, so a multi-token entry is
 *    unreachable, full stop. This is the `5g` shape.
 *  • `phrase` — read through `matchesToken`, which joins adjacent tokens, so a
 *    multi-word Arabic alias («لوحه مفاتيح», «ماك بوك») is fine by design.
 *  • `text` — matched against raw text with a regex, so tokenisation never
 *    touches it and the round-trip check does not apply.
 */
type Lookup = "set" | "phrase" | "text";

/**
 * Whether an English entry actually *needs* an Arabic counterpart.
 *
 *  • `paired` — the rule compares the query against the listing, so the two
 *    sides must canonicalise to the **same key**. `سيريز` is the case: an
 *    Arabic «واتش سيريز 10» and an English "Watch Series 11" landed in
 *    different slots and the generation conflict went unseen. Here an
 *    English-only entry is a defect.
 *  • `independent` — the rule only asks "is this token in the set", so an
 *    Arabic member fires on an Arabic title all by itself. `CONDITION_TERMS`
 *    holds both `refurbished` and «مجدد» unlinked, and that is correct: either
 *    token rejects on its own and no pair is required.
 *
 * Getting this wrong in the lenient direction hides real defects; getting it
 * wrong in the strict direction reports 70 entries that are working fine, and a
 * report that cries wolf is a report nobody reads.
 */
type Pairing = "paired" | "independent";

interface List {
  name: string;
  file: string;
  entries: string[];
  lookup: Lookup;
  /** False for lists that are Arabic-agnostic by construction (units, letters). */
  bilingual: boolean;
  pairing: Pairing;
}

const flat = (value: Iterable<string>) => [...value];

const LISTS: List[] = [
  // The bilingual source of truth: every key here is English and every value
  // Arabic, so the pair check reads it directly rather than inferring.
  { name: "TRANSLITERATIONS(keys)", file: "tokenVariants.ts", entries: Object.keys(TRANSLITERATIONS), lookup: "phrase", bilingual: true, pairing: "paired" },
  { name: "TRANSLITERATIONS(values)", file: "tokenVariants.ts", entries: Object.values(TRANSLITERATIONS).flat(), lookup: "phrase", bilingual: false, pairing: "paired" },
  { name: "MODEL_QUALIFIERS", file: "tokenVariants.ts", entries: flat(MODEL_QUALIFIERS), lookup: "set", bilingual: true, pairing: "paired" },
  { name: "BRAND_TOKENS", file: "tokenVariants.ts", entries: flat(BRAND_TOKENS), lookup: "set", bilingual: true, pairing: "paired" },
  { name: "COMPONENT_VENDORS", file: "tokenVariants.ts", entries: flat(COMPONENT_VENDORS), lookup: "set", bilingual: true, pairing: "paired" },
  { name: "EDITION_QUALIFIERS", file: "tokenVariants.ts", entries: flat(EDITION_QUALIFIERS), lookup: "set", bilingual: true, pairing: "paired" },
  { name: "CONDITION_TERMS", file: "tokenVariants.ts", entries: flat(CONDITION_TERMS), lookup: "set", bilingual: true, pairing: "independent" },
  { name: "CATEGORY_NOUNS", file: "tokenVariants.ts", entries: flat(CATEGORY_NOUNS), lookup: "set", bilingual: true, pairing: "independent" },
  { name: "NOISE_TOKENS", file: "tokenVariants.ts", entries: flat(NOISE_TOKENS), lookup: "set", bilingual: true, pairing: "independent" },
  { name: "PRODUCT_LINE_GROUPS", file: "tokenVariants.ts", entries: PRODUCT_LINE_GROUPS.flat(), lookup: "phrase", bilingual: true, pairing: "paired" },
  // The `panel` rule compares the query's panel word against the listing's, so
  // an English-only entry is silent on an Arabic title — bilingual, paired.
  { name: "PANEL_FAMILIES", file: "tokenVariants.ts", entries: flat(PANEL_FAMILIES.keys()), lookup: "set", bilingual: true, pairing: "paired" },
  { name: "CAPACITY_UNITS", file: "tokenVariants.ts", entries: Object.keys(CAPACITY_UNITS), lookup: "set", bilingual: true, pairing: "paired" },
  { name: "COMPONENT_MARKERS", file: "tokenVariants.ts", entries: Object.keys(COMPONENT_MARKERS), lookup: "set", bilingual: true, pairing: "paired" },
  // Latin-only by construction: `a`/`m` name Apple silicon, and a unit token is
  // read off a number the store printed in Latin either way.
  { name: "CHIP_PREFIXES", file: "tokenVariants.ts", entries: flat(CHIP_PREFIXES), lookup: "set", bilingual: false, pairing: "paired" },
  { name: "SLOT_UNITS", file: "tokenVariants.ts", entries: flat(SLOT_UNITS), lookup: "set", bilingual: false, pairing: "paired" },
  { name: "BRAND_PARENTS", file: "tokenVariants.ts", entries: Object.keys(BRAND_PARENTS), lookup: "set", bilingual: true, pairing: "paired" },
  { name: "BRAND_EXCLUSIVE_TOKENS", file: "tokenVariants.ts (derived)", entries: [...BRAND_EXCLUSIVE_TOKENS.keys()], lookup: "set", bilingual: false, pairing: "paired" },
  { name: "CHIP_SUFFIXES", file: "priceFetcher.ts", entries: flat(CHIP_SUFFIXES), lookup: "set", bilingual: true, pairing: "paired" },
  { name: "CPU_LINE_WORDS", file: "priceFetcher.ts", entries: flat(CPU_LINE_WORDS), lookup: "set", bilingual: true, pairing: "independent" },
  { name: "BRAND_PHRASES", file: "priceFetcher.ts", entries: flat(BRAND_PHRASES), lookup: "phrase", bilingual: false, pairing: "paired" },
  { name: "ACCESSORY_TERMS", file: "search.ts", entries: flat(ACCESSORY_TERMS), lookup: "set", bilingual: true, pairing: "independent" },
  { name: "SYNONYMS(keys)", file: "search.ts", entries: Object.keys(SYNONYMS), lookup: "phrase", bilingual: true, pairing: "paired" },
  { name: "FITS_ALIASES(keys)", file: "search.ts", entries: Object.keys(FITS_ALIASES), lookup: "phrase", bilingual: true, pairing: "paired" },
];

/** `<list>\t<entry>\t<reason>` — a gap somebody looked at and accepted. */
const EXEMPT = new Map<string, string>();
for (const line of readFileSync("scripts/vocab-exemptions.tsv", "utf8").split(/\r?\n/)) {
  if (!line.trim() || line.startsWith("#")) continue;
  const [list, entry, reason] = line.split("\t");
  if (reason?.trim()) EXEMPT.set(`${list}|${entry}`, reason.trim());
}
const exemptFor = (list: string, entry: string) =>
  EXEMPT.get(`${list}|${entry}`) ?? EXEMPT.get(`*|${entry}`);

// ===========================================================================
// The text universe: everything real we can read without contacting a store.
// ===========================================================================

const seenTokens = new Set<string>();
let textsScanned = 0;

function absorb(text: string): void {
  textsScanned += 1;
  for (const token of tokenizeForMatch(text)) seenTokens.add(token);
  // Adjacent pairs too, so a multi-word alias («ماك بوك») can be seen at all.
  const tokens = tokenizeForMatch(text);
  for (let i = 0; i < tokens.length - 1; i += 1) seenTokens.add(`${tokens[i]} ${tokens[i + 1]}`);
}

for (const product of PRODUCTS) {
  absorb(product.name);
  absorb(product.nameAr);
  for (const keyword of product.keywords) absorb(keyword);
  for (const value of Object.values(product.specs)) if (value) absorb(value);
}

/**
 * ...and every row of every captured store page, which is the half the
 * catalogue cannot supply. A vocabulary entry exists to describe what *stores*
 * write, so a corpus generated from catalogue names can only ever confirm the
 * words the catalogue already knew.
 */
const STORES: StoreId[] = ["amazon", "jarir", "noon", "extra"];
const captureRows: Array<{ store: StoreId; file: string; name: string; brand?: string }> = [];
try {
  for (const file of readdirSync("tmp/captures")) {
    const storeId = STORES.find((s) => file.startsWith(s));
    if (!storeId) continue;
    const config = STORE_SCRAPE_CONFIG[storeId];
    const raw = readFileSync(`tmp/captures/${file}`, "utf8");
    const rows = config.jsonSearch
      ? config.jsonSearch.extract(JSON.parse(raw))
      : config.extractFromHtml
        ? config.extractFromHtml(raw)
        : htmlCandidateRows(raw, config, 200);
    for (const row of rows) {
      captureRows.push({ store: storeId, file, name: row.name, brand: row.brand });
      absorb(row.name);
    }
  }
} catch {
  // No captures: the dead-entry section says so rather than reporting every
  // store-only word as dead.
}

// ===========================================================================
// 1. ROUND-TRIP — can the rule that reads this entry ever see it?
// ===========================================================================

interface Finding {
  list: string;
  entry: string;
  detail: string;
}

const unreachable: Finding[] = [];
const unreachableKnown: Finding[] = [];
for (const list of LISTS) {
  if (list.lookup === "text") continue;
  for (const entry of new Set(list.entries)) {
    const tokens = tokenizeForMatch(entry);
    const words = normalize(entry).split(" ").filter(Boolean);

    // A `phrase` list is read through `matchesToken`, which joins adjacent
    // tokens — so a multi-*word* entry is fine, but a single word that splits
    // is still unreachable.
    const allowedTokens = list.lookup === "phrase" ? words.length : 1;
    if (tokens.length <= allowedTokens) continue;

    const known = exemptFor(`roundtrip:${list.name}`, entry);
    const finding = {
      list: list.name,
      entry,
      detail: known
        ? `[${tokens.join(", ")}] — ${known}`
        : `tokenises to [${tokens.join(", ")}] — ${list.lookup} lookup can only ever see ${allowedTokens} token(s)`,
    };
    (known ? unreachableKnown : unreachable).push(finding);
  }
}

// ===========================================================================
// 2. DEAD ENTRIES — survives tokenisation, but nothing real ever says it.
// ===========================================================================

const dead: Finding[] = [];
for (const list of LISTS) {
  for (const entry of new Set(list.entries)) {
    const key = normalize(entry);
    if (!key || seenTokens.has(key)) continue;
    // Already reported as structurally unreachable; not worth saying twice.
    if ([...unreachable, ...unreachableKnown].some((u) => u.list === list.name && u.entry === entry)) continue;
    dead.push({ list: list.name, entry, detail: "never appears in any catalogue name, spec or captured store title" });
  }
}

// ===========================================================================
// 3. BILINGUAL — an English entry the Arabic half of the world cannot reach.
// ===========================================================================

interface ListAudit {
  list: List;
  english: number;
  arabic: number;
  missing: string[];
  exempt: string[];
}

const audits: ListAudit[] = [];
for (const list of LISTS) {
  const entries = [...new Set(list.entries)];
  const english = entries.filter((e) => !isArabic(e));
  const arabic = entries.filter((e) => isArabic(e));
  const missing: string[] = [];
  const exempt: string[] = [];

  if (list.bilingual && list.pairing === "paired") {
    for (const entry of english) {
      // A pure number or a single letter has no Arabic form to have — «5» is 5.
      if (/^[\d]+$/.test(entry) || normalize(entry).length < 2) continue;
      if (tokenVariants(entry).some(isArabic)) continue;
      (exemptFor(list.name, entry) ? exempt : missing).push(entry);
    }
  }
  audits.push({ list, english: english.length, arabic: arabic.length, missing, exempt });
}

// ===========================================================================
// 4. RULE FIRE COUNTS — over the generated corpus and every captured row.
// ===========================================================================

const ruleFires = new Map<string, number>();
const bump = (rule: string) => ruleFires.set(rule, (ruleFires.get(rule) ?? 0) + 1);

/** Every rule name the matcher can return, so a zero can be *reported* at all. */
const ALL_RULES = [
  "empty name", "base-model", "capacity", "capacity-choices", "model-suffix",
  "cpu-family", "component", "accessory-word", "compatibility", "qualifier",
  "model-letter", "model-code", "condition", "model-number", "generation",
  "model-letter-code", "generation-numeral", "body-only", "head-slot",
  "connectivity", "product-line", "brand", "brand-field", "no-identity", "low-score",
];

/**
 * `scoreMatch`, never `explainMatch`, and the difference is two whole rules.
 *
 * `no-identity` and `low-score` are decided *after* the conflict guards, in
 * `scoreMatch`. Counting through `explainMatch` reported both as zero-fire —
 * a tooling artefact that looks exactly like the real defect this section is
 * built to find, which is the trap the whole file is about.
 */
const STORE_SUFFIX = "Midnight Black";
const verdict = (query: string, listing: string, baseModel?: string, statedBrand?: string) =>
  scoreMatch(query, listing, { baseModel: baseModel, statedBrand: statedBrand }).reject?.split(":")[0] ?? "match";

let corpusCases = 0;
for (const product of PRODUCTS) {
  // The self case, exactly as `corpus:matcher` builds it.
  corpusCases += 1;
  bump(verdict(product.name, `${product.name} ${STORE_SUFFIX}`, product.baseModel));
  // ...and against every other product's name, which is where the conflict
  // rules actually get exercised. Restricted to the same category so this stays
  // O(catalogue × category) rather than O(catalogue²).
  for (const peer of PRODUCTS) {
    if (peer.id === product.id || peer.category !== product.category) continue;
    corpusCases += 1;
    bump(verdict(product.name, peer.name, product.baseModel));
  }
}

let captureCases = 0;
for (const product of PRODUCTS) {
  for (const row of captureRows) {
    captureCases += 1;
    // The store's own brand field, where it is trusted — otherwise `brand-field`
    // reads as a zero-fire rule, which is the exact signature section 3 exists
    // to flag as a defect.
    bump(
      verdict(
        product.name,
        row.name,
        product.baseModel,
        trustsBrandField(row.store) ? row.brand : undefined,
      ),
    );
  }
}

// ===========================================================================

const line = "=".repeat(100);
const say = (heading: string) => console.log(`\n${line}\n${heading}\n${line}`);

say("VOCABULARY LISTS");
console.log(
  `${"list".padEnd(26)} ${"file".padEnd(28)} ${"en".padStart(4)} ${"ar".padStart(4)} ` +
    `${"bilingual?".padEnd(11)} ${"pairing".padEnd(12)} missing-arabic`,
);
for (const audit of audits) {
  const state = !audit.list.bilingual ? "n/a" : audit.arabic > 0 ? "yes" : "NO";
  const gap =
    audit.list.pairing === "independent"
      ? "— (membership only, no pair needed)"
      : audit.missing.length === 0
        ? audit.exempt.length > 0
          ? `0 (${audit.exempt.length} exempt)`
          : "0"
        : `${audit.missing.length}: ${audit.missing.slice(0, 5).join(", ")}${audit.missing.length > 5 ? ` …+${audit.missing.length - 5}` : ""}`;
  console.log(
    `${audit.list.name.padEnd(26)} ${audit.list.file.padEnd(28)} ` +
      `${String(audit.english).padStart(4)} ${String(audit.arabic).padStart(4)} ${state.padEnd(11)} ` +
      `${audit.list.pairing.padEnd(12)} ${gap}`,
  );
}

say("1. ROUND-TRIP — entries tokenisation makes unreachable");
console.log(`NEW: showing ${unreachable.length} of ${unreachable.length}`);
for (const f of unreachable) console.log(`  ${f.list.padEnd(26)} «${f.entry}»  ${f.detail}`);
if (unreachable.length === 0) console.log("  (none new — every entry survives as one token, or is recorded below)");
if (unreachableKnown.length > 0) {
  console.log(`\n  recorded, still unreachable (${unreachableKnown.length}):`);
  for (const f of unreachableKnown) console.log(`    ${f.list.padEnd(26)} «${f.entry}»  ${f.detail}`);
}

say("2. DEAD ENTRIES — zero fires across catalogue + captures");
console.log(
  `text universe: ${textsScanned} strings (${PRODUCTS.length} products, ` +
    `${captureRows.length} captured store rows), ${seenTokens.size} distinct tokens`,
);
console.log(`showing ${dead.length} of ${dead.length}`);
for (const f of dead) console.log(`  ${f.list.padEnd(26)} «${f.entry}»  ${f.detail}`);
if (dead.length === 0) console.log("  (none)");

say("3. RULES — fire counts over the corpus and every captured row");
console.log(`${corpusCases} generated cases + ${captureCases} (product × captured row) cases`);
const fired = ALL_RULES.map((rule) => [rule, ruleFires.get(rule) ?? 0] as const).sort((a, b) => b[1] - a[1]);
for (const [rule, count] of fired) {
  console.log(`  ${rule.padEnd(22)} ${String(count).padStart(8)}${count === 0 ? "   <-- ZERO FIRES" : ""}`);
}
console.log(`  ${"(match)".padEnd(22)} ${String(ruleFires.get("match") ?? 0).padStart(8)}`);
const zeroRules = fired.filter(([, count]) => count === 0).map(([rule]) => rule);

say("4. BILINGUAL GAPS — an English entry with no Arabic form and no exemption");
const gaps = audits.flatMap((a) => a.missing.map((entry) => ({ list: a.list.name, entry })));
console.log(`showing ${gaps.length} of ${gaps.length}`);
for (const gap of gaps) console.log(`  ${gap.list.padEnd(26)} «${gap.entry}»`);
if (gaps.length === 0) console.log("  (none)");

const exemptions = audits.flatMap((a) => a.exempt.map((entry) => ({ list: a.list.name, entry })));
if (exemptions.length > 0) {
  console.log(`\n  recorded as untranslatable (${exemptions.length}):`);
  for (const e of exemptions) {
    console.log(`    ${e.list.padEnd(26)} «${e.entry}»  — ${exemptFor(e.list, e.entry)}`);
  }
}

/**
 * 5. The brand list is a **closed** vocabulary answering an **open** world.
 *
 * `BRAND_TOKENS` disables the brand rule in *both* directions for a brand it
 * has never seen: an unknown query brand leaves `queryBrands` empty and
 * short-circuits the block, and an unknown listing brand is never found as
 * conflicting. The 108-brand sweep fixed that for the catalogue's own brands
 * and could not fix it for anybody else's — noon's third-party sellers are
 * NUEEK, REMAX, URBBKING, kissun, cherosin, zosvoses, and there is no edition
 * of the list that contains the next one.
 *
 * This section measures the exposure rather than trying to close it. A
 * *foreign* leading token is alphabetic, 3+ characters, absent from
 * `BRAND_TOKENS`, and a word the **catalogue has never used anywhere** — that
 * last clause is what separates a seller nobody has heard of from ordinary
 * vocabulary a store happens to lead with (`galaxy`, `cloud`, `alpha`,
 * `watch`, `ipad` all lead titles and none is a rival brand).
 *
 * Read the growth line, not the total. If the count saturates as titles
 * accumulate, enumeration is a strategy; if it keeps climbing, the set is
 * unbounded and no addition to `BRAND_TOKENS` can be the fix.
 */
say("5. UNKNOWN-BRAND EXPOSURE — a closed list against an open world");
const catalogueVocab = new Set(
  PRODUCTS.flatMap((p) => [
    ...tokenizeForMatch(p.name),
    ...tokenizeForMatch(p.nameAr),
    ...tokenizeForMatch(p.brand),
    ...tokenizeForMatch(p.type),
    ...p.keywords.flatMap((k) => tokenizeForMatch(k)),
  ]),
);
const isForeign = (t: string) =>
  /^[a-z]{3,}$/.test(t) && !BRAND_TOKENS.has(t) && !catalogueVocab.has(t);

const distinctTitles = [...new Map(captureRows.map((r) => [`${r.store}|${r.name}`, r])).values()];
const foreignLeads = new Map<string, number>();
const growth: string[] = [];
const running = new Set<string>();
for (const [i, row] of distinctTitles.entries()) {
  const lead = tokenizeForMatch(row.name)[0] ?? "";
  if (isForeign(lead)) {
    foreignLeads.set(lead, (foreignLeads.get(lead) ?? 0) + 1);
    running.add(lead);
  }
  if ((i + 1) % 250 === 0 || i === distinctTitles.length - 1) {
    growth.push(`${i + 1}→${running.size}`);
  }
}
const hapax = [...foreignLeads.values()].filter((n) => n === 1).length;
console.log(`  BRAND_TOKENS entries        ${BRAND_TOKENS.size}`);
console.log(`  distinct captured titles    ${distinctTitles.length}`);
console.log(`  foreign leading tokens      ${foreignLeads.size}`);
console.log(
  `  seen exactly once           ${hapax}` +
    (foreignLeads.size ? `  (${Math.round((hapax / foreignLeads.size) * 100)}%)` : ""),
);
console.log(`  growth (titles→distinct)    ${growth.join("  ")}`);
console.log(
  `\n  Not saturating means the fix is not a longer list. The bound that does\n` +
    `  hold is the catalogue side, which IS closed: ${catalogueVocab.size} tokens across\n` +
    `  ${PRODUCTS.length} products. See CLAUDE.md, "A closed brand list against an open world".`,
);
const topForeign = [...foreignLeads].sort((a, b) => b[1] - a[1]).slice(0, 12);
console.log(`\n  most frequent (showing ${topForeign.length} of ${foreignLeads.size}):`);
for (const [tok, n] of topForeign) console.log(`    ${String(n).padStart(3)}  ${tok}`);

say("SUMMARY");
console.log(
  `  unreachable entries : ${unreachable.length} new (fails the run), ` +
    `${unreachableKnown.length} recorded — of which ` +
    `${unreachableKnown.filter((f) => f.detail.includes("LIVE DEFECT")).length} are live defects`,
);
console.log(`  dead entries        : ${dead.length}   (report only — every one needs an explanation)`);
console.log(`  zero-fire rules     : ${zeroRules.length}${zeroRules.length ? ` — ${zeroRules.join(", ")}` : ""}`);
console.log(`  bilingual gaps      : ${gaps.length}   (fails the run)`);
console.log(`  exempted gaps       : ${exemptions.length}`);

if (unreachable.length > 0 || gaps.length > 0) process.exitCode = 1;
