/**
 * Candidate bundle detectors, scored before any of them becomes a rule.
 *
 *   npm run --silent diag:bundles
 *
 * A bundle answered a headset query on eXtra, a game bundle answered a console
 * query on eXtra and on Amazon, and a lens kit answered a body-only query on
 * Jarir. The tempting detectors — a conjunction word, two category nouns — also
 * fire on `Racing Wheel and Floor Pedals` and `Console, with Wireless
 * Controller`, which are the products themselves.
 *
 * So the candidates live **here**, not in `src`, until the numbers say one of
 * them is safe. Each is measured against hand-labelled cases in both directions
 * and against every row of every capture. The in-box half is the half that
 * matters: rejecting one of those trades a wrong price for an empty cell.
 *
 * Contacts no store.
 */
import { readFileSync, readdirSync } from "node:fs";

import { PRODUCTS } from "../src/lib/products.ts";
import { STORE_SCRAPE_CONFIG } from "../src/lib/scrape/storeSelectors.ts";
import type { RawCandidate, StoreScrapeConfig } from "../src/lib/scrape/storeSelectors.ts";
import { htmlCandidateRows, scoreMatch, trustsBrandField } from "../src/lib/scrape/priceFetcher.ts";
import { CATEGORY_NOUNS, identityPrefix, tokenizeForMatch, tokenVariants } from "../src/lib/scrape/tokenVariants.ts";
import type { StoreId } from "../src/lib/types.ts";

const STORES: StoreId[] = ["amazon", "jarir", "noon", "extra"];

const CONJUNCTIONS = new Set(["and", "with", "plus", ...tokenVariants("with"), "مع", "و"]);

/** Every token of the query, expanded, so "covered" means the query said it. */
function queryVocabulary(query: string): Set<string> {
  const out = new Set<string>();
  for (const token of tokenizeForMatch(query)) for (const v of tokenVariants(token)) out.add(v);
  return out;
}

/** A: a conjunction, then N+ tokens the query never mentions. */
function candidateA(query: string, title: string, threshold: number): boolean {
  const tokens = tokenizeForMatch(identityPrefix(title));
  const vocab = queryVocabulary(query);
  for (const [index, token] of tokens.entries()) {
    if (!CONJUNCTIONS.has(token)) continue;
    const after = tokens.slice(index + 1).filter((t) => !vocab.has(t));
    if (after.length >= threshold) return true;
  }
  return false;
}

/** B: the identity names a second product class the query never asked for. */
function candidateB(query: string, title: string): boolean {
  const vocab = queryVocabulary(query);
  const nouns = new Set(
    tokenizeForMatch(identityPrefix(title)).filter((t) => CATEGORY_NOUNS.has(t) && !vocab.has(t)),
  );
  return nouns.size >= 1;
}

/** C: an explicit bundle word, both scripts. */
const BUNDLE_WORDS = new Set([
  ...["bundle", "combo", "kit", "pack", "bundled"].flatMap((w) => tokenVariants(w)),
  "حزمه", "طقم", "باقه",
]);
function candidateC(query: string, title: string): boolean {
  const vocab = queryVocabulary(query);
  return tokenizeForMatch(identityPrefix(title)).some((t) => BUNDLE_WORDS.has(t) && !vocab.has(t));
}

/**
 * D: a literal `+` joining the product to N+ tokens the query never named.
 *
 * Narrower than A because `+` is not a word a title uses conversationally —
 * `with` and `and` join a product to its own contents ("Console, with Wireless
 * Controller"), `+` joins two things being sold together. The catalogue itself
 * writes kits that way (`Sony Alpha a7C II + 28-60mm Kit`), which is the case
 * that has to stay covered: for a kit *query* those tokens are all covered.
 *
 * Read from the raw title, because `tokenizeForMatch` drops the `+` entirely
 * and `spellOutPlus` would turn `S25+` into a word.
 */
function candidateD(query: string, title: string, threshold: number): boolean {
  const at = title.indexOf("+");
  // `S25+ 256GB` is a model name, not a joiner — the mark must stand alone.
  if (at <= 0 || /\S/.test(title[at - 1] ?? "") || /\S/.test(title[at + 1] ?? "")) return false;
  const vocab = queryVocabulary(query);
  return tokenizeForMatch(title.slice(at + 1)).filter((t) => !vocab.has(t)).length >= threshold;
}

