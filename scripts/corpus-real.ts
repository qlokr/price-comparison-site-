/**
 * The second corpus: real store titles, not generated ones.
 *
 *   npm run --silent corpus:real > before.tsv    # then change the matcher
 *   npm run --silent corpus:real > after.tsv
 *   npm run corpus:real -- --diff before.tsv after.tsv
 *
 * `corpus:matcher` generates both sides from the catalogue — the query is a
 * product's name and the listing is that same name plus "Midnight Black". It is
 * 1295 cases and it is worth having, but it can only ever test vocabulary the
 * catalogue already contains, and **it missed every defect in CLAUDE.md's own
 * list**: the `43"` against a store's `50 Inch`, «ون بلس» reading as a Plus
 * variant, `Logitech G` donating a standalone letter, a TV model code past the
 * first comma, a rival brand nobody had heard of.
 *
 * Each of those needed a title the catalogue could not have produced. The
 * captures hold 478 of them, written by four stores, with commas and
 * third-party sellers and bundles — so this corpus is the only one that can
 * fail on a word the catalogue has never contained.
 *
 * Same TSV shape and the same classified diff as `corpus:matcher`, so the two
 * are read side by side and a change has to be judged against both. Report both
 * counts, always: a rule that improves the generated corpus while dropping a
 * real cell is a regression with every suite green.
 */
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { PRODUCTS } from "../src/lib/products.ts";
import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import { htmlCandidateRows, scoreMatch, trustsBrandField } from "../src/lib/scrape/priceFetcher.ts";
import { BRAND_TOKENS, matchesToken, tokenizeForMatch } from "../src/lib/scrape/tokenVariants.ts";
import { normalize } from "../src/lib/search.ts";
import type { StoreId } from "../src/lib/types.ts";

const STORES: StoreId[] = ["amazon", "jarir", "noon", "extra"];

/**
 * Hand-classified verdicts, `<product-id>\t<store>\t<title-key>\t<accept|reject>`.
 *
 * The title key is the **whole** normalised title, not a prefix of it. The
 * first cut used 60 characters, which reads better and was wrong: noon writes
 * `Samsung Galaxy S25 Ultra AI Dual SIM Titanium Black 12GB RAM 512GB` and
 * `… 256GB`, and the capacity — the only thing that differs, and the thing the
 * matcher rejects on — falls past character 60. The two rows collapsed into one
 * case, and the corpus reported the 512GB row as *accepted* when the matcher
 * had in fact rejected it on `capacity`. A corpus that merges two listings
 * reports a verdict neither of them got.
 *
 * Pairs absent from the file carry no expectation and are counted as
 * `unclassified`: the corpus still snapshots their verdict, so a diff catches a
 * change, but they cannot contribute a wrong count.
 *
 * Never let the matcher's own verdict seed this file — that calibrates the
 * measurement on the defect, which is the rule `cell-truth.tsv` states too.
 */
const TRUTH_FILE = "scripts/real-corpus-truth.tsv";
const titleKey = (title: string) => normalize(title);

const truth = new Map<string, "accept" | "reject">();
try {
  for (const line of readFileSync(TRUTH_FILE, "utf8").split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("#")) continue;
    const [pid, store, key, verdict] = line.split("\t");
    if (verdict === "accept" || verdict === "reject") truth.set(`${pid}|${store}|${key}`, verdict);
  }
} catch {
  // No truth file: every case is unclassified and the corpus is diff-only.
}

// ---------------------------------------------------------------------------

interface Row {
  key: string;
  expect: "accept" | "reject" | "?";
  got: "accept" | "reject";
  rule: string;
}

