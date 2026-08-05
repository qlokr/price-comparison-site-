/**
 * The gate a new catalogue product has to pass before it ships.
 *
 *   npm run check:product                 # the whole catalogue
 *   npm run check:product -- iphone-16    # one product, or any id substring
 *   npm run check:product -- --verbose    # print every product, not just failures
 *
 * Adding a product used to have no safety net at all. Every check here exists
 * because a *specific* shape of bad row shipped and was found weeks later by a
 * screenshot — so each one names the defect it replays rather than describing a
 * general principle.
 *
 * FAIL is a bad row: it exits non-zero and `npm run test:scrape` runs this
 * first, so it cannot ship quietly. WARN is a row worth a human's attention
 * that may still be correct — a genuine bargain really is a third of its
 * category's median.
 *
 * **The baseline is what makes this a usable gate.** Run against today's
 * catalogue it finds 605 failures, and a check that is red on arrival is a
 * check nobody runs. `check-product-baseline.tsv` records every one of them, so
 * the exit code answers the only question a gate can usefully answer — *did
 * this commit make it worse* — while every finding stays printed and countable.
 * That is the same shape as the corpus's "5 wrong is the honest baseline rather
 * than a target".
 *
 * A baselined row that starts passing is reported as FIXED and fails the run
 * too, because a baseline nobody prunes stops describing anything.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { PRODUCTS } from "../src/lib/products.ts";
import { scoreMatch } from "../src/lib/scrape/priceFetcher.ts";
import { CATEGORY_NOUNS, tokenizeForMatch } from "../src/lib/scrape/tokenVariants.ts";
import { normalize } from "../src/lib/search.ts";
import type { Product } from "../src/lib/types.ts";

/** The corpus's store suffix, so the self case here and there are the same case. */
const STORE_SUFFIX = "Midnight Black";

type Level = "FAIL" | "WARN";
interface Issue {
  pid: string;
  check: string;
  level: Level;
  detail: string;
}

const issues: Issue[] = [];
const fail = (pid: string, check: string, detail: string) =>
  issues.push({ pid, check, level: "FAIL", detail });
const warn = (pid: string, check: string, detail: string) =>
  issues.push({ pid, check, level: "WARN", detail });

// ---------------------------------------------------------------------------
// 1. Self-match — a row that cannot find itself is dead data.
// ---------------------------------------------------------------------------

function checkSelfMatch(product: Product): void {
  const result = scoreMatch(product.name, `${product.name} ${STORE_SUFFIX}`, { baseModel: product.baseModel });
  if (result.reject) {
    fail(product.id, "self-match", `own name rejected — ${result.reject}`);
  }
}

/**
 * 2. Arabic parity — the same product, written the way amazon.sa writes it.
 *
 * amazon.sa answers an English URL with an Arabic title, so a vocabulary entry
 * that exists only in English is a guaranteed empty cell on the one store that
 * is often cheapest. `سيريز` and `برو` each shipped green on an all-English
 * test suite and failed live; this is that assertion, applied to every product
 * instead of the one somebody remembered to write it for.
 *
 * The catalogue's own `nameAr` stands in for the store title. It is not a store
 * title — but a matcher that cannot join a product to the catalogue's *own*
 * Arabic spelling certainly cannot join it to a store's.
 */
function checkArabicParity(product: Product): void {
  const result = scoreMatch(product.name, product.nameAr, { baseModel: product.baseModel });
  if (result.reject) {
    fail(product.id, "arabic-parity", `nameAr «${product.nameAr}» rejected — ${result.reject}`);
  }
}

/**
 * 3. Sibling isolation, in **both** directions.
 *
 * A sibling accepting this product is a wrong price on the sibling's page; this
 * product accepting the sibling is a wrong price on its own. The corpus tests
 * one direction against one peer; this tests both against every peer sharing
 * brand and family, which is the set a store's search results actually mix.
 *
 * The nearest surviving sibling is printed with its score even when it passes,
 * because "rejected by nothing but a 0.66 against a 0.65 floor" is a different
 * kind of safe from "rejected by a model-code conflict".
 */