/**
 * E: a body-only query against a listing that names a lens and never says body.
 *
 * Fires only when the **query** says `body`, which is the whole narrowing: a
 * phone listing is free to advertise a "triple lens camera", and a kit query
 * (`Canon EOS R50 + 18-45mm Kit`) says no body so the rule stays silent for it.
 */
function candidateE(query: string, title: string): boolean {
  if (!queryVocabulary(query).has("body")) return false;
  // The whole title, not the identity prefix: Jarir puts the lens two commas
  // in (`…Mirrorless Camera, 24.2 MP, with 24 - 105 mm Lens`), which is the
  // half of this defect the prefix makes invisible.
  const all = tokenizeForMatch(title);
  // A listing that also calls itself a body is describing one, whatever it
  // says it does not include ("Body Only, No Lens").
  return all.includes("lens") && !all.includes("body");
}

const CANDIDATES: Array<[string, (q: string, t: string) => boolean]> = [
  ["A(>=2 uncovered)", (q, t) => candidateA(q, t, 2)],
  ["A(>=3 uncovered)", (q, t) => candidateA(q, t, 3)],
  ["A(>=4 uncovered)", (q, t) => candidateA(q, t, 4)],
  ["B(second class)", candidateB],
  ["C(bundle word)", candidateC],
  ["B and A>=3", (q, t) => candidateB(q, t) && candidateA(q, t, 3)],
  ["D(+ joiner >=2)", (q, t) => candidateD(q, t, 2)],
  ["E(unasked lens)", candidateE],
  ["D(+ joiner >=3)", (q, t) => candidateD(q, t, 3)],
  ["D(+ joiner >=4)", (q, t) => candidateD(q, t, 4)],
  ["D>=3 or E", (q, t) => candidateD(q, t, 3) || candidateE(q, t)],
];

/** Hand-labelled: the four real defects, plus the Arabic form of the first. */
const BUNDLES: Array<[string, string]> = [
  ["HyperX Cloud III Wireless Headset", "HyperX Cloud III Wired Gaming Headset and Pulsefire Fuse Wireless Gaming Mouse, Black and Red"],
  ["Sony PlayStation 5 Pro 2TB", "PlayStation 5 Pro, Console, with EA FC 26"],
  ["Sony PlayStation VR2", "PlayStation VR2 + Horizon Call of the Mountain"],
  ["Canon EOS R6 Mark II Body", "Canon EOS R6II Mirrorless Camera, 24.2 MP, with 24 - 105 mm Lens, Wi-Fi/Bluetooth, 4K/60fps"],
  ["HyperX Cloud III Wireless Headset", "سماعة هايبر اكس كلاود 3 مع ماوس بالسفاير فيوز لاسلكي"],
];

/** Hand-labelled: real products whose titles look bundled and are not. */
const IN_BOX: Array<[string, string]> = [
  ["Logitech G29 Driving Force Racing Wheel", "Logitech G29 Driving Force Racing Wheel and Floor Pedalsfor PS5, PS4, PC, Mac - Black"],
  ["Logitech G29 Driving Force Racing Wheel", "Logitech G29 Driving Force Racing Wheel & Pedals – Dual-Motor Force Feedback, 900° Rotation"],
  ["Sony PlayStation 5 Pro 2TB", "Sony, PlayStation 5 Pro, Console, with Wireless Controller"],
  ["Sony PlayStation 5 Pro 2TB", "Sony, PlayStation 5 Pro, Console, with Wireless Controller, 2T SSD"],
  ["Apple iPhone 16 128GB", "iPhone 16 128GB Teal 5G With FaceTime - Middle East Version"],
  ["Apple MacBook Air 13\" M4 16GB 256GB", "2025 MacBook Air (13-inch, Apple M4 chip with 10-core CPU and 10-core GPU, 16GB Unified Memory, 256GB) - Silver"],
  ["HyperX Cloud III Wireless Headset", "Cloud III Wireless – Gaming headset for PC, PS5, PS4, up to 120-hour Battery, 2.4GHz Wireless"],
  ["Sony PlayStation VR2", "Sony PlayStation VR2 Virtual Reality Headset, White"],
  ["Canon EOS R6 Mark II Body", "EOS R6 Mark II Mirrorless Camera Body, Black (Upgraded EOS R6 Model)"],
  ["Samsung Galaxy S25 128GB", "Galaxy S25 Cell Phone, 128GB AI Smartphone, Unlocked Android"],
  ["Apple iPhone 16 128GB", "جوال ابل ايفون 16 مع فيس تايم 128 جيجابايت"],
  ["HyperX Cloud III Wireless Headset", "سماعة هايبر اكس كلاود 3 لاسلكية مع ميكروفون قابل للفصل"],
  ["Logitech MX Master 3S Wireless Mouse", "LOGITECH MX Master 3s Wireless Mouse, Graphite"],
  ["Apple AirPods Pro 2 (USB-C)", "Apple AirPods Pro 2 with MagSafe Charging Case (USB-C)"],
  // The kit half of the camera catalogue: a kit query must still reach a kit
  // listing, however the store words the lens.
  ["Canon EOS R50 + 18-45mm Kit", "Canon EOS R50 Mirrorless Camera with RF-S 18-45mm Lens, Black"],
  ["Sony Alpha a7C II + 28-60mm Kit", "Sony Alpha a7C II Camera + 28-60mm Lens"],
  ["Sony ZV-E10 II + 16-50mm Kit", "كاميرا سوني ZV-E10 II مع عدسة 16-50 ملم"],
  // A body listing that spells out what it does not include.
  ["Canon EOS R6 Mark II Body", "Canon EOS R6 Mark II Mirrorless Camera Body Only, No Lens Included"],
  ["Sony Alpha a7 IV Body", "Sony Alpha 7 IV Full-Frame Camera Body (Lens Not Included)"],
];

