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
import { readFileSync, readdirSync } from "node:fs";
import { PRODUCTS } from "../src/lib/products.ts";
import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import { htmlCandidateRows, scoreMatch } from "../src/lib/scrape/priceFetcher.ts";
import { matchesToken, tokenizeForMatch } from "../src/lib/scrape/tokenVariants.ts";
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
  for (const line of readFileSync(TRUTH_FILE, "utf8").split("\n")) {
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
 * A row is a *case* for a product only when it names it — the product's
 * required token or its brand.
 *
 * Without this, 681 products × 478 rows is 325,518 pairs of which almost all
 * are a phone page answering a coffee machine, and the corpus measures nothing
 * but how often two unrelated things differ. Deliberately the weakest test that
 * works, and deliberately **not** any matcher rule: a corpus filtered by the
 * rules under test can only confirm them.
 */
function namesTheProduct(row: string, product: (typeof PRODUCTS)[number]): boolean {
  const tokens = new Set(tokenizeForMatch(row));
  const text = normalize(row);
  if (product.baseModel && matchesToken(product.baseModel, tokens, text)) return true;
  return tokenizeForMatch(product.brand).some((t) => tokens.has(t));
}

/** Full text behind each case, for `--accepted`. Snapshot rows stay terse. */
const detail = new Map<string, { product: string; title: string }>();

function snapshot(): { rows: Row[]; titles: number; pages: number } {
  const rows: Row[] = [];
  let titles = 0;
  let pages = 0;

  let files: string[];
  try {
    files = readdirSync("tmp/captures");
  } catch {
    return { rows, titles, pages };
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
    if (parsed.length === 0) continue;
    pages += 1;
    titles += parsed.length;

    for (const product of PRODUCTS) {
      for (const row of parsed) {
        if (!namesTheProduct(row.name, product)) continue;
        const key = titleKey(row.name);
        // The exact-capacity pass, the one the render path runs first.
        const result = scoreMatch(product.name, row.name, true, product.baseModel);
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
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim() || line.startsWith("#")) continue;
    const [key, expect, got, rule] = line.split("\t");
    map.set(key, { key, expect: expect as Row["expect"], got: got as Row["got"], rule });
  }
  return map;
}

const diffAt = process.argv.indexOf("--diff");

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