function checkSiblings(product: Product, verbose: boolean): void {
  let nearest: { peer: Product; score: number; rule: string; dir: string } | null = null;

  for (const peer of PRODUCTS) {
    if (peer.id === product.id) continue;
    if (peer.brand !== product.brand || peer.family !== product.family) continue;

    for (const [dir, query, listing, baseModel] of [
      ["takes", product.name, peer.name, product.baseModel],
      ["taken-by", peer.name, product.name, peer.baseModel],
    ] as const) {
      const result = scoreMatch(query, listing, { baseModel: baseModel });
      if (!result.reject) {
        fail(
          product.id,
          "sibling",
          `${dir} ${peer.id} at score ${result.score.toFixed(3)} — «${peer.name}»`,
        );
        continue;
      }
      // Track the closest call among the ones that *did* reject, so a
      // near-miss is visible before it becomes a regression.
      if (!nearest || result.score > nearest.score) {
        nearest = { peer, score: result.score, rule: result.reject.split(":")[0], dir };
      }
    }
  }

  if (verbose && nearest) {
    console.log(
      `    nearest sibling: ${nearest.peer.id} (${nearest.dir}) ` +
        `score ${nearest.score.toFixed(3)} held by ${nearest.rule}`,
    );
  }
}

/**
 * 4. baseModel sanity — the required token must name the product, not its class.
 *
 * `Intel Core i5-14600K Processor` required `processor`, which a Galaxy A36
 * listing satisfies further along its own title. Three such entries have
 * shipped and each let a sibling through, so the check is mechanical: the token
 * must not be in `CATEGORY_NOUNS`, and it must actually appear in the product's
 * own name or a store will never see it.
 */
/**
 * Words that are not an identity even though they are not category nouns.
 *
 * `CATEGORY_NOUNS` catches `processor` and `pad`. It does not catch the two
 * shapes the category sweep found, and each cost a real cell on a live page:
 *
 *  - **a colour.** `WD Blue SN580` required `blue`, and eXtra answered the
 *    query with 49 rows of *blue-coloured* products — a steam iron, an air
 *    purifier, four MacBooks in Sky Blue. The line word is real, the token is
 *    the most common adjective in retail, and `SN580` is the identity.
 *  - **a spec or form factor.** `Samsung 990 PRO NVMe SSD` required `nvme`,
 *    which every SSD carries and Jarir's own `Samsung 990 Pro with Heatsink,
 *    2 TB` does not print at all; `Fujifilm X100VI Compact Camera` required
 *    `compact`, and noon's genuine `FUJIFILM Digital Camera X100VI Silver` at
 *    8,700 SAR was rejected on it.
 *
 * A colour fails in the *permissive* direction (everything carries it) and a
 * spec word fails in both — absent from the listings that matter, present on
 * the ones that do not. Neither is fixable in the matcher: `base-model` is
 * doing exactly what it is told.
 */
const NON_IDENTITY_WORDS = new Set([
  // colours, English and the Arabic a store actually prints
  "black", "white", "blue", "red", "green", "silver", "gold", "grey", "gray",
  "pink", "purple", "yellow", "orange", "graphite", "titanium", "midnight",
  "اسود", "ابيض", "ازرق", "احمر", "اخضر", "فضي", "ذهبي", "رمادي", "وردي",
  // specs, interfaces and form factors every unit in the class carries
  "nvme", "ssd", "hdd", "compact", "portable", "wireless", "wired", "mini",
  "slim", "pro", "plus", "max", "ultra", "lite", "gaming", "smart", "internal",
  "external", "mechanical", "bluetooth", "usb",
  "لاسلكي", "سلكي", "محمول", "داخلي", "خارجي",
]);

function checkBaseModel(product: Product): void {
  const required = product.baseModel?.trim();
  if (!required) return;

  for (const form of tokenizeForMatch(required)) {
    if (NON_IDENTITY_WORDS.has(form)) {
      fail(
        product.id,
        "base-model",
        `"${required}" is a colour or a class word (${form}) — it names no model, ` +
          `so it is carried by rows that are not the product and dropped by rows that are`,
      );
      return;
    }
  }

  for (const form of tokenizeForMatch(required)) {
    if (CATEGORY_NOUNS.has(form)) {
      fail(
        product.id,
        "base-model",
        `"${required}" is a category noun (${form}) — every competitor in the category carries it`,
      );
      return;
    }
  }

  const nameTokens = new Set([
    ...tokenizeForMatch(product.name),
    ...tokenizeForMatch(product.nameAr),
    ...product.keywords.flatMap((k) => tokenizeForMatch(k)),
  ]);
  if (!tokenizeForMatch(required).some((t) => nameTokens.has(t))) {
    fail(product.id, "base-model", `"${required}" appears in neither the name, nameAr nor keywords`);
  }
}