// ---- population ------------------------------------------------------------
const files = readdirSync("tmp/captures").filter((n) => /\.(html|json)$/.test(n));
const pairs: Array<{ store: StoreId; query: string; title: string; price: number }> = [];
function rowsFrom(file: string, config: StoreScrapeConfig): RawCandidate[] {
  const raw = readFileSync(file, "utf8");
  if (config.jsonSearch) return config.jsonSearch.extract(JSON.parse(raw));
  if (config.extractFromHtml) return config.extractFromHtml(raw);
  return htmlCandidateRows(raw, config, 500);
}
for (const name of files) {
  const storeId = STORES.find((s) => name.startsWith(s));
  if (!storeId) continue;
  for (const row of rowsFrom(`tmp/captures/${name}`, STORE_SCRAPE_CONFIG[storeId])) {
    for (const product of PRODUCTS) {
      // Gated as `explainSelection` gates it — see `trustsBrandField`.
      const stated = trustsBrandField(storeId) ? row.brand : undefined;
      if (scoreMatch(product.name, row.name, { baseModel: product.baseModel, statedBrand: stated }).reject) continue;
      pairs.push({
        store: storeId,
        query: product.name,
        title: row.name.replace(/\s+/g, " "),
        price: typeof row.price === "number" ? row.price : Number(row.price),
      });
    }
  }
}

console.log(`population: ${pairs.length} (product × row) pairs the matcher accepts, ${files.length} captures\n`);
console.log("candidate           bundles(5)   in-box FPs(19)   population flagged");
for (const [name, fn] of CANDIDATES) {
  const caught = BUNDLES.filter(([q, t]) => fn(q, t)).length;
  const fps = IN_BOX.filter(([q, t]) => fn(q, t));
  const flagged = pairs.filter((p) => fn(p.query, p.title));
  console.log(
    `${name.padEnd(20)} ${String(caught).padStart(6)}/5   ${String(fps.length).padStart(12)}   ${String(flagged.length).padStart(17)}`,
  );
}

const detail = process.argv[2];
if (detail) {
  const fn = CANDIDATES.find(([n]) => n === detail)?.[1];
  if (!fn) {
    console.log(`\nno candidate named "${detail}"`);
  } else {
    console.log(`\n--- ${detail}: in-box false positives ---`);
    for (const [q, t] of IN_BOX) if (fn(q, t)) console.log(`  Q: ${q}\n  L: ${t}`);
    console.log(`\n--- ${detail}: missed bundles ---`);
    for (const [q, t] of BUNDLES) if (!fn(q, t)) console.log(`  Q: ${q}\n  L: ${t}`);
    const flagged = pairs.filter((p) => fn(p.query, p.title));
    console.log(`\n--- ${detail}: population, showing ${flagged.length} of ${flagged.length} ---`);
    for (const p of flagged) console.log(`  ${p.store.padEnd(7)} ${String(p.price).padStart(8)}  Q: ${p.query.slice(0, 38).padEnd(38)} L: ${p.title.slice(0, 88)}`);
  }
}
