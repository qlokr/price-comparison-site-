/**
 * What the AI path actually shows, row by row.
 *
 *   npm run diag:aisearch                 # the five built-in shopper queries
 *   npm run diag:aisearch -- "وصف حر"     # one query of your own
 *
 * The AI path is the ordinary price pipeline given a name that has no catalogue
 * entry behind it. `base-model` is now fed a token derived from the generated
 * name (`modelToken`), so the one guard still structurally starved is
 * `price-sanity`, which needs a `basePrice` no ephemeral product has. This
 * prints, for every (generated name × store), **every** row the store returned
 * with the score and the named rule that decided it — the same
 * `explainSelection` the route runs, given exactly what the route gives it.
 *
 * `npm run diag:guards` is the companion and the larger instrument: it measures
 * what the two fields are worth across 733 products × 62 captures rather than
 * across a handful of generated names.
 *
 *   --replay   the previous run's 15 names, so a fix is measured like for like
 *   --all      the same names with the generation gates off — the before column
 *
 * Pages are cached under `tmp/ai-probes/` and never fetched twice, so a re-run
 * costs nothing. Pacing goes through `schedule()`, the app's own per-store
 * limiter, because a 60-page plan run as 60 one-shot processes paces at zero.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { loadEnvLocal } from "./env-local.ts";

loadEnvLocal();

const { parseNaturalQuery } = await import("../src/lib/ai/nlSearch.ts");
type EphemeralProduct = { name: string; category?: import("../src/lib/types.ts").Category };
const { namesModel, specConflict, modelToken } = await import("../src/lib/ai/validate.ts");
const { explainSelection, htmlCandidateRows, trustsBrandField, scoreMatch } = await import(
  "../src/lib/scrape/priceFetcher.ts"
);
const { browserHeaders, canFetch } = await import("../src/lib/scrape/robots.ts");
const { schedule } = await import("../src/lib/scrape/rateLimiter.ts");
const { STORE_SCRAPE_CONFIG, enabledScrapeStores } = await import(
  "../src/lib/scrape/storeSelectors.ts"
);
const { toLatinQuery, tokenizeForMatch, CATEGORY_NOUNS, BRAND_TOKENS, NOISE_TOKENS } = await import(
  "../src/lib/scrape/tokenVariants.ts"
);
type StoreId = ReturnType<typeof enabledScrapeStores>[number];

/**
 * Five descriptions, not five product names — the feature's whole premise is
 * that the shopper does not know the model. Chosen to span the categories
 * CLAUDE.md names as the riskiest (TVs worst, wearables second) as well as two
 * it calls clean.
 */
const DEFAULT_QUERIES = [
  "لابتوب العاب بكرت شاشة RTX 4060 ورام 16 جيجا",
  "سماعة بلوتوث لاسلكية عازلة للضوضاء للسفر",
  "شاشة العاب 27 بوصة 144 هرتز",
  "تلفزيون 55 بوصة 4K ذكي",
  "ساعة ذكية للرياضة مقاومة للماء",
];

/**
 * The 15 names the previous run generated, grouped under the query that
 * produced each three. Recorded so the fix can be measured **like for like**:
 * re-calling Gemini returns different names and different names need different
 * probes, which is a store spend and not a comparison.
 *
 *   npm run diag:aisearch -- --replay
 *
 * Contacts nothing — every page is already under `tmp/ai-probes/`.
 */