/**
 * 7. Under-specific name — the catalogue is vaguer than every real listing.
 *
 * `apple-smart-folio-ipad` is «Apple Smart Folio for iPad». It passes
 * `self-match` at **1.00**, and it cannot match a single thing Apple sells:
 * the real product is `Smart Folio for iPad Pro 13-inch (M4)`, and `Pro` is a
 * `MODEL_QUALIFIERS` entry the query never asked for, so `qualifier` rejects
 * every listing in the category. Every guard is behaving correctly and the
 * product still has no price anywhere.
 *
 * **Self-match is structurally blind to this.** It asks whether a name matches
 * itself, and a vague name matches itself perfectly — the vaguer it is, the
 * more certainly it passes. The defect is a *relation between the name and the
 * world*, so the check needs a second, more specific string, and the catalogue
 * already carries one: `fits` names the device the accessory is for, which is
 * the word a store puts in the title.
 *
 * Appended rather than joined with "for": the matcher reads a token set, and an
 * invented `for` would additionally be judged by `looksLikeCompatibilityItem`,
 * which is a different rule answering a different question. Verified against a
 * real title — `Apple Smart Folio for iPad Pro 13-inch (M4) - Black` rejects
 * with the same `qualifier` this synthesises.
 *
 * **The rule name in the detail is the whole reading.** `qualifier`,
 * `generation` and `model-number` mean the listing is more specific about the
 * same product — genuine under-specificity, and an empty cell on every store
 * that names the device. `brand` means something else: the fits entry is
 * another manufacturer's device (`UGREEN HDMI Cable` ← `PlayStation 5`), which
 * is the third-party-case shape CLAUDE.md records separately and not this
 * class. Both are worth seeing; they need different fixes.
 *
 * Only fires when **every** fits entry is rejected. One that matches means the
 * name is specific enough to reach at least part of its own market.
 */
function checkUnderSpecific(product: Product): void {
  const fits = product.fits ?? [];
  if (fits.length === 0) return;

  const verdicts = fits.map((fit) => ({
    fit,
    reject: scoreMatch(product.name, `${product.name} ${fit}`, { baseModel: product.baseModel }).reject,
  }));
  if (verdicts.some((v) => !v.reject)) return;

  const rules = [...new Set(verdicts.map((v) => v.reject!.split(":")[0]))].join(", ");
  fail(
    product.id,
    "under-specific",
    `«${product.name}» matches itself but no listing that names the device it fits — ` +
      `all ${fits.length} (${fits.join(", ")}) rejected on ${rules}`,
  );
}

/**
 * 5. Reference price sanity.
 *
 * `basePrice` is never displayed, but `explainPriceSanity` and
 * `CATEGORY_PRICE_FLOOR` both divide by it — so a wrong number does not show up
 * as a wrong price, it shows up as a *working guard going quiet*. A 10× typo
 * moves the floor for that product to a tenth of what it should be.
 *
 * The median is the right reference and the mean is not: one 40,000 SAR TV in a
 * category of 30 drags a mean far enough that nothing else can look wrong.
 *
 * Scoped to the fine-grained `type` where that group is big enough to have a
 * median at all, and to the broad `category` otherwise. `components` spans a
 * 39 SAR stick of RAM and an 11,499 SAR graphics card, so a category median
 * there flags a third of the catalogue and is read by nobody; «هاتف ذكي» is a
 * reference a price can actually be wrong against.
 */
function checkPrice(product: Product, medians: Map<string, number>): void {
  const scope = medians.has(`${product.category}/${product.type}`)
    ? `${product.category}/${product.type}`
    : product.category;
  const median = medians.get(scope)!;
  const ratio = product.basePrice / median;
  if (ratio > 3 || ratio < 1 / 3) {
    warn(
      product.id,
      "price",
      `${product.basePrice} is ${ratio.toFixed(2)}× the ${scope} median (${median})`,
    );
  }
}