/**
 * A row is a *case* for a product when it names it — the product's required
 * token or its brand — **or when it describes the same thing under another
 * brand**.
 *
 * Without a filter, 681 products × 1084 rows is 738,204 pairs of which almost
 * all are a phone page answering a coffee machine, and the corpus measures
 * nothing but how often two unrelated things differ.
 *
 * The name-or-brand test alone had a hole shaped exactly like the defect it
 * most needed to catch. A row stating **only a rival brand** carries neither
 * the product's `baseModel` nor its brand word, so it never became a case at
 * all — and that is the entire unknown-brand class. Measured on the three live
 * TV rows that prompted this:
 *
 *   corpus:real case?  NO  <- "Skyworth, 55 inch, QLED 4K Google TV"   accepted
 *   corpus:real case?  NO  <- "Haier 55" Smart TV, 4K QLED, 60 Hz"     accepted
 *   corpus:real case?  NO  <- "inch QLED 4K 55 Smart TV 55E7Q,HSR"     accepted
 *   corpus:real case?  YES <- "Samsung 55 Inch QLED 4K Q60D Smart TV"
 *
 * All three are wrong prices the matcher accepts at `high` confidence, and the
 * gate was structurally green on every one. A gate blind to a whole defect
 * class is worse than no gate, because it is quoted as evidence.
 *
 * So a row is also a case when it shares **three or more** of the product's
 * non-brand, multi-character name tokens: `Samsung 55" QLED 4K Q60D` yields
 * `[55, inch, qled, 60]` and the Skyworth row hits three of them. Thresholds
 * measured over the committed titles:
 *
 *   N>=2  73,546 cases (+35,056)  accepted 301   all 3 caught, and 35k pairs
 *                                                bought 4 accepted rows
 *   N>=3  46,005 cases  (+7,515)  accepted 297   all 3 caught      <- chosen
 *   N>=4                                         misses Skyworth and amazon
 *
 * Two things this is deliberately not. It is **not** a matcher rule — pure
 * tokenisation, no conflict check, so the corpus cannot be filtered by the
 * rules it exists to test. But it *is* coverage-shaped, and that biases the
 * case set toward rows the score already likes. That bias is the right one
 * here — those rows are precisely the population the conflict rules have to
 * police — and it is also the reason this must never be swapped for
 * `coverage()` itself, which would make the corpus agree with the matcher by
 * construction.
 *
 * Brand tokens are excluded from the overlap so the widened test is reachable
 * only by non-brand evidence, and single characters are excluded because
 * `tokenizeForMatch` splits `Q60D` into `q`,`60`,`d` and a bare `q` is a
 * fragment, not a shared word.
 */
const CASE_TOKEN_OVERLAP = 3;

const identityTokensFor = (product: (typeof PRODUCTS)[number]) =>
  tokenizeForMatch(product.name).filter((t) => t.length > 1 && !BRAND_TOKENS.has(t));

function namesTheProduct(row: string, product: (typeof PRODUCTS)[number]): boolean {
  const tokens = new Set(tokenizeForMatch(row));
  const text = normalize(row);
  if (product.baseModel && matchesToken(product.baseModel, tokens, text)) return true;
  if (tokenizeForMatch(product.brand).some((t) => tokens.has(t))) return true;

  const identity = identityTokensFor(product);
  return (
    identity.length >= CASE_TOKEN_OVERLAP &&
    identity.filter((t) => tokens.has(t)).length >= CASE_TOKEN_OVERLAP
  );
}

/** Full text behind each case, for `--accepted`. Snapshot rows stay terse. */
const detail = new Map<string, { product: string; title: string }>();

/**
 * The corpus input: one row per store title, with the capture it came from.
 *
 * **`tmp/` is gitignored, so the captures are not in the repo** — which meant
 * this corpus could not be a gate anywhere but the machine that took the
 * probes. Run in CI it found zero captures, produced zero cases and passed,
 * which is the worst possible behaviour for a gate: green because it measured
 * nothing.
 *
 * So the extracted titles are committed (`real-corpus-titles.tsv`, ~160 KB)
 * while the raw pages are not (22 MB of HTML). The matcher only ever reads the
 * title, so the distilled file is a complete input for this corpus and not an
 * approximation of one — the one thing it cannot do is answer a question about
 * markup, which is what `diag:selection` and `try:store` keep the captures for.
 *
 * Captures win when present: they are how a *new* title enters the corpus.
 * `--write-baseline` refreshes the committed file from them, so the two cannot
 * drift silently.
 */
const TITLES_FILE = "scripts/real-corpus-titles.tsv";