const REPLAY: Array<[string, string[]]> = [
  [
    DEFAULT_QUERIES[0],
    [
      "MSI Katana 15 Gaming Laptop RTX 4060 16GB RAM",
      "Lenovo LOQ Gaming Laptop RTX 4060 16GB RAM",
      "ASUS TUF Gaming A15 Laptop RTX 4060 16GB RAM",
    ],
  ],
  [
    DEFAULT_QUERIES[1],
    [
      "Sony WH-1000XM5 Wireless Noise Cancelling Headphones",
      "Sony WH-1000XM4 Wireless Noise Cancelling Headphones",
      "Bose QuietComfort Ultra Wireless Noise Cancelling Headphones",
    ],
  ],
  [
    DEFAULT_QUERIES[2],
    [
      'AOC 27" IPS QHD 165Hz 1ms Gaming Monitor',
      'MSI 27" Rapid IPS QHD 180Hz 1ms Gaming Monitor',
      'Gigabyte 27" IPS QHD 170Hz 1ms Gaming Monitor',
    ],
  ],
  [
    DEFAULT_QUERIES[3],
    [
      'Samsung 55" QLED 4K 60Hz Smart TV',
      'Hisense 55" LED 4K 60Hz Smart TV',
      'LG 55" OLED evo 4K 144Hz Smart TV',
    ],
  ],
  [
    DEFAULT_QUERIES[4],
    [
      "Garmin Fenix 7 Solar Multisport GPS Watch",
      "Amazfit T-Rex 2 Rugged Outdoor Smartwatch",
      "Fitbit Charge 6 Fitness Tracker",
    ],
  ],
];

const REPLAYING = process.argv.includes("--replay");
const argQueries = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const QUERIES = argQueries.length > 0 ? argQueries : DEFAULT_QUERIES;

const stores = enabledScrapeStores().filter((s) => s !== "aliexpress");
console.log(`# stores: ${stores.join(", ")}`);
console.log(`# queries: ${QUERIES.length}\n`);

/** Cached page fetch — same request the app makes, never spent twice. */
async function probe(store: StoreId, query: string): Promise<string | null> {
  const config = STORE_SCRAPE_CONFIG[store];
  const ext = config.jsonSearch ? "json" : "html";
  const slug = query.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 80);
  const out = resolve("tmp", "ai-probes", `${store}-${slug}.${ext}`);
  if (existsSync(out)) return readFileSync(out, "utf8");

  const outbound = toLatinQuery(query);
  const url = config.jsonSearch
    ? config.jsonSearch.url.replaceAll("{query}", encodeURIComponent(outbound))
    : config.searchUrl
        .replaceAll("{query}", encodeURIComponent(outbound))
        .replaceAll(
          "{querySlug}",
          outbound.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, ""),
        );

  const decision = await canFetch(store, url);
  if (!decision.allowed) {
    console.log(`  ! ${store}: robots ${decision.reason}`);
    return null;
  }

  try {
    const text = await schedule(
      store,
      async () => {
        const response = await fetch(url, {
          headers: {
            ...browserHeaders(config.origin),
            accept: config.jsonSearch ? "application/json" : "text/html,application/xhtml+xml",
          },
          signal: AbortSignal.timeout(20_000),
        });
        return response.text();
      },
      decision.crawlDelaySeconds ? decision.crawlDelaySeconds * 1000 : 0,
    );
    mkdirSync(resolve("tmp", "ai-probes"), { recursive: true });
    writeFileSync(out, text);
    return text;
  } catch (error) {
    console.log(`  ! ${store}: ${error instanceof Error ? error.message : error}`);
    return null;
  }
}

/** Rows exactly as the fetcher would collect them: JSON, then embedded, then markup. */
function rowsFor(store: StoreId, body: string) {
  const config = STORE_SCRAPE_CONFIG[store];
  if (config.jsonSearch) {
    try {
      return config.jsonSearch.extract(JSON.parse(body));
    } catch {
      return [];
    }
  }
  const embedded = config.extractFromHtml?.(body) ?? [];
  if (embedded.length > 0) return embedded;
  return htmlCandidateRows(body, config);
}

/**
 * The token `check:product` would accept as this name's required one.
 *
 * Same disqualifiers the catalogue check applies — a brand, a category noun, a
 * colour or class word, a bare number — and the first survivor wins. This is a
 * *measurement* of what a derived requirement would do, not a proposal that
 * derivation is safe: CLAUDE.md records that deriving it "gets it wrong in ways
 * only a human notices", and 46 of 657 catalogue products correctly carry none.
 */