/**
 * 6. Notation coverage — a mark `normalize()` deletes, with nothing to rescue it.
 *
 * `normalize()` maps every non-alphanumeric run to a space. That is right for
 * the punctuation stores scatter through titles and catastrophic for the marks
 * that *name* something: `S25+` and `S25` reduce to the same string, and `43"`
 * loses the one character saying the number is a size. Each cost a whole class
 * of product — 16 for the `+`, 85 for the inch mark — and each was invisible
 * until somebody looked at a screenshot.
 *
 * Both are rescued now, by `spellOutPlus` and `spellOutInches` on the matcher's
 * path. The check is therefore not "does the name contain a mark" but "does it
 * contain a mark that **survives nothing**": tokenise the name and compare the
 * result against the name with the mark simply removed. If the two are
 * identical, the mark carried no information into the matcher — which is
 * exactly the state `43"` was in for weeks.
 */
const RESCUED = /[+"″]/;

function checkNotation(product: Product): void {
  // Marks fused inside a word — `S25+`, `43"`, `Wi-Fi`, `13.6"`. A mark between
  // two words is ordinary punctuation and carries nothing.
  const fused = product.name.match(/[\p{L}\p{N}]+[^\p{L}\p{N}\s][\p{L}\p{N}]*/gu) ?? [];
  for (const run of fused) {
    const mark = run.replace(/[\p{L}\p{N}]/gu, "");
    if (!RESCUED.test(mark)) continue;

    const withMark = tokenizeForMatch(run).join(" ");
    const withoutMark = tokenizeForMatch(run.replace(/[^\p{L}\p{N}\s]/gu, "")).join(" ");
    if (withMark === withoutMark) {
      warn(
        product.id,
        "notation",
        `"${run}" — the ${mark.trim()} is erased by normalize() and nothing spells it out, ` +
          `so the matcher reads it as "${withMark}"`,
      );
    }
  }

  /**
   * ...and the other direction: a notation the catalogue uses that no store
   * does. Measured against real captured titles rather than asserted, because
   * "no store writes it this way" is a claim about stores.
   */
  for (const run of fused) {
    const mark = run.replace(/[\p{L}\p{N}]/gu, "").trim();
    if (!mark || RESCUED.test(mark) || mark === "." || mark === "-") continue;
    if (STORE_MARKS.size > 0 && !STORE_MARKS.has(mark)) {
      warn(
        product.id,
        "notation",
        `"${run}" uses «${mark}», which appears in none of the ${STORE_TITLES} captured store titles`,
      );
    }
  }
}

/**
 * Marks that real store titles actually use, harvested from `tmp/captures`.
 *
 * Empty when there are no captures, and the check above then stays silent —
 * concluding "no store writes it this way" from an empty sample is the mistake
 * CLAUDE.md records three times over.
 */
const STORE_MARKS = new Set<string>();
let STORE_TITLES = 0;
for (const dir of ["tmp/captures"]) {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    continue;
  }
  for (const name of names) {
    const raw = readFileSync(`${dir}/${name}`, "utf8");
    // Deliberately crude: any quoted or tag-bounded run of text. This only has
    // to sample the punctuation stores use, not parse the page.
    for (const title of raw.match(/[\p{L}\p{N}][^<>"{}]{10,120}/gu) ?? []) {
      STORE_TITLES += 1;
      for (const run of title.match(/[\p{L}\p{N}]+[^\p{L}\p{N}\s][\p{L}\p{N}]+/gu) ?? []) {
        STORE_MARKS.add(run.replace(/[\p{L}\p{N}]/gu, "").trim());
      }
    }
  }
}

// ---------------------------------------------------------------------------

const args = process.argv.slice(2);
const verbose = args.includes("--verbose");
const filter = args.find((a) => !a.startsWith("--"));

const selected = filter
  ? PRODUCTS.filter((p) => p.id.includes(filter) || p.name.toLowerCase().includes(filter.toLowerCase()))
  : PRODUCTS;

if (selected.length === 0) {
  console.error(`No product matches "${filter}".`);
  process.exit(2);
}

/**
 * Medians per `category` and per `category/type`, always over the **whole**
 * catalogue even when one product is selected — a median of one row is not a
 * reference. A type group under five rows does not get one either, and falls
 * back to its category.
 */
const medians = new Map<string, number>();
const groups = new Map<string, number[]>();
for (const product of PRODUCTS) {
  for (const key of [product.category, `${product.category}/${product.type}`]) {
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(product.basePrice);
  }
}
for (const [key, prices] of groups) {
  if (key.includes("/") && prices.length < 5) continue;
  prices.sort((a, b) => a - b);
  medians.set(key, prices[Math.floor(prices.length / 2)]);
}

for (const product of selected) {
  if (verbose) console.log(`  ${product.id.padEnd(32)} ${product.name}`);
  checkSelfMatch(product);
  checkArabicParity(product);
  checkSiblings(product, verbose);
  checkBaseModel(product);
  checkUnderSpecific(product);
  checkPrice(product, medians);
  checkNotation(product);
}

/**
 * Known failures, as `<product-id>\t<check>`.
 *
 * Regenerate with `npm run check:product -- --write-baseline` **only** after
 * reading what changed. The file is a list of defects, not a list of
 * exemptions: every line is a product that will show a wrong or missing price
 * on some store, and the count going down is the point.
 */
const BASELINE_FILE = "scripts/check-product-baseline.tsv";
const baseline = new Set<string>();
try {
  for (const line of readFileSync(BASELINE_FILE, "utf8").split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("#")) continue;
    const [pid, check] = line.split("\t");
    baseline.add(`${pid}|${check}`);
  }
} catch {
  // No baseline yet: every failure is new, which is the correct reading.
}

if (args.includes("--write-baseline")) {
  if (filter) {
    console.error("--write-baseline needs the whole catalogue; drop the filter.");
    process.exit(2);
  }
  const lines = [...new Set(issues.filter((i) => i.level === "FAIL").map((i) => `${i.pid}\t${i.check}`))].sort();
  writeFileSync(
    BASELINE_FILE,
    `# Known check:product failures — see scripts/check-product.ts.\n` +
      `# Every line is a real defect: a product that will show a wrong or missing\n` +
      `# price on some store. Shrink it; never grow it to make a run green.\n` +
      `# Regenerate with: npm run check:product -- --write-baseline\n` +
      `${lines.join("\n")}\n`,
    "utf8",
  );
  console.log(`wrote ${lines.length} baseline entries to ${BASELINE_FILE}`);
  process.exit(0);
}

const all = issues.filter((i) => i.level === "FAIL");
const fails = all.filter((i) => !baseline.has(`${i.pid}|${i.check}`));
const known = all.filter((i) => baseline.has(`${i.pid}|${i.check}`));
const warns = issues.filter((i) => i.level === "WARN");

/**
 * Baselined entries that no longer fail. Only meaningful over the whole
 * catalogue — a filtered run legitimately never reaches most of them.
 */
const stillFailing = new Set(all.map((i) => `${i.pid}|${i.check}`));
const fixed = filter ? [] : [...baseline].filter((key) => !stillFailing.has(key));

const report = (label: string, rows: Issue[]) => {
  if (rows.length === 0) return;
  console.log(`\n--- ${label} (${rows.length}) ---`);
  // Grouped by check, because a rule that fires on 40 products is a different
  // problem from 40 unrelated products each tripping something different.
  const byCheck = new Map<string, Issue[]>();
  for (const issue of rows) {
    if (!byCheck.has(issue.check)) byCheck.set(issue.check, []);
    byCheck.get(issue.check)!.push(issue);
  }
  for (const [check, group] of [...byCheck].sort((a, b) => b[1].length - a[1].length)) {
    console.log(`\n  ${check} — ${group.length}`);
    for (const issue of group) console.log(`    ${issue.pid.padEnd(30)} ${issue.detail}`);
  }
};

report("NEW FAILURE", fails);
report("KNOWN (baselined)", known);
report("WARN", warns);

if (fixed.length > 0) {
  console.log(`\n--- FIXED, drop from the baseline (${fixed.length}) ---`);
  for (const key of fixed.sort()) console.log(`    ${key.replace("|", "  ")}`);
}

console.log(
  `\nchecked ${selected.length} of ${PRODUCTS.length} products` +
    `  captures sampled=${STORE_TITLES} title-like runs, ${STORE_MARKS.size} distinct marks`,
);
console.log(
  `NEW=${fails.length}  KNOWN=${known.length}  FIXED=${fixed.length}  WARN=${warns.length}`,
);
if (fails.length > 0 || fixed.length > 0) process.exitCode = 1;