function sourceRows(): Array<{ storeId: StoreId; file: string; name: string; brand?: string }> {
  const out: Array<{ storeId: StoreId; file: string; name: string; brand?: string }> = [];
  let files: string[] = [];
  try {
    files = readdirSync("tmp/captures");
  } catch {
    files = [];
  }

  for (const file of files.sort()) {
    const storeId = STORES.find((s) => file.startsWith(s));
    if (!storeId) continue;
    const config = STORE_SCRAPE_CONFIG[storeId];
    const raw = readFileSync(`tmp/captures/${file}`, "utf8");
    const parsed = config.jsonSearch
      ? config.jsonSearch.extract(JSON.parse(raw))
      : config.extractFromHtml
        ? config.extractFromHtml(raw)
        : htmlCandidateRows(raw, config, 200);
    for (const row of parsed) out.push({ storeId, file, name: row.name, brand: row.brand });
  }
  if (out.length > 0) return out;

  // No captures on this machine — fall back to the committed titles. The brand
  // is a fourth column, absent on rows written before the field existed.
  try {
    for (const line of readFileSync(TITLES_FILE, "utf8").split(/\r?\n/)) {
      if (!line.trim() || line.startsWith("#")) continue;
      const [store, file, name, brand] = line.split("\t");
      const storeId = STORES.find((s) => s === store);
      if (storeId && name) out.push({ storeId, file, name, brand: brand || undefined });
    }
  } catch {
    // Neither source: the corpus is empty and every caller says so loudly.
  }
  return out;
}

function snapshot(): { rows: Row[]; titles: number; pages: number } {
  const rows: Row[] = [];
  const source = sourceRows();
  const titles = source.length;
  const pages = new Set(source.map((r) => r.file)).size;

  const byFile = new Map<string, typeof source>();
  for (const r of source) (byFile.get(r.file) ?? byFile.set(r.file, []).get(r.file)!).push(r);

  for (const [, parsed] of byFile) {
    const storeId = parsed[0].storeId;

    for (const product of PRODUCTS) {
      for (const row of parsed) {
        if (!namesTheProduct(row.name, product)) continue;
        const key = titleKey(row.name);
        // The exact-capacity pass, the one the render path runs first — and
        // gated on store trust exactly as `explainSelection` gates it, so the
        // corpus measures what the render path actually does.
        const result = scoreMatch(
          product.name,
          row.name,
          true,
          product.baseModel,
          trustsBrandField(storeId) ? row.brand : undefined,
        );
        detail.set(`${product.id}|${storeId}|${key}`, {
          product: product.name,
          title: row.name.replace(/\s+/g, " ").trim(),
        });
        rows.push({
          key: `${product.id}|${storeId}|${key}`,
          expect: truth.get(`${product.id}|${storeId}|${key}`) ?? "?",
          got: result.reject ? "reject" : "accept",
          // Rule name only — the message carries token lists that churn without
          // any behaviour changing. Same choice `corpus:matcher` makes.
          rule: result.reject ? result.reject.split(":")[0] : "match",
        });
      }
    }
  }

  // One product can meet the same title on two captures of the same store;
  // dedupe so a case is a (product, store, title) triple exactly once.
  const seen = new Set<string>();
  return { rows: rows.filter((r) => !seen.has(r.key) && seen.add(r.key)), titles, pages };
}

function parse(path: string): Map<string, Row> {
  const map = new Map<string, Row>();
  for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
    if (!line.trim() || line.startsWith("#")) continue;
    const [key, expect, got, rule] = line.split("\t");
    map.set(key, { key, expect: expect as Row["expect"], got: got as Row["got"], rule });
  }
  return map;
}

const diffAt = process.argv.indexOf("--diff");