const NON_IDENTITY = new Set([
  "black", "white", "blue", "red", "green", "silver", "gold", "grey", "gray", "pink",
  "purple", "yellow", "orange", "graphite", "titanium", "midnight",
  "nvme", "ssd", "hdd", "compact", "portable", "wireless", "wired", "mini", "slim",
  "pro", "plus", "max", "ultra", "lite", "gaming", "smart", "internal", "external",
  "mechanical", "bluetooth", "usb", "inch", "hz", "gb", "tb",
]);

function deriveBaseModel(name: string): string | undefined {
  for (const token of tokenizeForMatch(name)) {
    if (token.length < 2) continue;
    if (/^\d+$/.test(token)) continue;
    if (BRAND_TOKENS.has(token)) continue;
    if (CATEGORY_NOUNS.has(token)) continue;
    if (NOISE_TOKENS.has(token)) continue;
    if (NON_IDENTITY.has(token)) continue;
    return token;
  }
  return undefined;
}

interface Cell {
  query: string;
  name: string;
  category?: string;
  store: StoreId;
  rows: number;
  chosen: string | null;
  price: number | null;
  score: number;
  /** Cheapest *accepted* row on that page, whether or not it won. */
  cheapestAccepted: number | null;
  withBaseModel: string | null;
  derived?: string;
}

const cells: Cell[] = [];
let generated = 0;

/** Every (query, generated name) pair to score, from Gemini or from the replay. */
const plan: Array<{ query: string; products: EphemeralProduct[]; dropped: string[] }> = [];

if (REPLAYING) {
  console.log("# --replay: the previous run's 15 names, no Gemini call, no store request\n");
  for (const [query, names] of REPLAY) {
    const kept: EphemeralProduct[] = [];
    const dropped: string[] = [];
    for (const name of names) {
      const why = !namesModel(name, undefined)
        ? "no-model"
        : specConflict(query, name)
          ? `spec-conflict (${specConflict(query, name)})`
          : null;
      // `--all` scores every name regardless, which is the *before* column:
      // one code path, one set of probes, so the two runs differ only in the
      // gates. Re-deriving the old numbers any other way is not like-for-like.
      if (why && !process.argv.includes("--all")) dropped.push(`${name}  ← ${why}`);
      else kept.push({ name });
    }
    plan.push({ query, products: kept, dropped });
  }
} else {
  for (const query of QUERIES) {
    const outcome = await parseNaturalQuery(query);
    if (!outcome.ok) {
      console.log("=".repeat(100));
      console.log(`QUERY  ${query}\n  parse failed: ${outcome.reason}\n`);
      continue;
    }
    plan.push({ query, products: outcome.products, dropped: [] });
  }
}

let droppedTotal = 0;
let offeredTotal = 0;

