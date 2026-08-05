/**
 * Whole-catalogue snapshot of the matcher's accept/reject decisions.
 *
 *   npm run corpus:matcher > before.tsv     # then change the matcher
 *   npm run corpus:matcher > after.tsv
 *   npm run corpus:matcher -- --diff before.tsv after.tsv
 *
 * Two cases per product, both generated from the catalogue so the corpus grows
 * with it and nobody has to hand-maintain a fixture list:
 *
 *  • **self** — the product's own name, as a store would print it (a trailing
 *    colour/packaging word). Must ACCEPT. A regression here is an empty price
 *    cell on a product four stores actually sell.
 *  • **sibling** — the most confusable *other* product: same brand, same
 *    category, highest token overlap. Must REJECT. A regression here is a wrong
 *    price in front of a shopper, which is the worse failure.
 *
 * A product with no same-brand, same-category peer contributes only the self
 * case; that is why the total is not exactly twice the catalogue size.
 *
 * The diff is classified rather than just printed:
 *
 *  • HARMFUL  — a case moved away from its expected verdict.
 *  • HELPFUL  — a case moved onto it.
 *  • CHURN    — the verdict is unchanged but the rule that decided it changed.
 *
 * HARMFUL must be 0. HELPFUL is the point of the change. CHURN is noise unless
 * it is large, in which case a rule is firing for a reason nobody intended.
 */
import { readFileSync } from "node:fs";
import { PRODUCTS } from "../src/lib/products.ts";
import { scoreMatch } from "../src/lib/scrape/priceFetcher.ts";
import { derivedHeadStats, tokenizeForMatch } from "../src/lib/scrape/tokenVariants.ts";
import type { Product } from "../src/lib/types.ts";

/**
 * What a store adds after the identity — colour and packaging.
 *
 * Deliberately digit-free. A suffix carrying a number ("5G") donates it to the
 * listing's model numbers and makes the self case test the suffix rather than
 * the product.
 */
const STORE_SUFFIX = "Midnight Black";

/** Most confusable peer: same brand and category, most tokens in common. */
function sibling(product: Product, all: Product[]): Product | null {
  const own = new Set(tokenizeForMatch(product.name));
  let best: Product | null = null;
  let bestShared = 0;
  for (const other of all) {
    if (other.id === product.id) continue;
    if (other.brand !== product.brand || other.category !== product.category) continue;
    const shared = tokenizeForMatch(other.name).filter((t) => own.has(t)).length;
    // Ties break on id so the corpus is stable across runs and machines.
    if (shared > bestShared || (shared === bestShared && best && other.id < best.id)) {
      best = other;
      bestShared = shared;
    }
  }
  return bestShared > 0 ? best : null;
}

interface Row {
  key: string;
  expect: "accept" | "reject";
  got: "accept" | "reject";
  rule: string;
}

function snapshot(): Row[] {
  const rows: Row[] = [];
  const push = (
    key: string,
    expect: Row["expect"],
    query: string,
    listing: string,
    baseModel?: string,
  ) => {
    // The required token is part of the verdict, so the corpus must pass it or
    // it would snapshot a matcher the app never runs.
    const result = scoreMatch(query, listing, { baseModel: baseModel });
    rows.push({
      key,
      expect,
      got: result.reject ? "reject" : "accept",
      // The rule *name* only — the message carries token lists that churn for
      // reasons that are not behaviour changes.
      rule: result.reject ? result.reject.split(":")[0] : "match",
    });
  };

  for (const product of PRODUCTS) {
    push(`${product.id}|self`, "accept", product.name, `${product.name} ${STORE_SUFFIX}`, product.baseModel);
    const peer = sibling(product, PRODUCTS);
    if (peer) push(`${product.id}|sibling:${peer.id}`, "reject", product.name, peer.name, product.baseModel);
  }
  return rows;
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

const diffArgs = process.argv.indexOf("--diff");
if (diffArgs === -1) {
  const rows = snapshot();
  const wrong = rows.filter((r) => r.got !== r.expect);
  const heads = derivedHeadStats();
  console.log(`# cases=${rows.length} wrong=${wrong.length}`);
  // The head vocabulary is derived from the catalogue, so it moves when the
  // catalogue does. `unlisted` is the point: heads no hand-written table holds.
  console.log(`# heads=${heads.heads} families=${heads.families} unlisted=${heads.unlisted}`);
  for (const r of rows) console.log([r.key, r.expect, r.got, r.rule].join("\t"));
} else {
  const before = parse(process.argv[diffArgs + 1]);
  const after = parse(process.argv[diffArgs + 2]);
  const buckets = { HARMFUL: [] as string[], HELPFUL: [] as string[], CHURN: [] as string[] };

  for (const [key, b] of before) {
    const a = after.get(key);
    if (!a) continue;
    if (a.got === b.got) {
      if (a.rule !== b.rule) buckets.CHURN.push(`${key}  ${b.rule} -> ${a.rule}  (${a.got}, want ${a.expect})`);
      continue;
    }
    const bucket = a.got === a.expect ? "HELPFUL" : "HARMFUL";
    buckets[bucket].push(`${key}  ${b.got}(${b.rule}) -> ${a.got}(${a.rule})  want ${a.expect}`);
  }

  const added = [...after.keys()].filter((k) => !before.has(k));
  const removed = [...before.keys()].filter((k) => !after.has(k));

  console.log(
    `compared=${[...before.keys()].filter((k) => after.has(k)).length} ` +
      `HARMFUL=${buckets.HARMFUL.length} HELPFUL=${buckets.HELPFUL.length} ` +
      `CHURN=${buckets.CHURN.length} new-cases=${added.length} dropped-cases=${removed.length}`,
  );
  for (const [name, lines] of Object.entries(buckets)) {
    if (lines.length === 0) continue;
    console.log(`\n--- ${name} (${lines.length}) ---`);
    for (const line of lines) console.log(`  ${line}`);
  }
  if (added.length > 0) {
    console.log(`\n--- new cases (${added.length}) ---`);
    for (const key of added) {
      const a = after.get(key)!;
      console.log(`  ${key}  ${a.got}  want ${a.expect}  ${a.rule}`);
    }
  }
  if (buckets.HARMFUL.length > 0) process.exitCode = 1;
}