/**
 * The committed snapshot the gate compares against.
 *
 * **Why a committed baseline and not just a number.** The wrong *count* is not
 * comparable across capture sets: adding one 50-row noon page legitimately adds
 * wrong cases without any rule changing, and dropping a capture legitimately
 * removes them. CLAUDE.md already records the consequence — the rate "rose"
 * from 24.7% to 30.4% while the matcher got strictly better, purely because the
 * measurement went from 11 categories to 15. A bare threshold would have failed
 * that commit and passed a real regression that happened to land alongside a
 * new capture.
 *
 * So the gate diffs **case by case on the keys the two runs share**, and
 * reports added and dropped cases separately instead of counting them. That is
 * the like-for-like comparison, and it is why `--diff` is the mechanism rather
 * than a stored integer.
 */
const BASELINE_FILE = "scripts/real-corpus-baseline.tsv";

/** Per-category coverage, recorded in the baseline header. */
function coverageByCategory(rows: Row[]): string[] {
  const category = new Map(PRODUCTS.map((p) => [p.id, p.category]));
  const cells = new Map<string, { cases: number; accepted: number; classified: number; wrong: number }>();
  for (const r of rows) {
    const c = category.get(r.key.split("|")[0]) ?? "(unknown)";
    const cell = cells.get(c) ?? { cases: 0, accepted: 0, classified: 0, wrong: 0 };
    cell.cases += 1;
    if (r.got === "accept") cell.accepted += 1;
    if (r.expect !== "?") {
      cell.classified += 1;
      if (r.got !== r.expect) cell.wrong += 1;
    }
    cells.set(c, cell);
  }
  const all = [...new Set(PRODUCTS.map((p) => p.category))].sort();
  const out = [`# category        cases  accepted  classified  wrong`];
  for (const c of all) {
    const cell = cells.get(c) ?? { cases: 0, accepted: 0, classified: 0, wrong: 0 };
    out.push(
      `# ${c.padEnd(15)}${String(cell.cases).padStart(6)}${String(cell.accepted).padStart(10)}` +
        `${String(cell.classified).padStart(12)}${String(cell.wrong).padStart(7)}` +
        (cell.classified === 0 ? "   <-- UNKNOWN rate, not a good one" : ""),
    );
  }
  return out;
}

/**
 * Merge hand-classified rows into the truth file.
 *
 *   npm run corpus:real -- --accepted > rows.txt   # classify by hand, then
 *   npm run corpus:real -- --append-truth rows.tsv
 *
 * Additive and idempotent: an existing verdict is never overwritten by a later
 * run, so re-appending the same file is a no-op and two sessions cannot silently
 * disagree. `real-corpus-truth.tsv` is the one file the matcher is measured
 * against, and a tool that rewrites it could quietly calibrate the measurement
 * on the defect — the mistake its own header warns about.
 */
const appendAt = process.argv.indexOf("--append-truth");
if (appendAt !== -1) {
  const incoming = readFileSync(process.argv[appendAt + 1], "utf8").split(/\r?\n/);
  const added: string[] = [];
  let skipped = 0;
  for (const line of incoming) {
    if (!line.trim() || line.startsWith("#")) continue;
    const [pid, store, key, verdict] = line.split("\t");
    if (verdict !== "accept" && verdict !== "reject") continue;
    if (truth.has(`${pid}|${store}|${key}`)) {
      skipped += 1;
      continue;
    }
    truth.set(`${pid}|${store}|${key}`, verdict);
    added.push([pid, store, key, verdict].join("\t"));
  }
  if (added.length > 0) appendFileSync(TRUTH_FILE, `${added.join("\n")}\n`, "utf8");
  console.log(`appended ${added.length} new verdicts to ${TRUTH_FILE}, ${skipped} already present`);
  process.exit(0);
}

/**
 * The standing gate. Fails when a case moves away from its hand-classified
 * verdict, or when the wrong count rises on the cases both runs share.
 */