for (const { query, products: kept, dropped } of plan) {
  console.log("=".repeat(100));
  console.log(`QUERY  ${query}`);
  offeredTotal += kept.length + dropped.length;
  droppedTotal += dropped.length;
  for (const line of dropped) console.log(`  DROPPED  ${line}`);
  console.log(
    `  → ${kept.length} kept: ${kept.map((p) => `"${p.name}" [${p.category ?? "no category"}]`).join(" · ") || "(none — too generic)"}\n`,
  );

  for (const product of kept) {
    generated += 1;
    const derived = deriveBaseModel(product.name);
    console.log("-".repeat(100));
    console.log(`PRODUCT  ${product.name}`);
    console.log(
      `         category=${product.category ?? "(none)"}  ·  derived baseModel=${derived ?? "(none)"}  ·  reference price=(none — this is the gap)`,
    );

    for (const store of stores) {
      const body = await probe(store, product.name);
      if (body === null) continue;
      const config = STORE_SCRAPE_CONFIG[store];
      const rows = rowsFor(store, body);

      // Exactly what /api/ai-prices passes: category only.
      // Exactly what /api/ai-prices passes: the derived required token and the category.
      const live = explainSelection(rows, config, product.name, undefined, modelToken(product.name), product.category);
      // Counterfactual: the same selection with the derived required token.
      const withBase = explainSelection(rows, config, product.name, undefined, derived, product.category);

      console.log(`\n  ${store}: ${rows.length} rows, showing all ${rows.length} (pass=${live.pass})`);
      const accepted: number[] = [];
      for (const [i, v] of live.verdicts.entries()) {
        const chosen = live.chosen && v.name === live.chosen.name && v.price === live.chosen.price;
        if (!v.reject && v.price !== null) accepted.push(v.price);
        const brand = rows[i]?.brand;
        console.log(
          `   ${chosen ? "»" : " "}${String(i + 1).padStart(3)}. ${v.name}`,
        );
        console.log(
          `        price=${v.price ?? "—"}${brand ? ` brand="${brand}"` : ""} score=${v.score.toFixed(2)} ${
            v.reject ? `REJECT ${v.reject}` : `ACCEPT${chosen ? " ← chosen" : ""}`
          }`,
        );
      }
      if (live.verdicts.length === 0) console.log("        (no rows)");

      const cheapestAccepted = accepted.length > 0 ? Math.min(...accepted) : null;
      console.log(
        `    chosen: ${live.chosen ? `${live.chosen.price} SAR — ${live.chosen.name}` : "(none)"}` +
          `  ·  cheapest accepted on page: ${cheapestAccepted ?? "—"}` +
          `  ·  tierFloor=${live.tierFloor ?? "—"}`,
      );
      if (derived && (withBase.chosen?.name ?? null) !== (live.chosen?.name ?? null)) {
        console.log(
          `    +baseModel("${derived}") would choose: ${withBase.chosen ? `${withBase.chosen.price} — ${withBase.chosen.name}` : "(nothing)"}`,
        );
      }
      if (live.chosen && derived) {
        const r = scoreMatch(product.name, live.chosen.name, {
          baseModel: derived,
          statedBrand: trustsBrandField(store) ? live.chosen.brand : undefined,
        });
        if (r.reject) console.log(`    +baseModel would REJECT the chosen row: ${r.reject}`);
      }

      cells.push({
        query,
        name: product.name,
        category: product.category,
        store,
        rows: rows.length,
        chosen: live.chosen?.name ?? null,
        price: live.chosen?.price ?? null,
        score: live.chosen ? live.verdicts.find((v) => !v.reject)?.score ?? 0 : 0,
        cheapestAccepted,
        withBaseModel: withBase.chosen?.name ?? null,
        derived,
      });
    }
    console.log();
  }
}

console.log("=".repeat(100));
console.log(
  `SUMMARY  ${offeredTotal} names offered · ${droppedTotal} dropped by the generation gates · ` +
    `${generated} priced · ${cells.length} (product × store) cells\n`,
);
console.log(
  ["query", "generated name", "cat", "store", "rows", "price", "chosen title", "cheapest accepted", "derived baseModel", "+baseModel picks"].join(
    "\t",
  ),
);
for (const c of cells) {
  console.log(
    [
      c.query,
      c.name,
      c.category ?? "",
      c.store,
      c.rows,
      c.price ?? "",
      c.chosen ?? "(none)",
      c.cheapestAccepted ?? "",
      c.derived ?? "",
      c.withBaseModel ?? "(none)",
    ].join("\t"),
  );
}

const priced = cells.filter((c) => c.price !== null);
console.log(
  `\ncells with a price: ${priced.length} of ${cells.length}` +
    `  ·  names with no price anywhere: ${
      new Set(cells.filter((c) => c.price === null).map((c) => c.name)).size -
      new Set(priced.map((c) => c.name)).size >
      0
        ? [...new Set(cells.map((c) => c.name))].filter(
            (n) => !priced.some((c) => c.name === n),
          ).length
        : 0
    } of ${new Set(cells.map((c) => c.name)).size}`,
);