if (process.argv.includes("--gate") || process.argv.includes("--write-baseline")) {
  const { rows, titles, pages } = snapshot();

  /**
   * Only the cases the gate can ever fire on.
   *
   * The full snapshot is 36,881 cases and 5.7 MB, rewritten whenever a capture
   * is added — that belongs in a scratch file for `--diff`, not in git history.
   * The gate fails on a hand-classified expectation being missed, so a case
   * matters if it is **classified** (checkable today) or **accepted**
   * (the set `--accepted` hands a human to classify next, so checkable soon).
   * A case that is both unclassified and rejected cannot move either number;
   * if one is classified later it shows up as a new case, which is reported.
   */
  const keep = rows.filter((r) => r.expect !== "?" || r.got === "accept");

  if (process.argv.includes("--write-baseline")) {
    const classified = rows.filter((r) => r.expect !== "?");

    // Refresh the committed input in the same command, so the titles the gate
    // reads in CI are always the titles the baseline was written from.
    const source = sourceRows();
    writeFileSync(
      TITLES_FILE,
      [
        `# Store titles extracted from tmp/captures — the committed input for corpus:real.`,
        `# tmp/ is gitignored (22 MB of HTML); the matcher only reads the title, so this`,
        `# 160 KB distillation is a complete input rather than a sample of one.`,
        `# Regenerate with: npm run corpus:real -- --write-baseline`,
        `# Columns: store, capture, title, and the store's own brand field where it publishes one.`,
        ...source.map((r) =>
          [r.storeId, r.file, r.name.replace(/[\t\n\r]+/g, " "), (r.brand ?? "").replace(/[\t\n\r]+/g, " ")].join("\t"),
        ),
      ].join("\n") + "\n",
      "utf8",
    );

    writeFileSync(
      BASELINE_FILE,
      [
        `# Real-title corpus baseline — see scripts/corpus-real.ts.`,
        `# Regenerate with: npm run corpus:real -- --write-baseline`,
        `# The gate (npm run corpus:real -- --gate) diffs against this case by case,`,
        `# so a changed capture set shows up as added/dropped cases, never as a rate.`,
        `#`,
        `# ${rows.length} cases, ${classified.length} classified, ` +
          `${classified.filter((r) => r.got !== r.expect).length} wrong, ` +
          `from ${titles} titles across ${pages} captured pages.`,
        `#`,
        `# Per-category coverage AT THE TIME THIS WAS WRITTEN. A category with 0`,
        `# classified rows has an UNKNOWN wrong-rate, not a zero one — four of`,
        `# fifteen were in that state when this mechanism was added.`,
        `#`,
        `# ${keep.length} cases stored (classified or accepted). The other`,
        `# ${rows.length - keep.length} are unclassified rejections, which cannot move the gate.`,
        `#`,
        `# Totals the gate compares directly. "accepted" is what catches a matcher`,
        `# that loosened: newly-accepted rows arrive as *new* cases and so escape the`,
        `# case-by-case diff entirely, which is the one direction that puts a wrong`,
        `# price in front of a shopper. Only compared when the capture set is`,
        `# identical — a new capture legitimately adds accepted rows.`,
        `#meta\tpages=${pages}\ttitles=${titles}\tcases=${rows.length}\taccepted=${rows.filter((r) => r.got === "accept").length}`,
        ...coverageByCategory(rows),
        ...keep.map((r) => [r.key, r.expect, r.got, r.rule].join("\t")),
      ].join("\n") + "\n",
      "utf8",
    );
    console.log(`wrote ${keep.length} of ${rows.length} cases to ${BASELINE_FILE}`);
    process.exit(0);
  }

  let before: Map<string, Row>;
  try {
    before = parse(BASELINE_FILE);
  } catch {
    console.error(`No ${BASELINE_FILE}. Create it with: npm run corpus:real -- --write-baseline`);
    process.exit(2);
  }

  const after = new Map(keep.map((r) => [r.key, r]));
  const shared = [...before.keys()].filter((k) => after.has(k));
  const harmful: string[] = [];
  for (const key of shared) {
    const b = before.get(key)!;
    const a = after.get(key)!;
    if (a.got === b.got || a.expect === "?") continue;
    if (a.got !== a.expect) harmful.push(`  ${key}  ${b.got}(${b.rule}) -> ${a.got}(${a.rule})  want ${a.expect}`);
  }
  /**
   * Both sides judged against **today's** truth, not against the verdict each
   * run recorded at the time.
   *
   * Reading `expect` out of the baseline made classifying a row fail the gate:
   * a case that was `?` yesterday counted as not-wrong, and the moment a human
   * marked it `reject` it counted as wrong, so the number rose with nothing in
   * the matcher having changed. That penalises the one activity this whole
   * mechanism exists to encourage. Holding the expectation fixed across both
   * sides isolates the matcher, which is the only thing the gate is measuring.
   */
  const wrongIn = (m: Map<string, Row>) =>
    shared.filter((k) => {
      const expect = after.get(k)!.expect;
      return expect !== "?" && m.get(k)!.got !== expect;
    }).length;
  const wrongBefore = wrongIn(before);
  const wrongAfter = wrongIn(after);
  const added = [...after.keys()].filter((k) => !before.has(k));
  const dropped = [...before.keys()].filter((k) => !after.has(k));

  /**
   * The over-acceptance check the case-by-case diff structurally cannot make.
   *
   * Measured: dropping `SEARCH_MIN_SCORE` to 0.30 produced **412 newly accepted
   * rows and HARMFUL=0**, because every one of them was a previously-rejected
   * unclassified case and therefore a *new* key. The diff reported OK on a
   * matcher that had just started accepting a third more rows. Raising the
   * floor to 0.95 was caught (HARMFUL=37) — so without this the gate watched
   * only the direction that produces empty cells, and ignored the one that
   * produces wrong prices.
   */
  const meta = Object.fromEntries(
    (readFileSync(BASELINE_FILE, "utf8").split(/\r?\n/).find((l) => l.startsWith("#meta")) ?? "")
      .split("\t")
      .slice(1)
      .map((kv) => kv.split("=") as [string, string]),
  );
  const sameCaptureSet =
    meta.pages === String(pages) && meta.titles === String(titles) && meta.cases === String(rows.length);
  const acceptedNow = rows.filter((r) => r.got === "accept").length;
  const acceptedWas = Number(meta.accepted ?? NaN);
  const loosened = sameCaptureSet && Number.isFinite(acceptedWas) && acceptedNow > acceptedWas;

  console.log(
    `GATE  shared=${shared.length}  wrong ${wrongBefore} -> ${wrongAfter}  ` +
      `HARMFUL=${harmful.length}  new-cases=${added.length}  dropped-cases=${dropped.length}`,
  );
  console.log(
    `      accepted ${Number.isFinite(acceptedWas) ? acceptedWas : "?"} -> ${acceptedNow}` +
      `  captures ${sameCaptureSet ? "unchanged" : "CHANGED — accepted not compared"}`,
  );

  /**
   * Per store, because "no store's wrong rate may worsen" is a per-store
   * promise and a total can hide a trade between two of them. Read as
   * `wrong/classified`: the denominator is hand-classified cases, so a store
   * with few classified rows has an *unknown* rate, not a good one — the same
   * caveat `coverageByCategory` carries.
   */
  const perStore = STORES.map((store) => {
    const keys = shared.filter((k) => k.split("|")[1] === store && after.get(k)!.expect !== "?");
    const wrongOf = (m: Map<string, Row>) =>
      keys.filter((k) => m.get(k)!.got !== after.get(k)!.expect).length;
    return `${store} ${wrongOf(before)}->${wrongOf(after)}/${keys.length}`;
  });
  console.log(`      by store  ${perStore.join("  ·  ")}`);
  if (loosened) {
    console.log(
      `\n  The matcher accepts ${acceptedNow - acceptedWas} more rows than the baseline on an\n` +
        `  identical capture set. Classify them (npm run corpus:real -- --accepted) before\n` +
        `  regenerating: unclassified acceptances are exactly where a wrong price hides.`,
    );
  }
  if ((added.length > 0 || dropped.length > 0) && !loosened) {
    console.log(
      `  ${added.length} added / ${dropped.length} dropped cases are excluded from the diff above` +
        (sameCaptureSet
          ? ` —\n  the capture set is unchanged, so these are rows that changed verdict into or\n  out of the stored set. Read them before regenerating.`
          : ` —\n  the capture set changed. Regenerate the baseline once you have read them.`),
    );
  }
  if (harmful.length > 0) {
    console.log(`\n--- HARMFUL (showing ${harmful.length} of ${harmful.length}) ---`);
    for (const h of harmful) console.log(h);
  }
  if (harmful.length > 0 || wrongAfter > wrongBefore || loosened) {
    console.log(`\nFAIL: the real-title corpus got worse.`);
    process.exitCode = 1;
  } else {
    console.log(`OK`);
  }
  process.exit();
}

/**
 * The rows the matcher **accepts**, side by side with the query, ready to be
 * classified into `real-corpus-truth.tsv`.
 *
 * These are the cases that matter most: an accepted row is a price a shopper
 * sees, so a wrong verdict here is a wrong price, while a wrong rejection is an
 * empty cell. Prints the whole title — never conclude anything from a truncated
 * one, which has invented three defects in this project that did not exist.
 */
if (process.argv.includes("--accepted")) {
  const { rows } = snapshot();
  const accepted = rows.filter((r) => r.got === "accept");
  console.log(`showing ${accepted.length} of ${accepted.length} accepted cases\n`);
  for (const r of accepted) {
    const d = detail.get(r.key)!;
    const mark = r.expect === "?" ? "unclassified" : r.expect;
    console.log(`${r.key.split("|").slice(0, 2).join("\t")}\t${titleKey(d.title)}\t${mark}`);
    console.log(`    query « ${d.product} »`);
    console.log(`    title « ${d.title} »`);
  }
  process.exit(0);
}

if (diffAt === -1) {
  const { rows, titles, pages } = snapshot();
  const classified = rows.filter((r) => r.expect !== "?");
  const wrong = classified.filter((r) => r.got !== r.expect);

  console.log(`# cases=${rows.length} classified=${classified.length} wrong=${wrong.length}`);
  console.log(`# from ${titles} real store titles across ${pages} captured pages`);
  if (rows.length === 0) {
    console.log("# (no captures in tmp/captures — copy a probe out of tmp/ to build this corpus)");
  }
  for (const r of rows) console.log([r.key, r.expect, r.got, r.rule].join("\t"));
} else {
  const before = parse(process.argv[diffAt + 1]);
  const after = parse(process.argv[diffAt + 2]);
  const buckets = { HARMFUL: [] as string[], HELPFUL: [] as string[], CHURN: [] as string[], UNCLASSIFIED: [] as string[] };

  for (const [key, b] of before) {
    const a = after.get(key);
    if (!a) continue;
    if (a.got === b.got) {
      if (a.rule !== b.rule) buckets.CHURN.push(`${key}  ${b.rule} -> ${a.rule}  (${a.got})`);
      continue;
    }
    // A verdict change on a case nobody has classified is neither good nor bad
    // yet — it is a row that needs reading, and hiding it in CHURN is how a
    // real regression on real data goes unnoticed.
    if (a.expect === "?") {
      buckets.UNCLASSIFIED.push(`${key}  ${b.got}(${b.rule}) -> ${a.got}(${a.rule})`);
      continue;
    }
    buckets[a.got === a.expect ? "HELPFUL" : "HARMFUL"].push(
      `${key}  ${b.got}(${b.rule}) -> ${a.got}(${a.rule})  want ${a.expect}`,
    );
  }

  const added = [...after.keys()].filter((k) => !before.has(k));
  const removed = [...before.keys()].filter((k) => !after.has(k));
  console.log(
    `compared=${[...before.keys()].filter((k) => after.has(k)).length} ` +
      `HARMFUL=${buckets.HARMFUL.length} HELPFUL=${buckets.HELPFUL.length} ` +
      `CHURN=${buckets.CHURN.length} UNCLASSIFIED-FLIP=${buckets.UNCLASSIFIED.length} ` +
      `new-cases=${added.length} dropped-cases=${removed.length}`,
  );
  for (const [name, lines] of Object.entries(buckets)) {
    if (lines.length === 0) continue;
    console.log(`\n--- ${name} (${lines.length}) ---`);
    for (const line of lines) console.log(`  ${line}`);
  }
  if (buckets.HARMFUL.length > 0) process.exitCode = 1;
}
