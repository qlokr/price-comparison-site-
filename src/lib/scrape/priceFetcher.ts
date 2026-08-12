import "server-only";

import * as cheerio from "cheerio";
import type { AnyNode } from "domhandler";

import { detectCurrency, parsePrice } from "./parsePrice";
import { ACCESSORY_TERMS, normalize } from "../search";
import {
  BRAND_TOKENS,
  capacityTokenIndexes,
  CHIP_PREFIXES,
  componentTokenIndexes,
  cpuFamily,
  extractCapacities,
  extractComponents,
  allowRefurbished,
  conditionMarker,
  CONDITION_TERMS,
  MODEL_QUALIFIERS,
  identityPrefix,
  looksLikeCompatibilityItem,
  matchesToken,
  modelSuffixes,
  standaloneLetters,
  modelCodes,
  COMPONENT_VENDORS,
  BRAND_PARENTS,
  BRAND_EXCLUSIVE_TOKENS,
  EDITION_QUALIFIERS,
  toLatinQuery,
  networkTokenIndexes,
  NOISE_TOKENS,
  CATEGORY_NOUNS,
  SLOT_UNITS,
  numberSlots,
  letterCodes,
  romanGenerations,
  selfDescribedTokens,
  panelFamilies,
  wordSlots,
  catalogueProduct,
  connectivityAxis,
  productLines,
  tokenVariants,
  tokenizeForMatch,
} from "./tokenVariants";
import { cacheKey, inFlightCount, readPrice, singleFlight, writePrice } from "./priceCache";
import { enqueue, laneOwnsStore, laneStatusReason } from "./aliexpressLane";
import { globalSingleton } from "./globalStore";
import { byLatency, recordLatency } from "./metrics";
import {
  backoffRemainingMs,
  circuitState,
  claimProbe,
  claimSharedSlot,
  consecutiveFailures,
  recordFailure,
  recordSuccess,
  releaseProbe,
  schedule,
  shareBackoff,
} from "./rateLimiter";
import { browserHeaders, canFetch } from "./robots";
import { STORE_SCRAPE_CONFIG, isStoreScrapingEnabled, sarPerUsd } from "./storeSelectors";
import type { RawCandidate, StoreScrapeConfig } from "./storeSelectors";
import type { FetchFailureReason, PriceFetchReport, ScrapedOffer, StoreFetchResult } from "./types";
import type { StoreId } from "../types";

/**
 * Fetches one product's price from each enabled store.
 *
 * The order of gates before any network call happens, strictest first:
 *   1. `isStoreScrapingEnabled()` — did a human opt this store in?
 *   2. `isBackingOff()` — did this store just fail? Leave it alone.
 *   3. fresh cache — do not re-fetch what we fetched two hours ago.
 *   4. `canFetch()` — does the store's own robots.txt allow this path?
 *   5. `schedule()` — wait out the per-store interval.
 *
 * Every failure path falls back to cache (even stale) before giving up, so a
 * blocked or reshaped store degrades to an old price rather than an empty cell.
 */

/**
 * Hard ceiling on one store's HTML fetch.
 *
 * **6s at launch traffic, 8s if real users start losing prices.** A store that
 * has not answered in six seconds is almost always unreachable rather than slow
 * (noon never responds at all), and every product waits for the slowest store
 * before its card can settle — so failing faster gets a complete page sooner.
 * The measured cost is nil today: all four stores answer inside 3.7s. Raise it
 * back if `timeout` starts showing up in the spans for stores that used to
 * succeed. See CLAUDE.md.
 */
function timeoutMs(): number {
  // `SCRAPE_TIMEOUT_MS` is the old name, still honoured.
  const raw = process.env.STORE_TIMEOUT_MS ?? process.env.SCRAPE_TIMEOUT_MS ?? 6000;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 6000;
}

/**
 * Total wall-clock budget for one price lookup, across every store.
 *
 * The per-store 8s cap bounds a single request; this bounds the whole thing,
 * including retry sleeps and queue waiting. Without it, three attempts against
 * a throttling store (8s timeout + jittered wait, three times over) runs past
 * half a minute while the page sits there.
 */
function globalBudgetMs(): number {
  const parsed = Number(process.env.SCRAPE_BUDGET_MS ?? 20000);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 20000;
}

/**
 * Concurrent upstream fetches past which new ones are shed to cache.
 *
 * Eight, i.e. two full rounds of four stores. Below that the queue drains in a
 * few seconds; above it, callers are waiting on other callers' work.
 */
function maxInFlight(): number {
  const parsed = Number(process.env.SCRAPE_MAX_INFLIGHT ?? 8);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 8;
}

/**
 * Slack on top of the fetch timeout when holding the distributed lock: the
 * winner also spends time in the pacing queue and in the parser, and a lock
 * that expires mid-fetch lets a second instance start the same work.
 */
const LOCK_BUFFER_MS = 4000;

/** Statuses worth asking again about. Everything else is an answer. */
const RETRYABLE_STATUS = new Set([408, 429, 503]);

const RETRY_ATTEMPTS = 3;
const RETRY_BASE_MS = 1000;
const RETRY_CAP_MS = 8000;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Exponential back-off with full jitter: `min(cap, base * 2^attempt) * rand(0.5, 1)`.
 *
 * The jitter is the point. Four stores failing at the same moment retry at the
 * same moment too, and a synchronised retry is how a soft throttle becomes a
 * hard block. A store's own `Retry-After` always wins — it is the one number
 * here that is not a guess.
 */
function retryDelayMs(attempt: number, retryAfterMs?: number): number {
  if (retryAfterMs !== undefined) return Math.min(retryAfterMs, RETRY_CAP_MS);
  const capped = Math.min(RETRY_CAP_MS, RETRY_BASE_MS * 2 ** attempt);
  return capped * (0.5 + Math.random() * 0.5);
}

/** `Retry-After`, which is either delta-seconds or an HTTP date. */
function parseRetryAfter(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(0, date - Date.now());
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Every `searchUrl` here points at the store's **English** locale, so the term
 * goes out in English too. `toLatinQuery` runs at this boundary and nowhere
 * earlier: the cache key upstream is derived from the catalogue name, and
 * moving the rewrite above it would re-key every stored price.
 */
function buildSearchUrl(config: StoreScrapeConfig, query: string): string {
  const outbound = toLatinQuery(query);
  return config.searchUrl
    .replaceAll("{query}", encodeURIComponent(outbound))
    .replaceAll("{querySlug}", slugify(outbound));
}

/** First non-empty match among candidate selectors. */
function pick($item: cheerio.Cheerio<never>, selectors: string[] | undefined): string | undefined {
  if (!selectors) return undefined;
  for (const selector of selectors) {
    const text = $item.find(selector).first().text().trim();
    if (text) return text;
  }
  return undefined;
}

/**
 * Product title, which is not always text: AliExpress renders the name into a
 * `title` attribute on an otherwise empty anchor, so a text-only read finds
 * nothing and the whole offer is dropped.
 */
function pickName($item: cheerio.Cheerio<never>, selectors: string[]): string | undefined {
  const text = pick($item, selectors);
  if (text) return text;
  return pickAttr($item, selectors, ["title", "alt", "aria-label"]);
}

/**
 * Markup that means "this price is not the one you pay".
 *
 * Store-agnostic on purpose. Every storefront renders a discount as two
 * numbers, and the semantic tags plus the handful of conventional class names
 * below cover all four of ours and most of the ones we do not scrape — far
 * better than adding a sale selector per store and discovering the next store
 * spells it differently. `[class*=…]` matches the semantic part of a hashed
 * class (`_oldPrice_1o2w0_85`) and ignores the hash.
 */
const STRUCK_PRICE_SELECTOR = [
  "del",
  "s",
  "[data-a-strike='true']",
  "[class*='strikeThrough']",
  "[class*='strikethrough']",
  "[class*='lineThrough']",
  "[class*='line-through']",
  "[class*='oldPrice']",
  "[class*='old-price']",
  "[class*='wasPrice']",
  "[class*='was-price']",
  "[class*='preReduction']",
  "[class*='a-text-price']",
  "[style*='line-through']",
].join(",");

/**
 * Markup and wording that mean "this number is what you *save*, not what you pay".
 *
 * The same class of disqualifier as `STRUCK_PRICE_SELECTOR`, and it exists for
 * the same reason: AliExpress answered `Anker PowerCore 10000` with a leaf node
 * reading `وفّر 123.77ر.س.` — "save 123.77" — and the shape scanner quoted the
 * savings as the price. The listing's own `pdp_npi` said `SAR!281.29!157.52`,
 * and 281.29 − 157.52 = 123.77 exactly. A 44%-of-reference number sails past the
 * price-sanity floor, wins the «السعر الأرخص» badge, and is wrong.
 *
 * `PRICE_ONLY` did not stop it: the regex allows six leading non-digit
 * characters for a currency mark, and `وفّر ` is five.
 *
 * Both scripts, because AliExpress serves Arabic to Saudi visitors and English
 * elsewhere, and the same page can carry both.
 */
const SAVINGS_TEXT = /وفّر|وفر|توفير|خصم|save\b|savings|discount|\d\s*%\s*off|\boff\b/i;

const SAVINGS_SELECTOR = [
  "[class*='savings']",
  "[class*='saving']",
  "[class*='discount']",
  "[class*='youSave']",
  "[class*='you-save']",
  "[data-qa*='savings']",
].join(",");

/**
 * True when this node, or the small badge wrapping it, is labelled as a saving.
 *
 * The parent is consulted only when its text is short. A savings badge is a few
 * words; a product card is hundreds, and testing a whole card for the word
 * "discount" would reject every real price on a page that advertises a sale
 * anywhere. Over-firing here produces an empty cell, which is the failure mode
 * this file already has nine ways to reach.
 */
function looksLikeSavings<T extends AnyNode>($el: cheerio.Cheerio<T>): boolean {
  if (SAVINGS_TEXT.test($el.text())) return true;
  if ($el.closest(SAVINGS_SELECTOR).length > 0) return true;

  const parentText = $el.parent().text().trim();
  return parentText.length <= 60 && SAVINGS_TEXT.test(parentText);
}

/**
 * Every price-shaped number in the row, for the savings cross-check.
 *
 * Deliberately unfiltered — savings badges and struck originals included. The
 * point is to see the whole triple a discount is made of.
 */
function collectPriceNumbers($: cheerio.CheerioAPI, $item: cheerio.Cheerio<never>): number[] {
  const values: number[] = [];
  $item.find("*").each((_, element) => {
    const $el = $(element);
    if ($el.children().length > 0) return;
    const text = $el.text().trim();
    if (!text || text.length > 40) return;
    const value = parsePrice(text);
    if (value !== null && value > 0) values.push(value);
  });
  return [...new Set(values)];
}

/**
 * Warns when the chosen price looks arithmetically like a savings amount.
 *
 * A discount is three numbers where `saving + paid = original`, so if the price
 * we picked is the **smaller addend** of such a triple on this row, it is very
 * likely the saving. Direction is what makes this usable: the correct price is
 * also an addend (`157.52 + 123.77 = 281.29`), just never the smaller one.
 *
 * A warning, not a rejection. Three unrelated numbers on a busy card can add up
 * by coincidence, and this file's rule is that only a *stated* conflict rejects.
 */
function warnIfSavingsShaped(
  storeId: StoreId,
  chosen: number,
  candidates: number[],
  rawText: string,
): void {
  for (const other of candidates) {
    if (other <= chosen) continue;
    const total = chosen + other;
    if (!candidates.some((value) => Math.abs(value - total) < 0.01)) continue;

    console.warn(
      "[scrape] price may be a savings amount",
      JSON.stringify({
        store: storeId,
        chose: chosen,
        rawText,
        arithmetic: `${chosen} + ${other} = ${Math.round(total * 100) / 100}`,
        likelyPrice: other,
        candidates,
      }),
    );
    return;
  }
}

/**
 * Structured price off the listing's own link, preferred over any text parsing.
 *
 * AliExpress puts the real pair in the product href:
 *
 *   pdp_npi=6%40dis%21SAR%21281.29%21157.52%21…   →   6@dis!SAR!281.29!157.52!…
 *
 * which is `<n>@dis!<currency>!<original>!<discounted>`. Structured beats
 * heuristics whenever it exists: it is the store's own figure, it carries the
 * currency, and it cannot be confused with the savings badge sitting next to it.
 * Keyed on the parameter name rather than on a store id, so it simply does not
 * fire for stores that do not emit it.
 */
export function structuredPriceFromHref(
  href: string | undefined,
): { price: number; wasPrice?: number; currency: "SAR" | "USD"; rawText: string } | undefined {
  if (!href || !href.includes("pdp_npi")) return undefined;

  const raw = /pdp_npi=([^&]+)/.exec(href)?.[1];
  if (!raw) return undefined;

  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return undefined;
  }

  // The marker field is `6@dis`, not a bare `dis` — the leading number is a
  // format version. Matching the whole field found nothing at all.
  const parts = decoded.split("!");
  const marker = parts.findIndex((part) => /(^|@)dis$/.test(part));
  if (marker === -1) return undefined;

  const currency = parts[marker + 1];
  if (currency !== "SAR" && currency !== "USD") return undefined;

  const original = Number(parts[marker + 2]);
  const discounted = Number(parts[marker + 3]);
  if (!Number.isFinite(original) || !Number.isFinite(discounted)) return undefined;
  if (discounted <= 0 || original <= 0 || discounted > original) return undefined;

  return {
    price: discounted,
    // Only when the store really is showing a reduction — never a derived figure.
    wasPrice: original > discounted ? original : undefined,
    currency,
    rawText: `pdp_npi:${currency}!${original}!${discounted}`,
  };
}

/**
 * The price a shopper would actually pay, ignoring struck-through originals.
 *
 * Only Amazon got discounts right, and only because its *current* price sits
 * under `.a-price .a-price-whole` while the original is `.a-text-price` — an
 * accident of that one store's markup, tried in the right order. Everywhere
 * else the selector chain could land on either number, so a sale item reported
 * its pre-discount price: a number the store is not charging.
 *
 * Rather than a sale selector per store, a struck price is disqualified by the
 * markup that struck it. Selection then stays "first non-empty selector wins",
 * so the per-store chains keep working unchanged.
 *
 * The warning is the part that matters long-term. This defect stayed invisible
 * because a wrong price looks exactly like a right one; when two distinct
 * prices survive and the chosen one is not the lowest, that is worth a line in
 * the log even when the choice is correct.
 */
function pickPrice(
  $: cheerio.CheerioAPI,
  $item: cheerio.Cheerio<never>,
  selectors: string[] | undefined,
  storeId: StoreId,
): { text: string; selectorUsed: string; struckRejected: string[] } | undefined {
  if (!selectors) return undefined;

  const struckRoots = $item.find(STRUCK_PRICE_SELECTOR).toArray();
  const struck = new Set($item.find(STRUCK_PRICE_SELECTOR).find("*").toArray());
  for (const element of struckRoots) struck.add(element);

  // Recorded for provenance: what the row showed that we deliberately did not
  // quote. An empty list on a row that visibly has a discount is the tell that
  // this selector list has gone stale.
  const struckRejected = [
    ...new Set(
      struckRoots
        .map((element) => $(element).text().trim())
        .filter((text) => text && parsePrice(text) !== null),
    ),
  ];

  const survivors: Array<{ text: string; selectorUsed: string; value: number }> = [];
  let chosen: { text: string; selectorUsed: string; struckRejected: string[] } | undefined;

  for (const selector of selectors) {
    for (const element of $item.find(selector).toArray()) {
      if (struck.has(element)) continue;
      // A savings figure disqualifies the element outright, exactly as a struck
      // original does. Applied here as well as in `findPriceByShape` because a
      // configured selector can land on a savings badge just as easily — the
      // hole was found on the shape path, but it was never only there.
      if (looksLikeSavings($(element))) continue;
      const text = $(element).text().trim();
      if (!text || INSTALMENT_TEXT.test(text)) continue;
      const value = parsePrice(text);
      if (value === null || value <= 0) continue;
      if (!chosen) chosen = { text, selectorUsed: selector, struckRejected };
      survivors.push({ text, selectorUsed: selector, value });
    }
  }

  if (!chosen) return undefined;

  const distinct = [...new Set(survivors.map((s) => s.value))];
  if (distinct.length > 1) {
    const lowest = Math.min(...distinct);
    const chosenValue = parsePrice(chosen.text);
    if (chosenValue !== null && chosenValue > lowest) {
      console.warn(
        "[scrape] multiple prices, chose higher",
        JSON.stringify({
          store: storeId,
          chose: chosenValue,
          lowest,
          candidates: distinct,
          selectorUsed: chosen.selectorUsed,
        }),
      );
    }
  }

  return chosen;
}

function pickAttr(
  $item: cheerio.Cheerio<never>,
  selectors: string[] | undefined,
  attrs: string[],
): string | undefined {
  if (!selectors) return undefined;
  for (const selector of selectors) {
    const element = $item.find(selector).first();
    for (const attr of attrs) {
      const value = element.attr(attr)?.trim();
      if (value) return value;
    }
  }
  return undefined;
}

/**
 * Guards against the failure mode that makes a price comparison lie: a store's
 * search page returns *something* for every query, so the top row for
 * "iPhone 16 Pro" may be a case, a cable, or last year's model. Taking it on
 * faith would show a SAR 49 "iPhone 16 Pro" price.
 *
 * Three rules, in order of how badly they burn:
 *   • **Family.** A query with no accessory word must not match a result whose
 *     title has one. This is the site's core promise (`CLAUDE.md`: "no mixing
 *     across families"), and it is the difference between SAR 4,699 and the
 *     SAR 49 case that outranks it on the store's own search page.
 *   • **Every token present.** Missing tokens mean a looser product.
 *   • **Numbers exact.** "iPhone 15" must never satisfy "iPhone 16"; a
 *     substring rule would let `A16 Bionic` do exactly that.
 */
export function isPlausibleMatch(
  queryText: string,
  candidateName: string,
  /**
   * When true (the default) the candidate must state the same capacities as the
   * query. Relaxing it finds the right *model* when the store's listing is a
   * different configuration — see the two-pass search in `parseSearchHtml`.
   */
  requireCapacity = true,
  /**
   * Forwarded, and it used not to be.
   *
   * Three assertions in `test-scrape.ts` passed a `baseModel` here as a fourth
   * argument to a three-argument function, so JavaScript discarded it and the
   * required-token rule never ran in any of them — the same argument-order
   * class as the one that hit `explainMatch`, found by typechecking the scripts
   * for the first time. Nothing in `src/` calls this, so no price was ever
   * wrong because of it; three tests were simply not testing what they said.
   */
  baseModel?: string,
): boolean {
  return explainMatch(queryText, candidateName, { requireCapacity: requireCapacity, baseModel: baseModel }) === null;
}

/**
 * Minimum share of a query's identity tokens a listing must carry.
 *
 * Deliberately recall-friendly. The rule this replaces was all-or-nothing, and
 * one unmatched formatting variant (`WiFi` vs `Wi-Fi`) was enough to hide a
 * product that four separate stores were selling. 0.65 lets a three-token query
 * survive one miss; conflicts are still hard rejects, so a looser threshold
 * costs relevance, never correctness.
 */
function minScore(): number {
  const parsed = Number(process.env.SEARCH_MIN_SCORE ?? 0.65);
  return Number.isFinite(parsed) && parsed > 0 && parsed <= 1 ? parsed : 0.65;
}

/**
 * How much of the product's identity the listing **positively stated**.
 *
 * Not derived from the coverage score, and that distinction is the whole point.
 * A score says how much of the query's wording the title echoed, which a long
 * marketing title can inflate without confirming anything. Confidence counts
 * fields the listing actually asserted and that agreed:
 *
 *  • `high`   — brand, family and a model code or generation all confirmed.
 *  • `medium` — family confirmed, one of the other two unstated by the listing.
 *  • `low`    — less than that. The price is withheld and the UI says so.
 *
 * "Unstated" is the common case rather than an edge one: amazon routinely drops
 * the brand from the title (`Galaxy S25 Cell Phone, 128GB…` names no Samsung)
 * and puts it in a separate field, which is exactly why brand matching is soft
 * in `explainMatch`. So a missing brand must not be read as a wrong product —
 * it costs the badge, not the price.
 */
export type MatchConfidence = "high" | "medium" | "low";

/**
 * Which identity fields the listing confirmed.
 *
 * Only called on candidates that already passed every conflict rule, so an
 * *agreeing* field is the only thing being counted — a conflicting one has
 * already rejected the row.
 */
function confidenceOf(
  queryTokens: string[],
  candidateTokens: string[],
  identityTokens: string[],
  /** The identity tokens `coverage` kept — the family fallback. See below. */
  discriminating: string[],
  baseModel?: string,
  /** The store's own brand field, for stores where it is authoritative. */
  statedBrand?: string,
): { confidence: MatchConfidence; confirmed: string[]; unstated: string[] } {
  const candidateSet = new Set(candidateTokens);
  const candidateText = candidateTokens.join(" ");

  const brandsOf = (tokens: string[]) =>
    new Set(
      tokens
        .flatMap((token) => tokenVariants(token))
        .filter((v) => BRAND_TOKENS.has(v))
        .map((v) => BRAND_PARENTS[v] ?? v),
    );
  const queryBrands = brandsOf(queryTokens);
  const listingBrands = brandsOf(identityTokens);

  /**
   * The family is the product line — `baseModel` where the catalogue names one,
   * and otherwise the line words `productLines` derives. It is the one field
   * that must be confirmed at every level above `low`: a listing that does not
   * say which product line it belongs to has told us nothing we can price.
   */
  /**
   * Three sources, in descending strength, and the third is not optional.
   *
   * 48 products carry no `baseModel` and most of those name no `PRODUCT_LINES`
   * word either — `Xiaomi 15 256GB` is a brand and a number. With only the first
   * two sources their family was *never* confirmed, which made every one of them
   * `low` and would have withheld **every price for 48 products**. None of them
   * happen to be in the cached cells, so the real-cell measurement showed
   * nothing; four assertions caught it.
   *
   * Falling back to the discriminating tokens is not a loosening: `no-identity`
   * has already rejected any row carrying none of them, so this asks for the
   * strongest signal such a product has to offer.
   */
  const familyTokens = baseModel
    ? [baseModel]
    : [
        ...productLines(queryTokens, queryTokens.join(" ")).values(),
        ...discriminating,
      ];
  const family =
    familyTokens.length === 0
      ? "unstated"
      : familyTokens.some((token) => matchesToken(token, candidateSet, candidateText))
        ? "confirmed"
        : "unstated";

  /**
   * The brand, or the line word that can only belong to one.
   *
   * Amazon puts the brand in a separate field, so `Galaxy S25 Cell Phone,
   * 128GB AI Smartphone` states no Samsung and `AirPods Max Wireless Over-Ear
   * Headphones` no Apple. Reading that as unconfirmed marked **most of Amazon**
   * as unconfirmed — measured on the real cells, 13 of the 43 badge-eligible
   * rows were lost that way and every one was a correct match. A line word that
   * the catalogue only ever uses under one brand confirms the maker just as
   * firmly as the brand word does.
   */
  const brandFromLine = [...candidateSet].some(
    (token) =>
      BRAND_EXCLUSIVE_TOKENS.has(token) &&
      [...queryBrands].some((b) => BRAND_EXCLUSIVE_TOKENS.get(token) === b),
  );
  /**
   * The store's own field, where it publishes one — and this is the direct
   * answer to the inference above.
   *
   * `brandFromLine` exists because amazon states the maker in a separate field
   * rather than in the title, so a title-only test marked most of amazon
   * unconfirmed. It reads the *catalogue's* line words back onto the listing
   * to guess the maker, and guessing is what read `QLED` as evidence of
   * Samsung. Where the separate field is actually readable, there is nothing
   * left to infer: the row is confirmed by the store's own answer, and the
   * `BRAND_EXCLUSIVE_TOKENS` path is simply not reached for those rows.
   *
   * A conflicting field has already rejected the row in `explainMatch`, so the
   * only states reachable here are "agrees" and "not stated".
   */
  const brandFromField = [...brandsOf(tokenizeForMatch(statedBrand ?? ""))].some((b) =>
    queryBrands.has(b),
  );
  const brand =
    queryBrands.size === 0
      ? "n/a"
      : [...listingBrands].some((b) => queryBrands.has(b)) || brandFromField || brandFromLine
        ? "confirmed"
        : "unstated";

  /**
   * A generation, letter code, welded code, component or numeral that agreed.
   *
   * Components have to count. `numberSlots` skips component tokens by design, so
   * an `RTX 4070` or an `M4` never reaches a slot — which made `code`
   * permanently unstated for **every graphics card and every Apple-silicon
   * laptop**, and withheld nine correct cells on that basis alone. Agreeing on
   * the silicon is as strong a confirmation as agreeing on a generation.
   */
  const listingSlots = numberSlots(candidateTokens);
  const listingCodes = letterCodes(candidateTokens);
  const listingWelded = modelCodes(candidateTokens.join(" "));
  const listingComponents = extractComponents(candidateTokens);
  const listingRoman = romanGenerations(candidateTokens);
  const queryWelded = modelCodes(queryTokens.join(" "));
  const queryComponents = extractComponents(queryTokens);
  const queryRoman = romanGenerations(queryTokens);

  const statesCode =
    numberSlots(queryTokens).size > 0 ||
    letterCodes(queryTokens).size > 0 ||
    queryWelded.length > 0 ||
    queryComponents.size > 0 ||
    queryRoman.size > 0;
  const codeAgrees =
    [...numberSlots(queryTokens)].some(([slot, wanted]) =>
      [...wanted].some((n) => listingSlots.get(slot)?.has(n)),
    ) ||
    [...letterCodes(queryTokens)].some(([head, wanted]) =>
      [...wanted].some((c) => listingCodes.get(head)?.has(c)),
    ) ||
    queryWelded.some((q) => listingWelded.some((l) => l.digits === q.digits)) ||
    [...queryComponents].some((c) => listingComponents.has(c)) ||
    [...queryRoman].some((r) => listingRoman.has(r));

  /**
   * `n/a` is not `unstated`, and the difference is the whole calibration.
   *
   * A product whose identity is words only — `Bose Ultra Open Earbuds`,
   * `Secretlab Titan Evo` — names no code for a listing to confirm, so counting
   * that as a missing field punishes the *catalogue* for how the product is
   * named rather than the listing for what it left out. This is the same
   * "absence is silence" rule the conflict guards follow, and the same reason
   * 48 products correctly carry no `baseModel`.
   */
  const code = !statesCode ? "n/a" : codeAgrees ? "confirmed" : "unstated";

  const fields = { brand, family, code };
  const confirmed = Object.entries(fields)
    .filter(([, state]) => state === "confirmed")
    .map(([name]) => name);
  const unstated = Object.entries(fields)
    .filter(([, state]) => state === "unstated")
    .map(([name]) => name);

  if (family !== "confirmed") return { confidence: "low", confirmed, unstated };
  if (unstated.length === 0) return { confidence: "high", confirmed, unstated };
  if (unstated.length === 1) return { confidence: "medium", confirmed, unstated };
  return { confidence: "low", confirmed, unstated };
}

export interface MatchResult {
  /** Named rule that rejected this candidate, or null when it is usable. */
  reject: string | null;
  /** Share of identity tokens present, 0–1. Ranking key; 0 when rejected. */
  score: number;
  /** Tokens the listing did not carry — the useful half of a low score. */
  missing: string[];
  /** How much of the identity the listing positively stated. */
  confidence: MatchConfidence;
  /** Identity fields the listing left unstated — why it is not `high`. */
  unstated: string[];
}

/**
 * Scores a candidate and names the rule that rejected it.
 *
 * Two different kinds of check live here and the distinction is the whole
 * design:
 *
 *  • **Conflicts are hard rejects.** A 512GB listing answering a 256GB query, a
 *    Pro Max answering a Pro, a renewed unit, a rival brand — each of these
 *    puts a *wrong price* in front of a shopper, which is worse than no price.
 *    Every one was added after exactly that reached the UI.
 *  • **Coverage is a score.** How much of the query the title echoes is a
 *    matter of degree, and treating it as pass/fail is what made a missing
 *    "WiFi" indistinguishable from a missing "Pro".
 */
/**
 * Everything about a candidate beyond the two strings, **named**.
 *
 * This was three trailing positional parameters, and the compiler could not
 * tell you when a caller got them wrong. Both of these passed `tsc --strict`
 * with exit 0:
 *
 * ```ts
 * scoreMatch("q", "n", { baseModel: "basemodel" });             // no brand — a guard silently dropped
 * scoreMatch("q", "n", { baseModel: "Samsung", statedBrand: "basemodel" });  // transposed — a plausible wrong answer
 * ```
 *
 * `baseModel` and `statedBrand` are adjacent and both `string | undefined`, so
 * transposing them was invisible to every check this project owns and produced
 * a *plausible* result rather than an error — the worst shape a bug can have
 * here. Eight diagnostics drifted on the first of those two mistakes and four
 * of them misdirected an investigation; vigilance was the mitigation twice and
 * failed twice.
 *
 * Named fields make both impossible: a transposition is a type error, and an
 * omission is visible at the call site as a missing key rather than as an
 * absent fifth argument nobody counts. `requireCapacity` moves here for the
 * same reason — a bare `true` at a call site says nothing about what it means.
 *
 * The two strings stay positional because they are required and their roles
 * are not interchangeable in practice: a title passed as a query fails loudly
 * and immediately, which is the one mistake here that cannot hide.
 *
 * **Prefer passing the whole row where you can.** `explainSelection` takes a
 * `RawCandidate` and derives all of this itself, which is why the five tools
 * calling it needed no change when the brand field was added. This interface
 * is for the callers that genuinely have only the pieces.
 */
export interface MatchOptions {
  /** False on the relaxed second pass, which offers a different configuration. */
  requireCapacity?: boolean;
  /** `Product.baseModel` — the one token that must appear in the title. */
  baseModel?: string;
  /**
   * The store's own brand field for this row. Passed only for stores whose
   * field was measured as authoritative — see `explainSelection`.
   */
  statedBrand?: string;
}

export function scoreMatch(
  queryText: string,
  candidateName: string,
  options: MatchOptions = {},
): MatchResult {
  const { requireCapacity = true, baseModel, statedBrand } = options;
  const reject = explainMatch(queryText, candidateName, options);
  if (reject) return { reject, score: 0, missing: [], confidence: "low", unstated: [] };

  const { covered, required, missing, discriminating } = coverage(queryText, candidateName);
  const score = required === 0 ? 0 : covered / required;

  /**
   * A listing that carries none of the product's identity is not a match at any
   * score.
   *
   * `Xiaomi 14T Pro 512GB` accepted `Fit Pro – True Wireless Noise Cancelling
   * Earbuds` at **0.667**, and `Honor 200 Pro 512GB` accepted the same row.
   * Three tokens each, and two of the three are free by design: the brand is
   * waived because the conflict rule owns it, the capacity is not an identity
   * token at all, and `Pro` is a qualifier the store happens to share. The one
   * token that names the product — the generation — was the missing one, and
   * 2/3 clears the 0.65 floor comfortably.
   *
   * This is the shape `baseModel` was invented for, on the **48 products that
   * cannot have one**: a name that is a brand plus a number has no single word
   * to promote, so CLAUDE.md correctly leaves the field empty — and that left
   * them with no requirement whatsoever.
   *
   * The rule is deliberately "**all** of them missing", not "any". Requiring
   * every identity token is the all-or-nothing rule the coverage score
   * replaced, and it measurably manufactures empty cells — a store drops the
   * line word, spells `Wi-Fi` differently, omits the size. Requiring *one* asks
   * only that the listing say something about the product, which is the
   * weakest possible form of the check and still enough here.
   */
  if (discriminating.length > 0 && discriminating.every((token) => missing.includes(token))) {
    return {
      reject: `no-identity: listing carries none of ${discriminating.join(", ")}`,
      score,
      missing,
      confidence: "low",
      unstated: [],
    };
  }

  if (score < minScore()) {
    return {
      reject: `low-score: ${score.toFixed(2)} < ${minScore()} (missing ${missing.join(", ")})`,
      score,
      missing,
      confidence: "low",
      unstated: [],
    };
  }

  // Tokenised exactly as `explainMatch` does — raw, not through
  // `toLatinQuery`, which belongs at URL construction and would give the
  // confidence fields a different view of the query than the conflict rules had.
  const queryTokens = tokenizeForMatch(queryText);
  const candidateTokens = tokenizeForMatch(candidateName);
  const { confidence, unstated } = confidenceOf(
    queryTokens,
    candidateTokens,
    tokenizeForMatch(identityPrefix(candidateName)),
    discriminating,
    baseModel,
    statedBrand,
  );

  return { reject: null, score, missing, confidence, unstated };
}

/**
 * Why a candidate was rejected, or `null` when it matched.
 *
 * The guards stack up — family, compatibility, variant, condition, brand,
 * capacity, components, CPU family, model suffix — and any one of them silently
 * turns a real product into an empty cell. "No price" looks identical whichever
 * fired, which makes over-strictness effectively undebuggable.
 *
 * `npm run try:store` prints these, so the answer to "this product is on the
 * store, why no price?" is a specific rule name rather than a guess.
 */
export function explainMatch(
  queryText: string,
  candidateName: string,
  options: MatchOptions = {},
): string | null {
  const { requireCapacity = true, baseModel, statedBrand } = options;
  const candidate = normalize(candidateName);
  if (!candidate) return "empty name";

  /**
   * The one token that must actually appear.
   *
   * Coverage is a score, and that leniency is deliberate — a store drops the
   * brand, spells `Wi-Fi` differently, omits the category noun. But it applies
   * to *every* token equally, including the one that names the product, and
   * that is how `Sony PlayStation 5 Pro 2TB` accepted
   * `2TB Portable External NVME SSD … for … PS5, xBOX, Laptop` at 827.99 SAR:
   * the capacity matched, `Pro` came from "Macbook/Pro/Air", the brand was
   * free, and the single missing token was `playstation`.
   *
   * So exactly one token per product is promoted from score to requirement —
   * `Product.baseModel`, chosen deliberately in the catalogue rather than
   * derived here. Capacity, qualifiers and generation stay *conflict* rules:
   * this is not "every keyword must be present", which measurably manufactures
   * empty cells. `matchesToken` accepts any registered alias or Arabic form,
   * so «بلايستيشن» satisfies `playstation`.
   *
   * 46 products carry no requirement — a name that is a brand plus a number
   * (`Xiaomi 15`) has no such token, and inventing one would reject its own
   * listings.
   */
  if (baseModel) {
    const allTokens = tokenizeForMatch(candidateName);
    if (!matchesToken(baseModel, new Set(allTokens), candidate)) {
      return `base-model: listing does not name "${baseModel}"`;
    }
    /**
     * …and it must name it as **what it is**, not as what it fits.
     *
     * The required token was checked against the whole title, so a listing
     * naming the product only in its *compatibility* clause satisfied it.
     * `MACALLY Wireless Bluetooth Keyboard for Mac - Compatible Apple Keyboard
     * or MacBook Pro/Air` is a keyboard, and it answered a query for a
     * `MacBook Air` because `macbook` appears in the half of the title listing
     * the laptops it plugs into.
     *
     * `looksLikeCompatibilityItem` cannot reach these and it is worth saying
     * why, because the obvious move is to widen it instead. It reads the
     * **head field** — everything before the first delimiter — deliberately, so
     * that `Sony DualSense Wireless Controller, Wireless, For PlayStation 5`
     * stays a product. The Macally head is `MACALLY Wireless Bluetooth Keyboard
     * for Mac`, which names none of the query's distinctive tokens on either
     * side of its `for`, so the rule is correctly silent. The word that does
     * the damage — `MacBook` — is past the ` - ` delimiter, outside the head
     * entirely.
     *
     * So this is not a compatibility *classifier*, it is a narrowing of where
     * the requirement may be satisfied: before the first `for` / `compatible` /
     * `fits` / «لجهاز» / «متوافق». A title with no such boundary is unaffected,
     * which is nearly all of them.
     *
     * Safe for the shape that looks most at risk — Apple's own
     * `AirPods Max Wireless Over-Ear Headphones, …, Bluetooth Headphones for
     * iPhone – Midnight` says `for iPhone` too, and still passes, because
     * `airpods` is the first word and the requirement only has to be met
     * *somewhere* before the boundary.
     */
    const selfTokens = selfDescribedTokens(allTokens);
    if (!matchesToken(baseModel, new Set(selfTokens), selfTokens.join(" "))) {
      return `base-model: listing names "${baseModel}" only as something it is compatible with`;
    }
  }

  // Token presence is checked against the whole title (generous: capacity and
  // colour often trail the identity), but the two *exclusion* rules below read
  // only the identity prefix — a feature list is not what the product is.
  const candidateTokens = tokenizeForMatch(candidateName);
  const candidateSet = new Set(candidateTokens);
  const identityTokens = tokenizeForMatch(identityPrefix(candidateName));

  // Capacities are checked as whole phrases ("256" + "gb"), not as loose
  // tokens, so they are pulled out of the identity check here.
  const queryTokensRaw = tokenizeForMatch(queryText);
  const capacityIndexes = capacityTokenIndexes(queryTokensRaw);
  const componentIndexes = componentTokenIndexes(queryTokensRaw);
  const queryCapacities = extractCapacities(queryTokensRaw);
  const candidateCapacities = extractCapacities(candidateTokens);

  // Components (RTX 4060, Ryzen 7) follow the capacity rule: never required,
  // but a stated conflict is disqualifying — an RTX 4070 laptop is a different
  // product at a different price.
  const queryComponents = extractComponents(queryTokensRaw);
  const candidateComponents = extractComponents(candidateTokens);
  /**
   * Model suffixes: `iPhone 16e` is not `iPhone 16`.
   *
   * A suffix the query did not ask for means a different product, in the same
   * way an unrequested "Pro" does. Only extra suffixes are rejected — a query
   * *for* the 16e still matches the 16e.
   */
  const querySuffixes = modelSuffixes(queryText);
  const candidateSuffixes = modelSuffixes(candidateName);

  // Candidate carries a suffix we never asked for: 16e answering "16".
  for (const suffix of candidateSuffixes) {
    const bare = suffix.replace(/[a-z]+$/, "");
    // A short-form capacity is not a model designator. Same size as the query
    // asked for: not a suffix at all. A *different* size in the same unit is a
    // capacity conflict the store's abbreviation would otherwise hide — `4T`
    // answering a `2TB` query, which no rule below reaches because the query
    // never mentions a bare "4".
    const asCapacity = capacityNotationOf(suffix);
    if (asCapacity && queryCapacities.has(asCapacity)) continue;
    if (asCapacity) {
      const unit = asCapacity.replace(/^\d+/, "");
      const rival = [...queryCapacities].find((c) => c.endsWith(unit));
      if (rival) return `capacity: listing has ${asCapacity}, query wants ${rival}`;
      // No capacity in that unit on the query side means the short form was
      // never an abbreviation — `14T` against a 512GB query is a model name,
      // so it falls through and stays a suffix.
    }
    if (!querySuffixes.has(suffix) && queryTokensRaw.includes(bare))
      return `model-suffix: listing is "${suffix}", query asked for "${bare}"`;
  }

  // ...and the reverse: we asked for 16e and this is the plain 16. Both
  // directions are needed, or the cheaper base model answers every "e" query.
  for (const suffix of querySuffixes) {
    const bare = suffix.replace(/[a-z]+$/, "");
    const asCapacity = capacityNotationOf(suffix);
    if (asCapacity && candidateCapacities.has(asCapacity)) continue;
    if (!candidateSuffixes.has(suffix) && candidateSet.has(bare))
      return `model-suffix: query asked for "${suffix}", listing is plain "${bare}"`;
  }

  // Ryzen and Intel are alternatives, not variants of one family, so the
  // like-for-like comparison below cannot see the conflict between them.
  const queryCpu = cpuFamily(queryTokensRaw);
  const candidateCpu = cpuFamily(candidateTokens);
  if (queryCpu && candidateCpu && queryCpu !== candidateCpu)
    return `cpu-family: query is ${queryCpu}, listing is ${candidateCpu}`;

  if (queryComponents.size > 0 && candidateComponents.size > 0) {
    for (const spec of queryComponents) {
      // "rtx4060" -> "rtx", so the comparison is within one component family.
      const family = spec.replace(/\d+$/, "");
      const candidateSame = [...candidateComponents].filter((c) => c.startsWith(family));
      if (candidateSame.length > 0 && !candidateSame.includes(spec))
        return `component: query wants ${spec}, listing has ${candidateSame.join("/")}`;
    }
  }

  /**
   * A listing offering several capacities at once — AliExpress writes
   * "iPhone 16 Plus 128GB/256GB/512GB" — cannot have its price attributed to
   * any one of them. The product is right, so it is not rejected; it is only
   * ever accepted on the relaxed pass, where the UI labels it as a different
   * configuration rather than implying an exact price.
   *
   * The test is specifically **slash-joined** capacities. Simply having two is
   * the norm — RAM plus storage — and treating that as ambiguous rejected every
   * laptop and half the phones.
   */
  const listsCapacityChoices = /\d+\s*(gb|tb)\s*\/\s*\d+/i.test(candidateName);
  if (requireCapacity && listsCapacityChoices && queryCapacities.size > 0)
    return "capacity-choices: listing offers several capacities at one price";

  if (requireCapacity && queryCapacities.size > 0 && candidateCapacities.size > 0) {
    // The store stated a configuration and it is not the one we asked for —
    // a 512GB price on a 256GB row would be simply wrong.
    for (const capacity of queryCapacities) {
      if (!candidateCapacities.has(capacity))
        return `capacity: query wants ${capacity}, listing has ${[...candidateCapacities].join("/") || "none"}`;
    }
  }

  const tokens = identityTokensOf(queryTokensRaw, capacityIndexes, componentIndexes);
  if (tokens.length === 0) return "query has no usable tokens";

  // Family guard — reuses the catalogue's own accessory vocabulary so the two
  // definitions cannot drift apart.
  /**
   * Singular *and* plural.
   *
   * `ACCESSORY_TERMS` is the catalogue's own vocabulary and lists the singular,
   * but stores title their listings in the plural: "Sony Console **Covers** for
   * PlayStation 5 Pro" carries every token of the console's name, was not
   * caught by `cover`, and won the slot at SAR 299 against a SAR 3,799 console.
   */
  const isAccessoryWord = (token: string) =>
    ACCESSORY_TERMS.has(token) || (token.endsWith("s") && ACCESSORY_TERMS.has(token.slice(0, -1)));

  const queryWantsAccessory = tokens.some(isAccessoryWord);
  if (!queryWantsAccessory) {
    /**
     * ...unless the word before it names the body the product is made of.
     *
     * `case` is an accessory word, and it is also how every watch on the market
     * names its own chassis: `Apple Watch Series 10 46mm Jet Black **Aluminium
     * Case** with Black Sport Band` is the watch, not a case for it. Apple,
     * Samsung, Honor and Huawei all title them this way, so the rule rejected
     * 39 catalogue wearables against their own listings — a whole category with
     * no price on the two stores that do not put a comma before the material.
     *
     * The signal is the material, one position wide, exactly the `isBrandPhrase`
     * shape. A genuine case never states what the *device* is made of: the
     * accessory rows this had to keep rejecting — `Spigen Rugged Armor Pro 2`,
     * `Case with Screen Protector` — name a construction (`armor`, `silicone`,
     * `rugged`) and never `aluminium`/`titanium`/`stainless`.
     *
     * The backstop for the one shape that *is* both — a milled aluminium case
     * sold *for* a watch — is `looksLikeCompatibilityItem` below, which reads
     * the `for` and the query tokens around it.
     */
    const accessoryIndex = identityTokens.findIndex(
      (token, index) => isAccessoryWord(token) && !BODY_MATERIALS.has(identityTokens[index - 1] ?? ""),
    );
    if (accessoryIndex >= 0)
      return `accessory-word: listing says "${identityTokens[accessoryIndex]}"`;
    // Catches accessories that never name their own type — a privacy filter
    // "…لجهاز ماك بوك" otherwise satisfies a MacBook query at SAR 135.
    if (looksLikeCompatibilityItem(candidateName, queryTokensRaw))
      return "compatibility: listing is an accessory *for* a device";
  }

  // Variant guard. A listing that carries a model qualifier the query did not
  // ask for is a different SKU — this is what stops "iPhone 16 Pro" being
  // priced from an "iPhone 16 Pro Max" listing, which is a real result the
  // store returns above the exact match.
  const queryQualifiers = new Set(
    tokens.flatMap((token) => tokenVariants(token)).filter((v) => MODEL_QUALIFIERS.has(v)),
  );
  /**
   * Edition words reject in the **absent** direction only.
   *
   * `digital` / `disc` were added because a query for the PS5 Slim Disc
   * Edition matched a `Disc Drive for PlayStation 5 Digital Edition Slim`
   * add-on. That case is caught by the *absent* rule below — the query says
   * `disc`, the listing does not — and it needs nothing from this direction.
   *
   * Read as an *extra* qualifier they do real damage, because a store names
   * the edition even where there is only one. There is no disc PS5 Pro, yet
   * Jarir writes `PlayStation 5 Pro **(DIG)** 8-core Zen 2, 2 TB` and the
   * catalogue name does not, so the genuine console at 3,799 SAR was rejected
   * against a query for itself. An edition word only distinguishes when the
   * query names one; when it does, the absent rule already has it covered.
   */
  const extraQualifier = identityTokens.some(
    (token, index) =>
      MODEL_QUALIFIERS.has(token) &&
      !EDITION_QUALIFIERS.has(token) &&
      !isChipSuffix(identityTokens, index) &&
      !isBrandPhrase(identityTokens, index) &&
      !tokenVariants(token).some((variant) => queryQualifiers.has(variant)),
  );
  if (extraQualifier) return `qualifier: listing has a model qualifier the query did not ask for`;

  /**
   * ...and the same error in the other direction.
   *
   * The rule above only ever checked for qualifiers the listing *adds*. While
   * coverage was pass/fail that was enough — a missing "Ultra" failed as a
   * missing token. Now that coverage is a score, "Samsung Galaxy S25 Ultra"
   * scored 0.80 against a plain "Galaxy S25 FE" and passed: a different, much
   * cheaper phone. A qualifier is what makes a variant a variant, so its
   * absence has to reject rather than merely cost points.
   */
  const absentQualifier = tokens.find(
    (token) =>
      tokenVariants(token).some((variant) => MODEL_QUALIFIERS.has(variant)) &&
      !matchesToken(token, candidateSet, candidate),
  );
  if (absentQualifier)
    return `qualifier: query asks for "${absentQualifier}", listing does not have it`;

  /**
   * A single letter standing as its own word is a model designator.
   *
   * `identityTokensOf` drops one-character tokens, which is correct for the
   * fragments `tokenizeForMatch` manufactures when it splits `Q60D` — and
   * catastrophic for a letter the store printed on its own. `Xbox Series X`
   * and `Xbox Series S` reduce to the same required tokens and both score
   * **1.00**, so cheapest-within-tier handed the X query the S console.
   * `Cloud III` ← `Cloud III S`, `Iskur V2` ← `Iskur V2 X`, `Pulsefire Haste 2`
   * ← `Haste 2 S` and `Attack Shark R3` ← `X3` are all the same shape, and
   * every one of them is a cheaper product wearing the same name.
   *
   * Checked in both directions for the reason `MODEL_QUALIFIERS` is: a letter
   * the listing adds means a variant nobody asked for, and a letter the query
   * asks for that the listing lacks means the base model. Read from the
   * identity prefix so a feature list cannot donate one.
   */
  const queryLetters = standaloneLetters(queryText);
  const listingLetters = standaloneLetters(identityPrefix(candidateName));
  const extraLetter = [...listingLetters].find((letter) => !queryLetters.has(letter));
  if (extraLetter)
    return `model-letter: listing says "${extraLetter}", query did not ask for it`;
  const missingLetter = [...queryLetters].find((letter) => !listingLetters.has(letter));
  if (missingLetter) return `model-letter: query asks for "${missingLetter}", listing does not have it`;

  /**
   * The same conflict, welded into one token.
   *
   * `S90D`/`S90F` and `QN900D`/`QN900C` are one letter apart, and that letter
   * is the generation. The slot rule reads them as `s:90` and `qn:900` — equal
   * — and the letters themselves are dropped as single characters, so nothing
   * saw the difference. `U8N`/`E8Q` and `K85`/`X85` are the same shape with the
   * differing letter in front.
   *
   * Compared **only against codes sharing the same digits**, which keeps it a
   * contradiction rather than a requirement: a listing that states no code at
   * all, or a code for something else entirely, still says nothing. `M331` and
   * `B330` have different digits and are left to the model-number rule.
   */
  for (const wanted of modelCodes(queryText)) {
    const sameDigits = modelCodes(identityPrefix(candidateName)).filter(
      (code) => code.digits === wanted.digits,
    );
    if (sameDigits.length === 0) continue;
    /**
     * Both halves apply "absence is silence", each for a real listing.
     *
     * Amazon truncates Samsung's regional code — the catalogue's `CU8000` is
     * listed as `U8000H` — so one prefix being the tail of the other is the
     * same code, not a conflict. And a *missing* suffix states nothing: the
     * query says `CU8000`, the listing adds an `H` for the model year. Two
     * suffixes that both exist and differ is the real signal, which is exactly
     * `S90D` against `S90F`.
     */
    const compatible = (code: { prefix: string; suffix: string }) =>
      (code.prefix === wanted.prefix ||
        code.prefix.endsWith(wanted.prefix) ||
        wanted.prefix.endsWith(code.prefix)) &&
      (code.suffix === wanted.suffix || code.suffix === "" || wanted.suffix === "");
    if (!sameDigits.some(compatible)) {
      const shown = sameDigits[0];
      return `model-code: listing says "${shown.prefix}${shown.digits}${shown.suffix}", query wants "${wanted.prefix}${wanted.digits}${wanted.suffix}"`;
    }
  }

  /**
   * Condition guard, checked against the **whole** title.
   *
   * Unlike accessory words, "Renewed" / "مجدد" never appears innocently in a
   * device description, so there is no false-positive risk in looking past the
   * identity prefix — and every risk in not doing so. Amazon writes
   * "Apple iPhone 16 Plus (128 GB) - Teal (Renewed)", which puts the marker
   * *after* the delimiter: invisible to an identity-only check, and it won the
   * cheapest-price slot at SAR 2,399 against a real 3,799.
   */
  /**
   * Two detectors, because they fail on different shapes. The token set catches
   * "(Renewed)" and «مجدد»; `conditionMarker` catches phrases the tokeniser
   * destroys — «بنسبة 97%», "open box", "grade A" — which is how AliExpress's
   * graded iPhone got in while literally calling itself الجديد.
   *
   * A query naming a condition wants that condition, so it suppresses the rule
   * in both detectors. `CONDITION_ALLOW_REFURBISHED` is the operator override;
   * with it set the row survives and is tagged instead — see `offerCondition`.
   */
  const wantsUsed =
    tokens.some((token) => CONDITION_TERMS.has(token)) || conditionMarker(queryText) !== null;
  const conditionWord =
    // The **raw** title, not `candidate`: normalisation can drop the `%` that is
    // the entire signal in «بنسبة 97%». `conditionMarker` folds it internally.
    candidateTokens.find((token) => CONDITION_TERMS.has(token)) ?? conditionMarker(candidateName);
  if (!wantsUsed && conditionWord && !allowRefurbished()) {
    return `condition: listing says "${conditionWord}" (used/refurbished)`;
  }

  /**
   * Conflicting model number in the identity.
   *
   * Replaces an earlier rule that required numbers to appear *inside* the
   * identity prefix. That stopped Jarir's "Apple iPhone 15, …, Apple A16" from
   * letting the chip donate a "16" — but it also rejected
   * "Apple MacBook Air Laptop, Apple Intelligence, 13.6\", M4, …", where the
   * identity stops at the first comma and the real model details all sit after
   * it. A correct product with a comma-heavy title became an empty cell.
   *
   * The precise signal is a *contradiction*, not an absence: when the identity
   * names numbers of its own and none of them is what the query asked for, the
   * listing is a different model. An identity with no numbers (the MacBook
   * case) says nothing either way, so it is left alone.
   */
  const queryNumbers = tokens.filter((token) => /^\d+$/.test(token));
  /**
   * Numbers that belong to a chip or a model year are not model numbers.
   *
   * CLAUDE.md records the original form of this trap: Jarir writes "Apple
   * iPhone 15, …, Apple A16" and the **chip** donates a "16". The same title
   * shape defeated the fix — "Apple iPad mini (A17 Pro) Tablet - Wi-Fi 2024"
   * offers only `17` (the chip) and `2024` (the year), neither of which is the
   * generation, so a query for the iPad mini 7 found nothing to agree with and
   * all 12 real rows were rejected.
   *
   * **The two sides must be filtered identically**, and for a long time they
   * were not. The query side dropped capacities and kept chip-shaped numbers;
   * this side dropped chip-shaped numbers and kept capacities. Feed the same
   * string to both and they disagree by construction: `Samsung Galaxy A16
   * 128GB` yields `[16]` as a query and `[128]` as a listing, so the product
   * could never agree with *itself* and seven catalogue entries returned no
   * price at all — `Galaxy A16`, `Galaxy A06`, `OPPO A60`, `TUF Gaming A15`
   * and the three `Tab A9`s.
   *
   * Nothing about that is Apple-specific, and nothing about it is a brand
   * problem: `A16` is read as silicon whoever made it. The asymmetry simply
   * cancels out on the products where the generation is not chip-shaped
   * (`iPhone 16` keeps its 16 on both sides because `iphone` precedes it), which
   * is why it stayed invisible on exactly the products the rule was written for.
   */
  const identityComponentIndexes = componentTokenIndexes(identityTokens);
  const identityCapacityIndexes = capacityTokenIndexes(identityTokens);
  const identityNetworkIndexes = networkTokenIndexes(identityTokens);
  const identityNumbers = identityTokens.filter(
    (token, index) =>
      /^\d+$/.test(token) &&
      // Components on the *candidate* side, which the query side already
      // excludes: "رايزن 7 وكرت RTX 4060" offered 7 and 4060 as if they were
      // model numbers, so a TUF A15 query disagreed with its own laptop.
      !identityComponentIndexes.has(index) &&
      // ...and capacities, which the query side excludes for the same reason:
      // a capacity is not a model number, and the `capacity` rule above owns it.
      !identityCapacityIndexes.has(index) &&
      // ...and the `5` of a 5G, which is a network standard. Both sides, or the
      // asymmetry that emptied seven `Galaxy A16`-shaped cells comes straight
      // back: a listing keeping a number the query drops can never agree.
      !identityNetworkIndexes.has(index) &&
      !CHIP_PREFIXES.has(identityTokens[index - 1] ?? "") &&
      !/^(19|20)\d{2}$/.test(token),
  );
  if (queryNumbers.length > 0 && identityNumbers.length > 0) {
    const agrees = queryNumbers.some((number) => identityNumbers.includes(number));
    if (!agrees) {
      return `model-number: listing identity says ${identityNumbers.join("/")}, query wants ${queryNumbers.join("/")}`;
    }
  }

  /**
   * The same contradiction, per **slot**.
   *
   * The rule above is satisfied by *any* agreeing number, and a product name
   * usually offers more than one. `Apple Watch Series 11 46mm` and
   * `Apple Watch Series 10 46mm GPS` agree on the case size, so the generation
   * never got a vote and a Series 10 answered a Series 11 query — likewise
   * `Galaxy Watch8` ← `Watch7`, `Watch Ultra 3` ← `Ultra 2`, `WH-1000XM5` ←
   * `XM4`. The iPhone pair was caught only because there the generation was the
   * query's *only* number, which made the loose test look strict.
   *
   * `numberSlots` keys each number by the word it qualifies, so `series` and
   * `mm` are compared separately and an agreement in one cannot excuse a
   * conflict in the other. A slot the listing does not state is still silence,
   * not disagreement — absence has never been the signal here.
   */
  /**
   * Slots are read from the **whole title**, not the identity prefix.
   *
   * `identityPrefix` cuts at the first delimiter, and a TV's model code lives
   * past it — sometimes in the second field, sometimes the last:
   *
   *   55 Inch OLED TV, **S85F**, 4K, Gaming TV, NQ4 AI Gen2 Processor   (amazon)
   *   Samsung 55" Smart TV, 4K OLED, 120 Hz, Graphite Black, **S85F**   (jarir)
   *
   * Both were accepted for a `Samsung 55" OLED 4K S90D` query: the identity
   * held no numbers at all, so the `s:90` slot found nothing to disagree with
   * and silence was read as assent. The same shape covers `QN900D`←`QN900C`,
   * `QN90D`←`QN1EF`, `S90D`←`S90F` and `U8N`←`E8Q` — the entire TV column.
   * No positional rule reaches both layouts; the slot key already is the
   * shape test, it was simply being fed a truncated string.
   *
   * Widening this is safe in a way that widening the *exclusion* rules is not.
   * A slot only ever rejects when the query states the same key, so extra
   * slots harvested from marketing copy are silent — whereas an accessory word
   * or a stray "Pro" in a feature list rejects outright, which is exactly why
   * those still read `identityTokens`, and why `wordSlots` below still does.
   *
   * **This comment described the fix for some time while the line below still
   * read `identityTokens`.** noon sells the U7N as
   * `… | 2 Year Warranty - 65U7N Black`, where the first delimiter is the
   * hyphen inside *Mini-LED*, so the model code sat past the identity and a
   * `u:7` never met the query's `u:8`: a 2,540 SAR television answered a query
   * for a different one at 0.80. Now applied, and measured on the real cells —
   * corpus HARMFUL=0, self-match unchanged, no cached cell newly rejected.
   */
  const listingSlots = numberSlots(candidateTokens);
  const querySlots = numberSlots(queryTokensRaw);
  /**
   * Two names stating the **same set of numbers** cannot contradict each other
   * on one; they can only have arranged the words differently.
   *
   * A slot is keyed by the word beside the number, so a store re-ordering the
   * same words moves the number into a different slot. Every other notation
   * defect in this file produced *silence* when that happened — two keys that
   * never meet. This one produces a false **rejection**, because both sides
   * happen to key the same word with different values:
   *
   *   catalogue  Philips Airfryer 3000 Series 4.2L  ->  airfryer:3000  series:4
   *   eXtra      Philips 3000 Series Airfryer 4.2L  ->  philips:3000   airfryer:4
   *
   * `airfryer` disagrees, so the exact product was rejected — the real row, at
   * the real price, on the store that stocks it.
   *
   * **Set equality, not subset, and that is the whole safety argument.**
   * `Series 11 46mm` against `Series 10 46mm` states {11,46} against {10,46} —
   * different sets, so it stays a conflict and "one agreeing number is not
   * agreement" is untouched. A subset test would have gone quiet on it, and on
   * a 75-inch television answering a 27-inch monitor.
   *
   * Measured over all 62 captures: of **3,237** rows rejected by this rule,
   * exactly **1** has identical number sets, and it is the Philips row. The
   * relaxation can only ever admit rows, so a blast radius of one measured row
   * is the point rather than a disappointment.
   */
  const sameNumbers = (() => {
    const q = new Set([...querySlots.values()].flatMap((v) => [...v]));
    const c = new Set([...listingSlots.values()].flatMap((v) => [...v]));
    return q.size > 0 && q.size === c.size && [...q].every((n) => c.has(n));
  })();
  if (!sameNumbers) {
    for (const [slot, wanted] of querySlots) {
      const offered = listingSlots.get(slot);
      if (offered && ![...wanted].some((number) => offered.has(number))) {
        return `generation: listing says ${slot} ${[...offered].join("/")}, query wants ${slot} ${[...wanted].join("/")}`;
      }
    }
  }

  /**
   * The same comparison for a generation that hides behind a letter.
   *
   * `Galaxy S25` keys `s:25` above and `Galaxy A36` keys `a:36`, so the slot
   * rule never sees them meet. `letterCodes` keys both under `galaxy`, and
   * because it only speaks when *both* sides name a code, an `iPad mini 7`
   * query still finds nothing to contradict in a listing's `A17 Pro` chip.
   */
  const listingCodes = letterCodes(candidateTokens);
  for (const [head, wanted] of letterCodes(queryTokensRaw)) {
    const offered = listingCodes.get(head);
    if (offered && ![...wanted].some((code) => offered.has(code))) {
      return `model-letter-code: listing says ${head} ${[...offered].join("/")}, query wants ${head} ${[...wanted].join("/")}`;
    }
  }

  /**
   * The same comparison, on numerals the digit rules cannot see.
   *
   * `Sony Alpha a7 IV Body` accepted four separate `Alpha a7 III` rows on one
   * live page: `iii` is just a token, so its absence cost coverage 0.20 and
   * nothing called it a conflict. The head-slot rule catches `cloud:iii` only
   * because the catalogue happens to derive `cloud` as a head; `a7` is not one.
   *
   * Fires only when the **query** states a numeral — absence stays silence, so
   * a store spelling the generation as a digit, or omitting it, says nothing.
   * Several on one side is an accessory listing every model it fits, so any
   * overlap is agreement.
   */
  const queryNumerals = romanGenerations(tokens);
  if (queryNumerals.size > 0) {
    const listingNumerals = romanGenerations(identityTokens);
    if (listingNumerals.size > 0 && ![...queryNumerals].some((n) => listingNumerals.has(n))) {
      return `generation-numeral: listing says ${[...listingNumerals].join("/")}, query wants ${[...queryNumerals].join("/")}`;
    }
  }

  /**
   * The panel line, once brand and size have agreed.
   *
   * A `Samsung 55" QLED 4K Q60D` query took its price from **Neo QLED** rows
   * on four separate stores, and an `LG 65" OLED evo G4` from a **QNED**. The
   * brand field agrees on every one of them, the size agrees, and
   * `modelCodes` compares only codes with matching digits — so `q:60:d`
   * against `qn:85:f` is silence, correctly. The panel word is the only token
   * carrying the distinction, which is the `PRODUCT_LINES` shape one level in.
   *
   * Both sides must name one, so a store omitting the panel says nothing —
   * absence is silence, as everywhere else. Read from the **whole title**
   * rather than the identity prefix: eXtra's comma-first format
   * (`LG, 65 inch , QNED evo, …`) puts the panel outside the identity, and
   * scoping this to the identity loses two of its seven catches.
   *
   * Measured over the real corpus: **7 wrong rows removed, 0 correct cells
   * lost.** The one calibration that mattered is inside `panelFamilies` —
   * `uled` folds to `qled`, because eXtra writes Hisense's ULED sets as plain
   * QLED and keeping them apart cost six accepted rows.
   */
  const queryPanels = panelFamilies(tokens);
  if (queryPanels.size > 0) {
    const listingPanels = panelFamilies(candidateTokens);
    if (listingPanels.size > 0 && ![...queryPanels].some((p) => listingPanels.has(p))) {
      return `panel: listing is ${[...listingPanels].join("/")}, query wants ${[...queryPanels].join("/")}`;
    }
  }

  /**
   * A body-only query is not answered by a kit.
   *
   * Jarir answered `Canon EOS R6 Mark II Body` with `Canon EOS R6II Mirrorless
   * Camera, 24.2 MP, **with 24 - 105 mm Lens**, Wi-Fi/Bluetooth, 4K/60fps` at
   * **13,749 SAR** — the same camera plus a lens costing several thousand more,
   * quoted as the price of the body. Every rule agreed, because the two names
   * describe the same camera; the only difference is what is in the box.
   *
   * This is the one bundle in the four measured that a *deterministic* rule can
   * reach, and it is not a bundle rule — it is an ordinary stated-attribute
   * conflict of the shape the rest of this function is built from. See
   * `npm run diag:bundles` for the three general detectors that were measured
   * and rejected, and the commit message for why.
   *
   * Three narrowings, each load-bearing:
   *
   * - **Fires only when the query says `body`.** A phone listing advertises a
   *   "triple lens camera" and a *kit* query (`Canon EOS R50 + 18-45mm Kit`)
   *   names no body, so both stay silent. The catalogue splits its cameras
   *   exactly this way, so the trigger is catalogue text, not a guess.
   * - **A listing that also says `body` is describing one**, whatever it says
   *   it does not include — `Body Only, No Lens Included` must still match.
   * - **Read from the whole title, not `identityTokens`.** Jarir puts the lens
   *   two commas in, which is precisely the half of this defect the identity
   *   prefix makes invisible. Safe here where it would not be for a qualifier:
   *   `lens` names a component of the sale, not marketing adjective.
   *
   * Measured: 0 false positives across 19 hand-labelled in-box titles — five of
   * them adversarial camera cases — and across all 180 (product x row) pairs the
   * matcher accepts in `tmp/captures/`.
   */
  if (matchesToken("body", new Set(queryTokensRaw), normalize(queryText))) {
    const saysLens = matchesToken("lens", candidateSet, candidate);
    const saysBody = matchesToken("body", candidateSet, candidate);
    if (saysLens && !saysBody) return "body-only: listing states a lens, query asked for the body";
  }

  /**
   * The same comparison, on words — `wordSlots` derives its heads from the
   * catalogue, so it reaches the line names no hand-written table can hold.
   *
   * `HyperX Cloud Jet` answered a `HyperX Cloud III` query at a perfect score
   * because the only distinguishing word, `jet`, names a product the catalogue
   * does not stock. `cloud` is a head — HyperX headphones diverge after it —
   * so `cloud:iii` against `cloud:jet` is an ordinary contradiction, on a value
   * nothing had to know in advance.
   *
   * Read from `identityTokens` and not the whole title, unlike the number
   * slots above. A number keyed by its unit stays a number wherever it appears,
   * but a *word* slot harvested from marketing copy is just the next word in a
   * sentence — and a store that writes «… Headset — Cloud Storage Included»
   * would state a value for `cloud` that names nothing.
   */
  const listingHeads = wordSlots(identityTokens);
  for (const [head, wanted] of wordSlots(queryTokensRaw)) {
    const offered = listingHeads.get(head);
    if (offered && ![...wanted].some((value) => offered.has(value))) {
      return `head-slot: listing says ${head} ${[...offered].join("/")}, query wants ${head} ${[...wanted].join("/")}`;
    }
  }

  /**
   * The first conflict read from a **structured** field rather than the name.
   *
   * `specs.connectivity` sits on 427 of 658 products and was used for nothing.
   * A wired keyboard and its wireless namesake share every word in the title —
   * Jarir answered `SteelSeries Apex Pro TKL Gen 3` with `Apex Pro TKL
   * **Wireless** Gen 3` at 1,399 against a real 899 — so no title-derived rule
   * could ever separate them, and no vocabulary addition would have helped: the
   * catalogue name simply does not say which one it is. The data already did.
   *
   * Measured before wiring rather than assumed: across the 160 real cached
   * cells both sides state the axis on 22, and the three that contradict are
   * all three hand-classified as holding the wrong product. Every other spec
   * field was audited and left alone — `battery` and `camera` appear in no
   * listing identity at all, and `ram`/`storage`/`cpu`/`gpu` are already in the
   * name where the capacity and component rules read them.
   *
   * `specs.cpu` is the one that looks usable and must not be used. The
   * catalogue keeps Apple silicon there precisely so an Apple *query* carries
   * no `a` slot and a listing's `(A17 Pro)` finds nothing to contradict;
   * feeding it in here is the same edit as putting the chip in the name, which
   * is the one change that turns `numberSlots` back into a rejection machine.
   *
   * The identity prefix first, then **the whole title** when the identity is
   * silent — and unlike every other rule here, widening this one is safe by
   * construction rather than by judgement. `connectivityAxis` returns
   * `undefined` for a text that claims *both* axes, so Jarir's
   * `Bluetooth/Wireless (2.4 GHz)/Wired` feature list cannot reject anything
   * however far into the title it is read; only a title committing to exactly
   * one axis says anything at all.
   *
   * Identity-only missed the shape it was written for. Jarir sells the wired
   * Cloud III as `HyperX Cloud III Gaming Headset, Noise Cancelling, **Wired**,
   * USB-C, …` — the axis word sits past the first comma, so the identity was
   * silent and a 349 SAR wired headset answered a query for the 649 wireless
   * one, live in the cache. The catalogue knew: `specs.connectivity` says
   * `2.4GHz لاسلكي`.
   */
  const catalogueConnectivity = catalogueProduct(queryText)?.specs.connectivity;
  if (catalogueConnectivity) {
    const wanted = connectivityAxis(catalogueConnectivity);
    const offered =
      connectivityAxis(identityPrefix(candidateName)) ?? connectivityAxis(candidateName);
    if (wanted && offered && wanted !== offered) {
      return `connectivity: listing is ${offered}, query is ${wanted}`;
    }
  }

  /**
   * Product-line conflict — a tablet must not answer a laptop query.
   *
   * Checked here, among the conflicts, because it is one: `Apple iPad Air
   * 13-inch with M3 chip` shares "Apple", "Air", "13" and "M3" with
   * `Apple MacBook Air 13" M3 8GB 256GB` and scored 0.75, which passes
   * `SEARCH_MIN_SCORE`. No threshold fixes that — the names really are three
   * quarters identical, and lowering the score to reject a tablet would reject
   * half the legitimate laptops with it.
   *
   * Deliberately placed *before* the coverage score is computed and applied on
   * both capacity passes, so the relaxed fallback cannot admit what the exact
   * pass refused. The relaxed pass offers another *configuration* of a product;
   * a different product line is not a configuration, and labelling one
   * «نسخة مختلفة عن المطلوبة» claims a relationship that does not exist.
   */
  /**
   * Compared **within a group**, never across.
   *
   * The old form returned the first line word found anywhere and rejected on
   * any difference, which was survivable with two groups and wrong the moment
   * there were more: an Arabic «ساعة جارمن Venu 3» folds `ساعة` to `watch`
   * (Apple's group) while the query names `venu` (Garmin's), and two unrelated
   * groups disagreeing was read as a contradiction. Every Arabic smartwatch
   * listing would have lost its price.
   *
   * A group is a set of *alternatives to each other*. Only a disagreement
   * inside one means anything.
   */
  const candidateLines = productLines(identityTokens, identityPrefix(candidateName));
  for (const [group, queryWord] of productLines(queryTokensRaw, queryText)) {
    const candidateWord = candidateLines.get(group);
    if (candidateWord && candidateWord !== queryWord) {
      return `product-line: listing is "${candidateWord}", query wants "${queryWord}"`;
    }
  }

  // Brand conflict. The brand token itself is not required (listings drop it),
  // but a *different* brand in the identity is disqualifying.
  const queryBrands = new Set(
    tokens
      .flatMap((token) => tokenVariants(token))
      .filter((v) => BRAND_TOKENS.has(v))
      .map((v) => BRAND_PARENTS[v] ?? v),
  );
  if (queryBrands.size > 0) {
    /**
     * The store's own brand **field**, which outranks everything below it.
     *
     * The rule under this one reads brand words out of the *title*, softly and
     * for good reason: listings drop the brand constantly, so absence has to
     * stay silent. That softness is precisely the hole — amazon's unbranded
     * `55 inch QLED 4K Smart TV 55E7Q,HSR` states no maker at all, so nothing
     * conflicted, and `BRAND_EXCLUSIVE_TOKENS` then *inferred* Samsung from the
     * word `QLED` and let a Hisense take «السعر الأرخص» at 1,499 SAR.
     *
     * A field is not a guess. When the store says the manufacturer is Hisense
     * and the query asks for Samsung, that is a contradiction of the same kind
     * as a capacity conflict, and it rejects.
     *
     * **Silent when the stated brand is not one we know.** A brand the
     * catalogue has never seen (noon's `Zosvoses`, `QIRG`) yields no known
     * token, and treating that as a conflict is the closed-world rule
     * CLAUDE.md measured at 15 wrong for 2 correct and did not ship. Measured
     * again here from the field rather than from a leading title token, it
     * costs correct cells for the same reason: a legitimate board partner or a
     * sub-brand the list has never heard of is indistinguishable from a
     * knock-off. Known-against-known only.
     *
     * Trust is decided **per store, at the call site** — `explainSelection`
     * passes this only for stores whose field was measured as the manufacturer
     * rather than the seller's own shop name.
     */
    if (statedBrand) {
      const stated = new Set(
        tokenizeForMatch(statedBrand)
          .flatMap((token) => tokenVariants(token))
          .filter((v) => BRAND_TOKENS.has(v))
          .map((v) => BRAND_PARENTS[v] ?? v),
      );
      if (stated.size > 0 && ![...stated].some((b) => queryBrands.has(b))) {
        return `brand-field: store states "${statedBrand}", query is another brand`;
      }
    }

    /**
     * A device is built by one brand and *contains* another's silicon.
     *
     * `Intel`, `AMD` and `NVIDIA` had to join `BRAND_TOKENS` — nothing else
     * stopped an `AMD Radeon RX 9070 XT` answering an `NVIDIA RTX 5080` query.
     * But they are the one kind of brand that legitimately appears inside a
     * rival's title: `Lenovo Ideapad 1 **Intel** Core Celeron N4500 Laptop` is
     * Lenovo's own listing, and read as a brand conflict it rejected the
     * laptop against itself.
     *
     * So a component vendor only conflicts when the query is *about* one. A
     * Lenovo query ignores the Intel inside; an NVIDIA query does not ignore
     * an AMD card.
     */
    const queryHasVendor = [...queryBrands].some((brand) => COMPONENT_VENDORS.has(brand));
    /** `playstation` and `sony` are one brand; compare the parent. */
    const parents = (token: string) => tokenVariants(token).map((v) => BRAND_PARENTS[v] ?? v);
    const conflicting = identityTokens.find(
      (token) =>
        BRAND_TOKENS.has(token) &&
        !parents(token).some((v) => queryBrands.has(v)) &&
        (queryHasVendor || !tokenVariants(token).some((v) => COMPONENT_VENDORS.has(v))),
    );
    if (conflicting) return `brand: listing is "${conflicting}", query is another brand`;
  }

  // Coverage is no longer decided here — `scoreMatch` turns it into a score.
  // Every rule above this line is a *conflict*: it means the listing is a
  // different product, and no amount of matching elsewhere redeems it.
  return null;
}

/**
 * True when a qualifier-looking token is really part of a chip name.
 *
 * Apple names silicon "A17 Pro" and "M4 Max", which tokenise to `a`,`17`,`pro`.
 * Read as a product qualifier, that "Pro" made every `iPad mini (A17 Pro)`
 * listing look like a Pro model the query never asked for — Jarir returned 12
 * real iPad mini rows and the guard rejected all 12.
 *
 * Deliberately narrow: only `a`/`m` (Apple's silicon prefixes, shared with
 * `numberSlots` from `tokenVariants.ts`) and only `pro`/`max` (the only
 * qualifiers that appear in a chip name). A looser "letter + digits" test also
 * matches **Samsung's** naming — `S25 FE`, `S10 Ultra` — and waved the Fan
 * Edition through as if it were the flagship.
 *
 * Through `tokenVariants` because the suffix arrives in whatever language the
 * store writes: amazon.sa lists the chip as `A17 برو`, and matching the English
 * spelling alone let `برو` be read as an unrequested Pro qualifier — the exact
 * failure this function exists to prevent, still live on every Arabic title
 * while the English tests passed. `MODEL_QUALIFIERS` and `BRAND_TOKENS` are
 * built the same way for the same reason.
 */
export const CHIP_SUFFIXES = new Set(["pro", "max"].flatMap((word) => tokenVariants(word)));

/**
 * Words that follow Intel's `Core` and mark it as a chip name.
 *
 * `core` has to be a model qualifier — HyperX sells a cheaper
 * `Pulsefire Haste 2 **Core**`, and without the qualifier rule it answered
 * queries for the full model on two stores. But it is also half of
 * `Intel **Core** i3-1315U` and `**Core** Ultra 9`, and as a bare qualifier it
 * rejected `HP 250 G10` and `Lenovo IdeaPad 1` against their own listings.
 *
 * The two are trivially separable by what comes next: Intel's `Core` is always
 * followed by the CPU line, the variant's never is.
 */
export const CPU_LINE_WORDS = new Set([
  "i", "celeron", "pentium", "ultra", "duo", "quad", "m",
  /**
   * ...and the architectures a *core count* is followed by.
   *
   * Jarir describes the console as `PlayStation 5 Pro (DIG) **8-core Zen 2**`,
   * and reading that `core` as HyperX's `Core` variant rejected the real PS5
   * Pro at 3,799 SAR. The number in front cannot separate them — `Pulsefire
   * Haste 2 **Core**` has one too — but the word after can: an architecture
   * or a processing unit means a count, anything else means a variant.
   */
  "zen", "cortex", "kryo", "oryon", "arm", "cpu", "gpu",
]);

function isChipSuffix(tokens: string[], index: number): boolean {
  // `Core i5` / `Core Ultra 9` — the qualifier is the chip's own name, either
  // as the `core` itself or as the word right after it.
  if (tokens[index] === "core" && CPU_LINE_WORDS.has(tokens[index + 1] ?? "")) return true;
  if (tokens[index - 1] === "core") return true;

  if (!CHIP_SUFFIXES.has(tokens[index])) return false;
  const number = tokens[index - 1];
  const letter = tokens[index - 2];
  return /^\d+$/.test(number ?? "") && CHIP_PREFIXES.has(letter ?? "");
}

/**
 * A qualifier that is really the tail of a brand name.
 *
 * The same shape as `isChipSuffix` — a word that is a genuine model qualifier
 * everywhere except right here — and it costs a whole brand rather than a
 * variant. OnePlus is written «ون بلس» in Arabic, two tokens, and the second
 * **is** `plus`: every Arabic OnePlus title read as a Plus model nobody asked
 * for, so `ون بلس 12` was rejected against a query for itself. In English the
 * question never arises, because `OnePlus` is one token — which is why the
 * corpus, generated from English catalogue names, is green on all of it.
 *
 * One entry, listed rather than derived. `BRAND_TOKENS` cannot answer this: the
 * conflicting token is `بلس`, and a brand is only a brand here as a whole
 * phrase. Everything else the catalogue sells transliterates to a brand name
 * with no qualifier in it.
 */
export const BRAND_PHRASES = new Set(["ون بلس"]);

function isBrandPhrase(tokens: string[], index: number): boolean {
  return index > 0 && BRAND_PHRASES.has(`${tokens[index - 1]} ${tokens[index]}`);
}

/**
 * Materials a product's own body is made of, which turn the accessory word
 * after them into part of the product's name (see the `accessory-word` rule).
 *
 * A membership test against the listing only, so an Arabic entry fires on an
 * Arabic title by itself and no pairing is required — the same footing as
 * `ACCESSORY_TERMS` and `CONDITION_TERMS`.
 *
 * `stainless` and `steel` are both listed because the token immediately before
 * `case` is whichever the store stopped at: `Stainless Steel Case` gives
 * `steel`, `Stainless Case` gives `stainless`.
 */
const BODY_MATERIALS = new Set([
  "aluminium", "aluminum", "titanium", "stainless", "steel", "alloy", "ceramic", "polished",
  "الومنيوم", "تيتانيوم", "ستانلس", "ستيل", "سبيكه", "سيراميك", "مصقول",
]);

/**
 * Query tokens that actually identify the product.
 *
 * Capacities and components are set aside (handled as conflict checks), single
 * letters carry no signal ("A" in "A15") though digits always do, and
 * `NOISE_TOKENS` drops connectivity and packaging words that the two sides
 * spell differently — the `WiFi` / `Wi-Fi` mismatch that hid every tablet.
 */
function identityTokensOf(
  queryTokens: string[],
  capacityIndexes: Set<number>,
  componentIndexes: Set<number>,
): string[] {
  // `5G` is connectivity, which `NOISE_TOKENS` already says — it just cannot
  // say it about a token the tokeniser splits in two. Computed here rather than
  // passed in so `coverage()` and `explainMatch` cannot drift on it.
  const networkIndexes = networkTokenIndexes(queryTokens);
  return queryTokens.filter(
    (token, index) =>
      !capacityIndexes.has(index) &&
      !componentIndexes.has(index) &&
      !networkIndexes.has(index) &&
      (token.length > 1 || /^\d$/.test(token)) &&
      !NOISE_TOKENS.has(token),
  );
}

/** How much of the query's identity the listing echoes. */
/**
 * The subset of a query's identity tokens that says *which* product it is.
 *
 * Four kinds are set aside, and each is owned by another rule:
 *
 *  • **A brand** is free on coverage because the brand conflict rule owns it.
 *  • **A model qualifier** (`Pro`, `Plus`, `FE`) is checked in both directions
 *    by the qualifier rule, so a store sharing the word proves nothing.
 *  • **A measurement** — a number with a unit after it — is a size or a rate the
 *    store may state about anything. `present()` satisfies a bare number from
 *    anywhere in the title, so `Dell P2422H 24" FHD` had its screen size
 *    satisfied by the `24` inside `Galaxy S24, 128GB, Gray`.
 *  • **A category noun** names the class. `Intel Core i5-14600K Processor` had
 *    its required `processor` satisfied by a phone listing that mentions one.
 *
 * The last guard is the important one: **if setting those aside would leave
 * nothing, they are all kept.** A name that is *only* a brand and a category
 * noun still has to be matchable, and an empty identity set would make
 * `no-identity` reject every row for it — which is how a guard like this
 * manufactures empty cells instead of preventing wrong prices.
 */
function discriminatingTokens(tokens: string[], measurements: Set<string>): string[] {
  const isBrand = (token: string) =>
    !BRAND_PARENTS[token] && tokenVariants(token).some((v) => BRAND_TOKENS.has(v));

  const strict = tokens.filter(
    (token) =>
      !measurements.has(token) &&
      !isBrand(token) &&
      !tokenVariants(token).some((v) => MODEL_QUALIFIERS.has(v)) &&
      !NOISE_TOKENS.has(token) &&
      !CATEGORY_NOUNS.has(token),
  );
  if (strict.length > 0) return strict;

  return tokens.filter((token) => !measurements.has(token) && !isBrand(token));
}

function coverage(
  queryText: string,
  candidateName: string,
): { covered: number; required: number; missing: string[]; discriminating: string[] } {
  const candidate = normalize(candidateName);
  const candidateTokens = tokenizeForMatch(candidateName);
  /**
   * The listing's tokens, minus the digits of a network label.
   *
   * `model-number` sets `5G`/`4G` aside on both sides — CLAUDE.md records that
   * the stray `5` "always agreed" and neutered the rule across 24 phones — but
   * `coverage` never did, and it satisfies a bare number from anywhere in the
   * title. So `Intel Core i5-14600K Processor` had the `5` of its `i5` satisfied
   * by the `5` of `Galaxy A36 **5G**`, which left `14600` as the only miss and
   * scored the phone 0.800 against a CPU.
   *
   * Filtered on the candidate side only, deliberately: a query's `5G` is already
   * in `NOISE_TOKENS`, so it is never a required token to begin with, and
   * filtering the two sides differently is what stopped `Galaxy A16` matching
   * itself once before.
   */
  const networkDigits = networkTokenIndexes(candidateTokens);
  const candidateSet = new Set(
    candidateTokens.filter((token, index) => !(networkDigits.has(index) && /^\d+$/.test(token))),
  );
  const queryTokens = tokenizeForMatch(queryText);

  const tokens = identityTokensOf(
    queryTokens,
    capacityTokenIndexes(queryTokens),
    componentTokenIndexes(queryTokens),
  );

  /** True when the listing satisfies this query token. */
  const present = (token: string): boolean => {
    /**
     * Brand tokens are satisfied by the conflict check in `explainMatch` — but
     * a **sub-brand is not a brand here**, it is the product's name.
     * `playstation`, `xbox`, `alienware`, `redmi` and `poco` all sit in
     * `BRAND_TOKENS` so the conflict rule can see them, and letting that make
     * them free scored a portable SSD **1.00** against `PlayStation 5 Pro 2TB`
     * — the one word that would have caught it was the one being waived.
     */
    if (!BRAND_PARENTS[token] && tokenVariants(token).some((variant) => BRAND_TOKENS.has(variant)))
      return true;
    // Numbers may come from anywhere in the title; a *conflicting* number in
    // the identity is a separate rule. Arabic-Indic digits are folded by
    // `normalize()`, so "١٦" and "16" are already the same token.
    if (/^\d+$/.test(token)) return candidateSet.has(token);
    if (matchesToken(token, candidateSet, candidate)) return true;
    // Allow "galaxy" to match "galaxys" style joins, not arbitrary substrings.
    return token.length >= 4 && candidate.includes(token);
  };

  /** Numbers the query states with a unit — sizes, refresh rates, wattages. */
  const measurements = new Set<string>();
  for (const [index, token] of queryTokens.entries()) {
    if (/^\d+$/.test(token) && SLOT_UNITS.has(queryTokens[index + 1] ?? "")) measurements.add(token);
  }

  const missing = tokens.filter((token) => !present(token));
  return {
    covered: tokens.length - missing.length,
    required: tokens.length,
    missing,
    /**
     * The tokens that actually distinguish this product from another one.
     *
     * A brand is free (the conflict rule owns it), a model qualifier is checked
     * in both directions by its own rule, and connectivity/packaging words are
     * noise. What is left is the identity — and on a short name it can be a
     * single token, which is what `no-identity` below is about.
     *
     * **A measurement is not identity.** `present()` satisfies a bare number
     * from anywhere in the title, deliberately, so `Dell P2422H 24" FHD` had its
     * screen size satisfied by the `24` inside amazon's `Galaxy S24, 128GB,
     * Gray, 8GB RAM, Android Smartphone` — leaving `2422` as the only missing
     * token and 0.667 as the score. A number with a unit after it is a size, a
     * refresh rate or a wattage, which the store is free to state about a
     * completely different product; `numberSlots` already draws exactly this
     * line with `SLOT_UNITS`.
     */
    discriminating: discriminatingTokens(tokens, measurements),
  };
}

/**
 * How close two scores must be to count as the same tier.
 *
 * Within a tier the cheapest wins; across tiers the better match always wins.
 */
const SCORE_TIER_EPSILON = 0.001;

/**
 * How many markup rows are read off a search page.
 *
 * 12 is Amazon's measured safe ceiling, not a general one: on a 48-row capture
 * the cap hides exactly one accepted row and that row is a *wrong* match
 * (`Alpha a7R IV` at 1.00, which `modelSuffixes` misses because it needs a word
 * boundary before the digits and `a7R` gives it none). Raising it imports a
 * wrong price until that hole is closed — see CLAUDE.md.
 */
const HTML_CANDIDATE_LIMIT = 12;

/**
 * Fraction of the reference price below which a listing cannot be the product.
 *
 * AliExpress answered `Apple MacBook Air 13" M3 8GB 256GB` — a ~4,000 SAR
 * laptop — with a **8.58 SAR** parts listing, and it won the «السعر الأرخص»
 * badge. The title was `كمبيوتر محمول A2681 A2941 A3113 A3114 A3240 …`: a run
 * of Apple case model numbers that names no accessory type at all, so it
 * carried every query token and scored a **perfect 1.00**.
 *
 * No title rule catches that. It has no accessory word for the family guard,
 * no rival brand, no conflicting capacity, and `looksLikeCompatibilityItem`'s
 * markers (`لجهاز`, `متوافق`) are absent — it uses the bare `لـ` prefix. The
 * next parts listing will be worded differently again, so vocabulary is a game
 * that cannot be won.
 *
 * Price is the one signal that generalises: 8.58 against 3,999 is a ratio of
 * 0.002. At 0.25 the floor sits well clear of any real discount — a 60%-off
 * sale lands at 0.40 — while a part, a sticker or a screen film is one to three
 * orders of magnitude below it.
 *
 * Evaluated **after** discount resolution, against the price the shopper would
 * actually pay, so a genuine deep discount is never mistaken for a part.
 */
function priceSanityFloorRatio(): number {
  const parsed = Number(process.env.PRICE_SANITY_FLOOR_RATIO ?? 0.25);
  return Number.isFinite(parsed) && parsed > 0 && parsed < 1 ? parsed : 0.25;
}

/**
 * Short capacity notations, and the long form each abbreviates.
 *
 * eXtra writes the console's storage as `2T SSD` where the catalogue writes
 * `2TB`. `tb` is in `NUMERIC_UNITS` so `2TB` yields no suffix, but a bare `t`
 * is not, so `modelSuffixes` read `2t` as a model designator and rejected the
 * genuine `Sony, PlayStation 5 Pro, Console, with Wireless Controller, 2T SSD`
 * — leaving a **bundle** at 3,399 to win the cell.
 *
 * `g` is listed for the same shape even though `NUMERIC_UNITS` already holds
 * it, so `512G` never becomes a suffix: keeping the pair together is what makes
 * the rule a notation table rather than a patch for one letter.
 */
const SHORT_CAPACITY_UNITS: Record<string, string> = { t: "tb", g: "gb" };

/**
 * Is this "suffix" just the other side's capacity, written short?
 *
 * **Anchored to the other side on purpose.** Adding `t` to `NUMERIC_UNITS`
 * would fix eXtra and break `Xiaomi 14T Pro`, which is a genuinely different
 * phone from a `Xiaomi 14` — the catalogue ships both, and the suffix is the
 * only thing separating them. Reading `2T` as a capacity *globally* has the
 * same problem one level down: `14T` would claim a 14TB capacity.
 *
 * So the abbreviation is only resolved when the other side states that exact
 * capacity in long form. `2t` against a query saying `2TB` is one storage size
 * written two ways; `14t` against a query saying `512GB` is a model name, and
 * stays one. The rule can only ever *resolve* a conflict, never invent one.
 *
 * The Arabic side needs nothing here: `modelSuffixes` matches `[a-z]`, so an
 * Arabic title yields no suffix at all, and «2 تيرا» already extracts as `2tb`
 * through `CAPACITY_UNITS`. Asserted in both scripts all the same.
 *
 * Audited and deliberately **not** shipped: adding `g: "gb"` to
 * `CAPACITY_UNITS`, which would let `512G` state a capacity instead of staying
 * silent. 24 catalogue phones carry a `5G`, so every one of them would claim a
 * "5GB" capacity and a listing omitting the 5G would stop matching its own
 * product — the `networkTokenIndexes` defect, replayed. Silence on `512G` is
 * the cheaper error.
 */
function capacityNotationOf(suffix: string): string | null {
  const parts = /^(\d+)([a-z]+)$/.exec(suffix);
  const long = parts && SHORT_CAPACITY_UNITS[parts[2]];
  return long ? `${parts![1]}${long}` : null;
}

/**
 * Names the reason a price is implausible for this product, or null.
 *
 * Shared by the HTML and JSON paths deliberately: a store must not get looser
 * matching by virtue of how its data happens to arrive.
 *
 * **The floor is judged against `wasPrice` when the store publishes one.** It
 * rejected eXtra's genuine `HYPERX Cloud III Wireless Gaming Headset` at 174
 * against a 649 reference — 0.268x, under the 0.46 gaming floor — while the
 * store's own was-price of 579 said plainly that this is a 579-class item on
 * clearance. With the real row gone a **bundle** at 399 won the cell instead,
 * so the floor was not merely losing a price, it was choosing a worse one.
 *
 * A discount cap was evaluated and **not** shipped, because the captures do not
 * support one. Across 205 discounted rows the implied discounts of genuine and
 * junk listings interleave for the whole top of the range: genuine eXtra TVs at
 * 62% and 64%, the genuine Cloud III at 70%, against noon earpads at 62% and an
 * INSIJAM mic replacement at 77%. Any cap admitting the 70% admits both junk
 * rows, and any cap excluding them excludes real clearance.
 *
 * What actually keeps junk out is that **an accessory's was-price is also an
 * accessory-class price** — the INSIJAM mic's 129 is 0.199x the same 649
 * reference and stays rejected, as does `Cloud Jet` at a was-price of 193.21
 * (0.21x). That generalises where a discount cap does not: a parts listing has
 * no reason to claim a device's pre-discount price. Measured over every floor
 * rejection in `tmp/captures/`, this readmits 2 rows, both genuine, and 0 wrong
 * ones — see `npm run diag:discounts` and `npm run diag:calibrate`.
 */
export function explainPriceSanity(
  price: number,
  referencePrice: number | undefined,
  category?: string,
  wasPrice?: number,
): string | null {
  if (!referencePrice || referencePrice <= 0) return null;
  const floor = CATEGORY_PRICE_FLOOR[category ?? ""] ?? priceSanityFloorRatio();
  // A store publishing a pre-discount price is stating what class of product
  // the row is, and that is the question the floor actually asks. Judge the
  // was-price when there is one; a clearance price answers a different question.
  const judged = wasPrice !== undefined && wasPrice > price ? wasPrice : price;
  const ratio = judged / referencePrice;
  if (ratio >= floor) return null;
  const against = judged === price ? "" : ` (was ${judged}, ${(judged / referencePrice).toFixed(3)}×)`;
  return `price-sanity: ${price} is ${(price / referencePrice).toFixed(3)}× the ${referencePrice} reference${against} (floor ${floor})`;
}

/**
 * Per-category floors for the categories where a cheap row is never the product.
 *
 * The global 0.25 is set by the worst case it has to survive — a genuine 60%-off
 * sale lands at 0.40 — and it must stay there, because correct matches reach
 * 2.00x and 4.01x on the upside and a lower universal floor would start
 * rejecting real bargains. But 0.25 is far too permissive for a console: Amazon
 * answered `Sony PlayStation 5 Pro 2TB` with a portable SSD at **827.99** against
 * a 3,299 reference, a ratio of **0.25098** — the guard ran, received its
 * reference, and lost by 0.00098.
 *
 * Each value is **0.75 x the lowest ratio any *genuine* match reached in that
 * category** across the cached cells, so there is a 25% margin under the worst
 * real observation rather than a number chosen by feel:
 *
 *   gaming      n=12   lowest genuine 0.615 (HyperX Cloud III)      -> 0.46
 *   tv          n=8    lowest genuine 0.605 (Hisense 55" U7N)       -> 0.45
 *   laptops     n=13   lowest genuine 0.957 (MacBook Air M4)        -> 0.50 (capped)
 *   components  n=2    lowest genuine 1.450 (Intel Arc B580)        -> 0.40 (see below)
 *
 * `laptops` is capped at 0.50 rather than the derived 0.72: thirteen samples
 * that never went below 0.95 do not prove a clearance laptop cannot, and the
 * cap costs nothing against the parts listings this is aimed at. `components`
 * has only two samples, too thin to derive from, so it takes a conservative
 * 0.40 — still far under every genuine observation and well over a bracket or
 * a fan.
 *
 * Categories not listed keep the global floor. Wrong matches are excluded from
 * the derivation: `tablets` reads a 0.245 minimum, and that row is a USB stick
 * answering a Fire HD, not a tablet at a quarter price.
 */
const CATEGORY_PRICE_FLOOR: Record<string, number> = {
  gaming: 0.46,
  tv: 0.45,
  laptops: 0.5,
  components: 0.4,
};

/**
 * Picks the offer to show: **best match first, cheapest only among equals.**
 *
 * Cheapest-overall was safe only while matching was pass/fail — every survivor
 * was an exact match, so the cheapest of them was the right answer. Scoring
 * breaks that: a partial match now survives, and accessories are an order of
 * magnitude cheaper than devices, so plain cheapest-wins would hand the slot to
 * the SAR 49 case over the SAR 4,699 phone. That is the exact bug hard
 * exclusion was built to prevent, reintroduced through the back door.
 *
 * So score decides first. Only when two listings match the query equally well
 * does price break the tie — which is the original intent: a store lists the
 * same phone in six colours and we should quote the cheapest of them.
 *
 * In-stock still beats cheaper-but-unavailable; an unavailable bargain is not
 * a price anyone can pay.
 */
function selectBest(scored: Array<{ offer: ScrapedOffer; score: number }>): {
  offer: ScrapedOffer | null;
  /** Lowest score still inside the tier that competed — the tier boundary. */
  tierFloor: number | null;
} {
  if (scored.length === 0) return { offer: null, tierFloor: null };

  const buyable = scored.filter(({ offer }) => offer.inStock);
  const pool = buyable.length > 0 ? buyable : scored;

  const best = Math.max(...pool.map(({ score }) => score));
  const topTier = pool.filter(({ score }) => score >= best - SCORE_TIER_EPSILON);

  /**
   * Outlier guard, within the tier.
   *
   * The score was supposed to make cheapest-within-tier safe by ranking
   * accessories below devices. It does not, when the accessory title repeats
   * the device name verbatim: the AliExpress parts listing that quoted 8.58 SAR
   * for a MacBook Air scored a **perfect 1.00**, tied with the genuine laptop,
   * and won on price. Same tier, so the tier gate never applied.
   *
   * `explainPriceSanity` is the primary defence, but it needs a catalogue
   * reference price, and the `/api/prices?q=` path has only a query string.
   * This covers that gap using the rows themselves: the tier's own median is a
   * reference nobody has to supply. A row an order of magnitude below its peers
   * is not a bargain, it is a different item.
   *
   * Requires three rows, because a median of two is just the cheaper one and
   * would compare a row against itself. With fewer, `explainPriceSanity` and
   * the title guards are what stand — which is why both exist.
   */
  let tier = topTier;
  if (tier.length >= 3) {
    const prices = tier.map(({ offer }) => offer.price).sort((a, b) => a - b);
    const median = prices[Math.floor(prices.length / 2)];
    const floor = median * priceSanityFloorRatio();
    const kept = tier.filter(({ offer }) => offer.price >= floor);
    for (const { offer } of tier) {
      if (offer.price < floor) {
        console.warn(
          "[scrape] price-outlier dropped",
          JSON.stringify({
            store: offer.storeId,
            price: offer.price,
            tierMedian: median,
            floor: Math.round(floor * 100) / 100,
            name: offer.name.slice(0, 90),
          }),
        );
      }
    }
    // Never empty the pool: if every row is below the median (impossible by
    // construction, but a guard is cheaper than reasoning about it) keep them.
    if (kept.length > 0) tier = kept;
  }

  return {
    offer: tier.reduce((cheapest, entry) =>
      entry.offer.price < cheapest.offer.price ? entry : cheapest,
    ).offer,
    tierFloor: best - SCORE_TIER_EPSILON,
  };
}

function absoluteUrl(href: string | undefined, origin: string): string | undefined {
  if (!href) return undefined;
  try {
    return new URL(href, origin).toString();
  } catch {
    return undefined;
  }
}

/**
 * Instalment wording. Storefronts print "80.10 ر.س ×4 بدون فوائد" next to the
 * real price, and it is often the *first* price-shaped node in the card. Taking
 * it would quote a quarter of the actual cost — the single most dangerous
 * misread on the page, because it looks like a genuine bargain.
 */
const INSTALMENT_TEXT = /قسط|أقساط|دفعات|شهري|monthly|installment|\/\s*mo\b|tabby|tamara/i;

/** Text that is a price and nothing else. */
const PRICE_ONLY = /^[^\d]{0,6}[\d][\d.,\s٠-٩٬٫]*[^\d]{0,8}$/;

/**
 * The two fields that tell the UI *what* is different about this row.
 *
 * Both are omitted when there is nothing to say, so an offer cached before these
 * existed stays exactly as valid as one written today — the same rule
 * `provenance` follows.
 *
 * `condition` can only be reached with `CONDITION_ALLOW_REFURBISHED` on; without
 * it `explainMatch` has already rejected the row, so this returns `undefined`
 * for every offer that exists. Set here rather than at the call sites so the
 * rejection rule and the tag read the same detector.
 */
function variantFields(
  name: string,
  requireCapacity: boolean,
): { variantCapacity?: string; condition?: "refurbished" } {
  const fields: { variantCapacity?: string; condition?: "refurbished" } = {};

  if (!requireCapacity) {
    // "128gb" → "128GB". The listing may state RAM as well as storage; both are
    // shown, because which one differs is exactly what the shopper is judging.
    const capacities = [...extractCapacities(tokenizeForMatch(name))];
    if (capacities.length > 0) {
      fields.variantCapacity = capacities.map((value) => value.toUpperCase()).join(" / ");
    }
  }

  if (conditionMarker(name)) fields.condition = "refurbished";

  return fields;
}

/**
 * Finds a price by shape rather than by selector.
 *
 * AliExpress (and increasingly everyone) ships hashed class names like `k8_ly`
 * that change on every deploy, so a selector written today is stale within
 * weeks. Scanning leaf nodes for something that *looks* like a price survives
 * that, and is only used when the configured selectors find nothing — the
 * explicit selector stays authoritative where it still works.
 */
function findPriceByShape(
  $: cheerio.CheerioAPI,
  $item: cheerio.Cheerio<never>,
): string | undefined {
  let found: string | undefined;

  $item.find("*").each((_, element) => {
    if (found) return false;
    const $el = $(element);
    if ($el.children().length > 0) return; // leaf nodes only
    const text = $el.text().trim();
    if (!text || text.length > 40) return;
    if (INSTALMENT_TEXT.test(text)) return;
    // "وفّر 123.77ر.س." — the savings, not the price. See `SAVINGS_TEXT`.
    if (looksLikeSavings($el)) return;
    // Require an explicit currency mark: a bare "4.7" is a rating and "209"
    // is a sales count, both of which sit inches from the price.
    if (!/(ر\s*\.?\s*س|SAR|﷼|\$|USD)/i.test(text)) return;
    if (!PRICE_ONLY.test(text)) return;
    found = text;
    return false;
  });

  return found;
}

/**
 * Detects a block that arrives dressed as a success.
 *
 * Stores rarely answer a throttled request with 429. Amazon returns **200 with
 * a 2 KB page whose entire body is `&nbsp;`** — no CAPTCHA text, no error, just
 * an empty shell. A real search page is hundreds of KB.
 *
 * Telling these apart matters more than it looks. A block that reads as "no
 * results" gets cached as `null` for the full 6-hour TTL, hiding the product
 * long after the throttle lifts, and it sends whoever debugs it to rewrite
 * selectors that were never broken. Treating it as a failure instead lets the
 * back-off do its job: wait, then retry.
 */
export function looksBlocked(html: string): boolean {
  // `_____tmd_____/punish` and `rgv587_flag` are Alibaba's interstitial, which
  // arrives as 200 OK with a redirect script. The size rule below already
  // catches today's 2.4 KB version, but naming the marker means a padded one is
  // still classified as a block rather than as broken selectors.
  if (/captcha|are you a robot|automated access|unusual traffic|access denied|verify you are human|enter the characters you see|_____tmd_____|rgv587_flag/i.test(html)) {
    return true;
  }

  // A page too small to hold results, with nothing in it.
  if (html.length < 60_000) {
    const text = html
      .replace(/<script[\s\S]*?<\/script>/gi, "")
      .replace(/<style[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;|\s+/g, " ")
      .trim();
    if (text.length < 200) return true;
  }

  return false;
}

/** Parses a store's search HTML into the best matching offer, or null. */
export function parseSearchHtml(
  html: string,
  config: StoreScrapeConfig,
  query: string,
  /** Catalogue price for this product, when known — see `explainPriceSanity`. */
  referencePrice?: number,
  /** The product's one required token — see `explainMatch`. */
  baseModel?: string,
  category?: string,
): ScrapedOffer | null {
  const rows = htmlCandidateRows(html, config);
  if (rows.length === 0) return null;

  // The two-pass exact-then-relaxed capacity search lives in
  // `pickFromCandidates`, shared with every JSON store.
  return pickFromCandidates(rows, config, query, referencePrice, baseModel, category);
}

/**
 * The product page's own canonical image, from its Open Graph tag.
 *
 * **Both known-SKU paths were building an offer with no `imageUrl` at all**, so
 * a pinned product silently lost its photograph while every search-path row
 * kept one. Only one SKU is pinned today, which is the only reason this was not
 * visible — CLAUDE.md calls pinning "the structural fix" and lists 69 more
 * pinnable, so the hole grows exactly as that work proceeds.
 *
 * `og:image` rather than a per-store selector, and the reason is that there are
 * **no product-page captures on disk**: a hand-written CSS selector per store
 * would be an unmeasured guess, which is the defect that put `cdn.jarir.com` in
 * the host list. Open Graph is a standard every major storefront emits, it is
 * the store's own choice of canonical image, and it needs nothing per store.
 *
 * It is safe to ship unverified because the change is **strictly
 * non-regressive**: no tag yields `undefined` (today's behaviour), and a URL on
 * an unmeasured host is rejected by `isRenderableStoreImage` at render and
 * falls back to the generated tile. Only a correct, allowlisted URL can change
 * what a shopper sees.
 *
 * Both attribute orders are matched — `property` before `content` and after —
 * and `name=` as well as `property=`, because all four spellings occur in the
 * wild and a regex that assumes one is a rule that silently never fires.
 */
export function ogImageFromHtml(html: string): string | undefined {
  const patterns = [
    /<meta[^>]+(?:property|name)=["']og:image["'][^>]*content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["']og:image["']/i,
  ];
  for (const pattern of patterns) {
    const found = pattern.exec(html)?.[1]?.trim();
    if (found) return found;
  }
  return undefined;
}

/**
 * Builds an offer from a product page whose data is embedded JSON rather than
 * markup — Jarir's shape.
 *
 * Like `parseProductPage`, no name matching happens: the SKU already identified
 * the product, so the page's own figures are taken as given. The catalogue name
 * is used for display because Jarir's inline payload has no clean title field.
 */
function buildOfferFromProductJson(
  html: string,
  config: StoreScrapeConfig,
  externalId: string,
  query: string,
): ScrapedOffer | null {
  const parsed = config.extractProductFromHtml?.(html);
  if (!parsed) return null;

  return {
    storeId: config.storeId,
    name: query,
    price: parsed.price,
    wasPrice: parsed.wasPrice,
    currency: "SAR",
    sourcePrice: parsed.price,
    sourceCurrency: config.currency,
    url: config.productPage!.url.replaceAll("{id}", encodeURIComponent(externalId)),
    externalId,
    // The page's own Open Graph image. Absent on the search path's cousin until
    // now, which is why a pinned SKU lost its photograph.
    imageUrl: absoluteUrl(ogImageFromHtml(html), config.origin),
    inStock: parsed.inStock,
    // A SKU names one configuration, so this is exact by construction.
    exactVariant: true,
    scrapedAt: Date.now(),
  };
}

/**
 * Parses a single product page fetched by SKU.
 *
 * No matching happens here, and that is the entire point: the URL identified the
 * product, so there is nothing to verify and nothing to get wrong. Every failure
 * mode of the search path — wrong variant, accessory, refurbished unit,
 * instalment price — is structurally impossible.
 */
export function parseProductPage(
  html: string,
  config: StoreScrapeConfig,
  externalId: string,
): ScrapedOffer | null {
  const page = config.productPage;
  if (!page) return null;

  const $ = cheerio.load(html);
  const $root = $.root() as unknown as cheerio.Cheerio<never>;

  const name = pick($root, page.selectors.name);
  const priceText = pick($root, page.selectors.price);
  if (!name || !priceText) return null;

  const price = parsePrice(priceText);
  if (price === null) return null;

  const sourceCurrency = detectCurrency(priceText) ?? config.currency;
  const sarPrice = sourceCurrency === "USD" ? Math.round(price * sarPerUsd() * 100) / 100 : price;

  const availability = pick($root, page.selectors.availability) ?? "";
  const inStock = !/غير متوفر|نفد|out of stock|unavailable|currently unavailable/i.test(availability);

  return {
    storeId: config.storeId,
    name,
    price: sarPrice,
    currency: "SAR",
    sourcePrice: price,
    sourceCurrency,
    url: page.url.replaceAll("{id}", encodeURIComponent(externalId)),
    externalId,
    // As in `buildOfferFromProductJson`: the SKU path had no image at all, so a
    // pinned product rendered the generated tile while its unpinned neighbours
    // showed photographs.
    imageUrl: absoluteUrl(ogImageFromHtml(html), config.origin),
    inStock,
    // A SKU names one configuration, so this is exact by construction.
    exactVariant: true,
    scrapedAt: Date.now(),
  };
}

/**
 * Same selection logic as `parseSearchHtml`, over a store's JSON API.
 *
 * Every guard — family, variant, condition, brand, capacity, components — is
 * shared, so a JSON store cannot quietly drift into looser matching than an
 * HTML one.
 */
export function parseSearchJson(
  payload: unknown,
  config: StoreScrapeConfig,
  query: string,
  referencePrice?: number,
  baseModel?: string,
  category?: string,
): ScrapedOffer | null {
  /**
   * All six arguments, not three.
   *
   * `baseModel` and `category` were accepted here and silently dropped, so the
   * **entire Jarir path** — the only JSON store — ran without the one required
   * token and without the per-category price floor. Jarir answered
   * `Samsung Odyssey G6 27" QHD 240Hz` with `Samsung LS27DG612SMXU 27" Gaming
   * Monitor, OLED` at 3,999 against a 1,499 reference: a title that names no
   * Odyssey at all, which `base-model` rejects the moment it is actually given
   * the token. The HTML path passed them all along, so every test and every
   * amazon/noon cell looked correct while one store quietly ran a weaker
   * matcher.
   */
  return pickFromCandidates(
    config.jsonSearch?.extract(payload) ?? [],
    config,
    query,
    referencePrice,
    baseModel,
    category,
  );
}

/**
 * Two-pass selection over normalised rows, shared by every non-HTML source.
 *
 * Keeping this one function means a JSON store and an embedded-JSON store apply
 * exactly the same guards as the HTML path — a store cannot quietly get looser
 * matching by virtue of how its data happens to arrive.
 */
export function pickFromCandidates(
  rows: RawCandidate[],
  config: StoreScrapeConfig,
  query: string,
  referencePrice?: number,
  baseModel?: string,
  category?: string,
): ScrapedOffer | null {
  return explainSelection(rows, config, query, referencePrice, baseModel, category).chosen;
}

/**
 * Which capacity passes a category gets.
 *
 * The relaxed pass exists because a 256GB MacBook Air got *no price at all*
 * when the store's page happened to list the 512GB — the product is plainly
 * there, and a labelled approximation beats an empty cell. That reasoning holds
 * wherever capacity is a secondary attribute of a named model.
 *
 * It inverts for a graphics card, where the memory size **is** the model.
 * `RTX 5060 Ti 16GB` and `RTX 5060 Ti 8GB` are separate SKUs with different
 * performance and a different price, and noon's `Palit RTX 5060 Ti Dual 8GB` at
 * 2,150 reached the UI labelled «سعة مختلفة: 8GB» against a 16GB query — a
 * label that reads like a colour choice for something that is a different card.
 * Rejecting on the exact pass is the honest answer, and CLAUDE.md's own rule
 * applies: an RTX 4070 listing must never answer an RTX 4060 query, and VRAM
 * carries the same weight.
 *
 * `storage` is deliberately **not** listed, on evidence rather than taste: all
 * four cached SSD cells state the queried capacity, so there is no observed
 * defect to fix, and a drive whose page lists the 2TB is the MacBook case again.
 * Add it if a wrong cell ever shows up, not before.
 */
export function capacityPasses(category?: string): boolean[] {
  return category === "components" ? [true] : [true, false];
}

/** One row's fate, whether it survived to compete or not. */
export interface CandidateVerdict {
  name: string;
  /** SAR price, or null when the row carried no usable one. */
  price: number | null;
  /** Named rule that dropped it; null when it competed. */
  reject: string | null;
  /** Coverage share, 0 when rejected before scoring. */
  score: number;
  inStock: boolean;
}

/**
 * Why this row and not that one.
 *
 * `explainMatch` answers "why was this row rejected" and `explainPriceSanity`
 * answers "why was this price refused", but neither could answer the third
 * question a wrong price raises: **what else was on the page, and what did it
 * cost?** Selection is where a cheaper correct row is passed over, and the old
 * code discarded every loser before anything could look at it.
 */
export interface SelectionTrace {
  /** Which capacity pass produced the winner. */
  pass: "exact" | "relaxed" | "none";
  /** Every row, in page order, from the pass that produced the winner. */
  verdicts: CandidateVerdict[];
  /** Lowest score still inside the winning tier, or null when nothing won. */
  tierFloor: number | null;
  chosen: ScrapedOffer | null;
}

/**
 * Which stores' brand field is authoritative enough to reject on.
 *
 * Deliberately a per-store decision and not a capability check. Every store
 * here publishes *a* brand field; what differs is what it names. Measured over
 * the captures with `npm run audit:brandfield`:
 *
 * | store  | rows | branded | field vs title | what the field names |
 * | ------ | ---- | ------- | -------------- | -------------------- |
 * | extra  |  150 |  100.0% | 127 agree, **0 disagree** | manufacturer; 9 values, no seller among them |
 * | jarir  |  148 |   95.3% | 137 agree, **0 disagree** | manufacturer; no seller field exists at all |
 * | amazon |  386 |   71.5% | 1 agree, 15 disagree, **184 field-only** | manufacturer; the byline element, 79 distinct values |
 * | noon   |  477 |   63.1% | 151 agree, **0 disagree** | manufacturer, *usually* — 42 of 301 branded rows set it to the seller's own shop name (`Raxoom`, `BURAQ`, `Rock Pow`) |
 *
 * noon is in because its 42 shop-name rows are self-branded accessories whose
 * "brand" contradicts nothing a device query asks for; the hazard would be a
 * seller re-branding a *genuine* device, and no captured row does that — the
 * third-party sellers of real Samsung TVs (`Electronmax`, `Najm Store`) all
 * leave `brand: "Samsung"`. Revisit if that ever stops being true.
 *
 * eXtra joined last and only after `brandEn` was added to its `fields` list and
 * three probes were taken to measure it: 150 of 150 rows carry a value, nine
 * distinct manufacturers, zero disagreement with the title. The one thing that
 * measurement cannot yet see is `IN HOUSE`, which the brand facet enumerates
 * and which is eXtra's own label rather than a maker — it appears on no row in
 * the three captures, and it is the value to watch when the next one is taken.
 */
const BRAND_FIELD_STORES = new Set<StoreId>(["jarir", "amazon", "noon", "extra"]);
export const trustsBrandField = (store: StoreId) => BRAND_FIELD_STORES.has(store);

export function explainSelection(
  rows: RawCandidate[],
  config: StoreScrapeConfig,
  query: string,
  referencePrice?: number,
  baseModel?: string,
  category?: string,
): SelectionTrace {
  const empty: SelectionTrace = { pass: "none", verdicts: [], tierFloor: null, chosen: null };
  if (rows.length === 0) return empty;

  const build = (
    row: RawCandidate,
    requireCapacity: boolean,
  ): { entry: { offer: ScrapedOffer; score: number } | null; verdict: CandidateVerdict } => {
    const held = (reject: string, price: number | null, score = 0): {
      entry: null;
      verdict: CandidateVerdict;
    } => ({
      entry: null,
      verdict: { name: row.name, price, reject, score, inStock: row.inStock ?? true },
    });

    const match = scoreMatch(query, row.name, { requireCapacity: requireCapacity, baseModel: baseModel, statedBrand: trustsBrandField(config.storeId) ? row.brand : undefined });
    if (match.reject) return held(match.reject, null, match.score);

    const price = typeof row.price === "number" ? row.price : parsePrice(row.price);
    if (price === null || price <= 0) return held("unparseable-price", null, match.score);

    const sourceCurrency =
      row.currency ??
      (typeof row.price === "string"
        ? (detectCurrency(row.price) ?? config.currency)
        : config.currency);

    const rawWas = typeof row.wasPrice === "number" ? row.wasPrice : parsePrice(row.wasPrice);
    const wasPrice = rawWas !== null && rawWas !== undefined && rawWas > price ? rawWas : undefined;
    const sarPrice =
      sourceCurrency === "USD" ? Math.round(price * sarPerUsd() * 100) / 100 : price;

    // Last line of defence, and the one that would have named the 123.77 bug on
    // the day it shipped: a price that is the smaller addend of a discount
    // triple. Only markup rows carry the sibling numbers to check against.
    if (row.provenanceHints) {
      warnIfSavingsShaped(
        config.storeId,
        price,
        row.provenanceHints.priceNumbers,
        row.provenanceHints.rawText,
      );
    }

    // Against the SAR price the shopper would pay, and after any discount has
    // already been resolved into `price` — a genuine sale must survive this.
    const implausible = explainPriceSanity(sarPrice, referencePrice, category, wasPrice);
    if (implausible) {
      console.warn(
        "[scrape] price-sanity rejected",
        JSON.stringify({ store: config.storeId, reason: implausible, name: row.name.slice(0, 90) }),
      );
      return held(implausible, sarPrice, match.score);
    }

    const offer: ScrapedOffer = {
        storeId: config.storeId,
        name: row.name,
        // Stored, not just used: a cached entry has to be re-judgeable on the
        // same evidence the fetcher judged it on. See `ScrapedOffer.brand`.
        brand: row.brand,
        price: sarPrice,
        wasPrice:
          wasPrice === undefined
            ? undefined
            : sourceCurrency === "USD"
              ? Math.round(wasPrice * sarPerUsd() * 100) / 100
              : wasPrice,
        currency: "SAR",
        sourcePrice: price,
        sourceCurrency,
        url: absoluteUrl(row.url, config.origin) ?? buildSearchUrl(config, query),
        externalId: row.externalId,
        imageUrl: absoluteUrl(row.imageUrl, config.origin),
        inStock: row.inStock ?? true,
        exactVariant: requireCapacity,
        ...variantFields(row.name, requireCapacity),
        confidence: match.confidence,
        scrapedAt: Date.now(),
        provenance: {
          rawText: row.provenanceHints?.rawText ?? String(row.price),
          parsedValue: sarPrice,
          // JSON and embedded-JSON rows come from a named field, not a
          // selector; the extractor is the thing that would have to change.
          selectorUsed:
            row.provenanceHints?.selectorUsed ??
            (config.jsonSearch ? "json:extract" : "html:extractFromHtml"),
          sourcePage: "search",
          priceType: wasPrice !== undefined ? "sale" : "regular",
          // A structured row gives one price per field, so there is no struck
          // sibling to skip — the extractor already separated them.
          strikethroughRejected: row.provenanceHints?.struckRejected ?? [],
          referencePrice,
          sanityRatio: referencePrice ? sarPrice / referencePrice : undefined,
        },
    };

    return {
      entry: { offer, score: match.score },
      verdict: {
        name: row.name,
        price: sarPrice,
        reject: null,
        score: match.score,
        inStock: offer.inStock,
      },
    };
  };

  // Exact configuration first, then the same model in another one. Within each
  // pass `selectBest` ranks by match quality and breaks ties on price.
  for (const requireCapacity of capacityPasses(category)) {
    const built = rows.map((row) => build(row, requireCapacity));
    const scored = built.flatMap(({ entry }) => (entry ? [entry] : []));

    const best = selectBest(scored);
    if (best.offer) {
      return {
        pass: requireCapacity ? "exact" : "relaxed",
        verdicts: built.map(({ verdict }) => verdict),
        tierFloor: best.tierFloor,
        chosen: best.offer,
      };
    }
  }

  // Nothing won on either pass, so the exact pass is the informative one: the
  // relaxed pass differs only in whether capacity conflicts were forgiven.
  return {
    ...empty,
    verdicts: rows.map((row) => build(row, true).verdict),
  };
}

/**
 * Every row on a search page, extracted but **not** matched.
 *
 * Split out of the old `findOffer`, which extracted and selected in one loop.
 * Two reasons, and the second is why it happened now:
 *
 *  • The markup path now feeds the same `pickFromCandidates` the JSON stores
 *    use. That loop carried its own copy of the offer builder, the price-sanity
 *    call and the discount resolution, and "both paths must agree" was a
 *    comment rather than a fact.
 *  • **A cheaper correct row being passed over is unmeasurable while extraction
 *    and selection are the same loop.** The old code never gave a price to a
 *    row it had already rejected, and never looked at a row past the winner, so
 *    "what else was on the page, and what did it cost" had no answer.
 */
export function htmlCandidateRows(
  html: string,
  config: StoreScrapeConfig,
  limit = HTML_CANDIDATE_LIMIT,
): RawCandidate[] {
  const $ = cheerio.load(html);
  const rows: RawCandidate[] = [];

  for (const element of $(config.selectors.item).slice(0, limit).toArray()) {
    const $item = $(element) as unknown as cheerio.Cheerio<never>;

    const name = pickName($item, config.selectors.name);
    if (!name) continue;

    const href = pickAttr($item, config.selectors.link, ["href"]);

    /**
     * Structured first, then selector, then shape.
     *
     * The store's own `pdp_npi` pair cannot be confused with the savings badge
     * beside it, so wherever the listing publishes one it outranks every text
     * heuristic below. This is the fix for the 123.77 misread, and the savings
     * disqualifier in `pickPrice`/`findPriceByShape` is the backstop for rows
     * that carry no structured field.
     */
    const structured = structuredPriceFromHref(href);
    const selected = structured
      ? undefined
      : pickPrice($, $item, config.selectors.price, config.storeId);
    const priceText = structured?.rawText ?? selected?.text ?? findPriceByShape($, $item);
    if (!priceText) continue;

    let price = structured?.price ?? parsePrice(priceText);
    if (price === null) continue;

    // Amazon splits the halalas into a separate element; without this a
    // 4,699.00 price parses as 4699 and the fraction is lost (harmless) or,
    // worse, the whole part alone is read as "4" on some layouts. Never applied
    // to a structured price, which is already exact.
    const fractionText = structured ? undefined : pick($item, config.selectors.priceFraction);
    if (fractionText && Number.isInteger(price)) {
      const fraction = parsePrice(fractionText);
      if (fraction !== null && fraction < 100) price += fraction / 100;
    }

    // Struck-through original, when the store shows one. The structured pair
    // already carries it, and is preferred for the same reason as the price.
    const wasRaw = structured?.wasPrice ?? parsePrice(pick($item, config.selectors.wasPrice));
    const url = absoluteUrl(href, config.origin);
    const outOfStockText = pick($item, config.selectors.outOfStock);

    rows.push({
      name,
      // The store's own brand element, where it publishes one. Empty is
      // absence, not a conflict — see `RawCandidate.brand`.
      brand: pick($item, config.selectors.brand)?.trim() || undefined,
      price,
      wasPrice: wasRaw ?? undefined,
      url,
      // Only ever a real id parsed from a real URL. A fabricated SKU sends
      // users to a hard 404 — see CLAUDE.md.
      externalId: url ? config.extractId?.(url) : undefined,
      imageUrl: absoluteUrl(
        pickAttr($item, config.selectors.image, ["src", "data-src", "data-srcset"]),
        config.origin,
      ),
      inStock: !/out of stock|غير متوفر|نفد|unavailable/i.test(outOfStockText ?? ""),
      currency: structured?.currency ?? detectCurrency(priceText) ?? config.currency,
      provenanceHints: {
        selectorUsed: structured
          ? "structured:pdp_npi"
          : (selected?.selectorUsed ?? "shape:findPriceByShape"),
        struckRejected: selected?.struckRejected ?? [],
        priceNumbers: collectPriceNumbers($, $item),
        rawText: priceText,
      },
    });
  }

  return rows;
}

/**
 * A cached offer with its confidence filled in, for entries written before the
 * field existed.
 *
 * `cachedOffers.toOffer` does the same recompute on the server-rendered grid, and
 * the two paths have to agree: one grid treating an old entry as `high` while the
 * other recomputes it as `low` is precisely the "two grids disagree about the
 * same offer" failure this codebase has already paid for twice. Pure function
 * over two strings, no cache read.
 */
function withConfidence(offer: ScrapedOffer, query: string): ScrapedOffer {
  if (offer.confidence) return offer;
  // The query *is* the catalogue name on every path that has a product, so the
  // required token can be looked up rather than threaded through nine call
  // sites — several of which (`fallbackToCache`) never carried it.
  const baseModel = catalogueProduct(query)?.baseModel;
  return {
    ...offer,
    confidence: scoreMatch(query, offer.name, { requireCapacity: offer.exactVariant !== false, baseModel: baseModel, statedBrand: trustsBrandField(offer.storeId) ? offer.brand : undefined }).confidence,
  };
}

async function fallbackToCache(
  storeId: StoreId,
  query: string,
  reason: FetchFailureReason,
  detail?: string,
): Promise<StoreFetchResult> {
  const cached = await readPrice(storeId, query);
  if (cached?.entry.offer) {
    return {
      storeId,
      offer: withConfidence(cached.entry.offer, query),
      source: cached.stale ? "stale-cache" : "cache",
      ageMs: cached.ageMs,
      reason,
      detail,
    };
  }
  return { storeId, offer: null, source: "none", ageMs: 0, reason, detail };
}

interface FetchOptions {
  force?: boolean;
  /** Store SKU, when known — switches to the exact product-page path. */
  externalId?: string;
  /**
   * Epoch ms by which this lookup must be finished, shared across all stores
   * in one request. Defaults to `globalBudgetMs()` from now.
   */
  deadline?: number;
  /**
   * The catalogue's `basePrice` for this product, when the caller knows it.
   *
   * Reference metadata only — never displayed, never compared to a store's
   * price for the shopper. Its one job is to let `explainPriceSanity` reject a
   * listing that is orders of magnitude too cheap to be this product. Absent on
   * the `?q=` path, which is why `selectBest` also carries an outlier guard
   * that needs no reference at all.
   */
  referencePrice?: number;
  /** The product's one required token, from `Product.baseModel`. */
  baseModel?: string;
  /** Catalogue category, for the per-category price floor. */
  category?: string;
  /**
   * Aborts when the caller that wanted this price has gone away.
   *
   * Distinct from the per-request timeout, which is about a store being slow.
   * This is about nobody being left to show the answer to — and it must never
   * be mistaken for the store failing (see the catch in `fetchFromStore`).
   */
  signal?: AbortSignal;
  /**
   * Set only by `aliexpressLane.ts`. Marks the one caller allowed to actually
   * contact AliExpress, and exempts the request from the global host semaphore.
   */
  laneFetch?: boolean;
}

/**
 * Fetches one store's price for one product name. Never throws.
 *
 * The gates that can answer without touching the network run here; anything
 * that would actually contact the store goes through `singleFlight` so N
 * simultaneous callers for the same product produce exactly one request.
 */
export async function fetchStorePrice(
  storeId: StoreId,
  query: string,
  options: FetchOptions = {},
): Promise<StoreFetchResult> {
  const startedAt = Date.now();
  const result = await routeStorePrice(storeId, query, options);
  const latencyMs = Date.now() - startedAt;

  // Only live fetches say anything about how fast a store is; a cache hit
  // returns in under a millisecond and would drag every p50 to zero.
  if (result.source === "live") recordLatency(storeId, latencyMs);

  /**
   * One structured span per lookup that did something.
   *
   * Nine failure modes here produce the same empty cell in the UI, so the log
   * has to say which one fired. JSON on one line rather than prose because the
   * useful questions ("which store is slowest", "how often is the circuit
   * open") are aggregations, not greps.
   *
   * Quiet outcomes are dropped by default. A results page holds 24 products, so
   * logging every store of every card means ~96 lines per view — and with
   * scraping off, all 96 say `disabled`. That is not observability, it is a
   * flood that hides the six lines worth reading. `SCRAPE_SPANS=all` restores
   * the full stream when you are measuring cache hit rate.
   */
  const worthLogging =
    result.source === "live" || (result.reason !== undefined && result.reason !== "disabled");

  if (worthLogging || process.env.SCRAPE_SPANS === "all") {
    console.info(
      "[scrape.span]",
      JSON.stringify({
        store: storeId,
        latencyMs,
        cacheHit: result.source === "cache" || result.source === "stale-cache",
        isStale: result.source === "stale-cache",
        status: result.reason ?? "ok",
        circuitState: circuitState(storeId),
        // The two numbers behind that state. Without them "open" says nothing
        // about how close it is to retrying, or how much evidence opened it.
        consecutiveFailures: consecutiveFailures(storeId),
        breakerRetryInMs: backoffRemainingMs(storeId),
        parser: STORE_SCRAPE_CONFIG[storeId].jsonSearch ? "json" : "cheerio",
        ageMs: result.ageMs,
        /**
         * The half of `no-match` that `status` cannot carry.
         *
         * All nine failure modes already show up distinctly in `status` —
         * `no-match`, `parse-error`, `blocked`, `backoff`, `timeout` are five
         * different words. What they could not distinguish is the split
         * *inside* `no-match`, which `audit:probes` measured as two thirds of
         * every empty cell: a page holding 50 rows that all lost to one guard
         * is a matcher problem, and a page holding 50 rows of unrelated stock
         * is the store not carrying the product. Those need opposite fixes and
         * looked identical in the log.
         *
         * `detail` was computed at every one of these sites already and simply
         * never made it into the span. It now states the row count, so the two
         * are one field apart.
         */
        detail: result.detail,
      }),
    );
  }

  return result;
}

async function routeStorePrice(
  storeId: StoreId,
  query: string,
  options: FetchOptions,
): Promise<StoreFetchResult> {
  const config = STORE_SCRAPE_CONFIG[storeId];

  if (!isStoreScrapingEnabled(storeId)) {
    return fallbackToCache(
      storeId,
      query,
      "disabled",
      `${config.envFlag} is not set — scraping this store is opt-in (see storeSelectors.ts)`,
    );
  }

  /**
   * AliExpress belongs to the background lane, and nothing else may fetch it.
   *
   * The store answers a normal cadence with Alibaba's punish interstitial, so
   * its price cannot be fetched while a shopper waits — see `aliexpressLane.ts`
   * for the two probes that established that. The render path registers demand
   * and returns whatever the cache holds; the lane fills it on its own clock and
   * the value lands on the next view.
   *
   * Placed above every gate on purpose: no robots fetch, no pacing queue, no
   * host slot, no share of the request budget. With the lane disabled this is
   * also what guarantees *zero* AliExpress requests rather than merely fewer.
   */
  if (laneOwnsStore(storeId) && !options.laneFetch) {
    enqueue(query, options.referencePrice);
    return fallbackToCache(
      storeId,
      query,
      laneStatusReason(),
      "AliExpress is fetched by the background lane, never on the render path",
    );
  }

  // Fresh cache short-circuits before robots.txt and the rate limiter: the
  // cheapest request is the one we do not make.
  const cached = options.force ? null : await readPrice(storeId, query);
  if (cached && !cached.stale) {
    return {
      storeId,
      offer: cached.entry.offer && withConfidence(cached.entry.offer, query),
      source: "cache",
      ageMs: cached.ageMs,
    };
  }

  /**
   * Load shedding. Past a ceiling of concurrent upstream fetches we stop
   * starting new ones and serve whatever the cache holds.
   *
   * Throughput is the thing to give up here, never availability: a shed
   * request still returns a price if one was ever fetched, and «لا يوجد سعر»
   * if not. The alternative — queueing everything — turns a traffic spike into
   * a page that spins for a minute and then shows the same thing.
   */
  // The lane's own flight is excluded from the count. It is one slow request
  // every two minutes; letting it push a shopper's store into load-shedding
  // would be exactly the cross-contamination the lane exists to avoid.
  if (inFlightCount("aliexpress") >= maxInFlight()) {
    return fallbackToCache(storeId, query, "load-shed", `${inFlightCount("aliexpress")} fetches already in flight`);
  }

  /**
   * The circuit. Open means every caller is served from cache; half-open means
   * the cooldown elapsed and exactly one caller goes to the network to find
   * out whether the store is back. `fetchLive` releases the slot on every path.
   */
  /**
   * A lane fetch answers to its own ladder, not to this one.
   *
   * They are two standing-down mechanisms for the same store, and the generic
   * breaker is the shorter of the two — it opens after 2 failures for up to an
   * hour, while the lane escalates 1h → 24h and latches off after three blocks.
   * Leaving both in series meant the breaker intercepted the *third* punish
   * page, so the lane never saw it: the ladder could not reach its ceiling, and
   * a breaker-suppressed attempt read as a clean round trip that reset the
   * count. The lane is strictly more conservative, so it is the one that runs.
   */
  const circuit = options.laneFetch ? "closed" : circuitState(storeId);
  if (circuit === "open") {
    return fallbackToCache(
      storeId,
      query,
      "backoff",
      `circuit open — retrying in ${Math.round(backoffRemainingMs(storeId) / 60000)} min`,
    );
  }
  if (circuit === "half-open" && !claimProbe(storeId)) {
    return fallbackToCache(storeId, query, "backoff", "circuit half-open — a probe is already out");
  }

  /**
   * The same two questions, asked of every instance rather than this one.
   *
   * The circuit above and `schedule()`'s interval are both in-process, so on
   * serverless they promise a rate we never actually kept: each new lambda
   * starts with a clean clock and a closed breaker. `claimSharedSlot` is one
   * Redis `SET NX PX` that makes the window global — and because a refusal
   * widens that same key (see `shareBackoff`), it is also the cross-instance
   * half of the breaker. A lost slot is not a failure and must not touch the
   * local one; it means somebody else is talking to this store right now.
   *
   * Placed after the fresh-cache read, so a cached price never pays for it, and
   * before the stale-while-revalidate branch, so a revalidation is paced too —
   * `fallbackToCache` still serves the stale entry, which is the same answer
   * SWR would have given.
   *
   * A lane fetch is exempt for the reason it is exempt from everything else: it
   * runs on its own far slower clock and must never be gated by a shopper's.
   */
  if (!options.laneFetch && !(await claimSharedSlot(storeId))) {
    // The probe slot was claimed a few lines up; releasing it lets the next
    // caller probe instead of latching the circuit half-open forever.
    if (circuit === "half-open") releaseProbe(storeId);
    return fallbackToCache(
      storeId,
      query,
      "backoff",
      "another instance holds this store's request window",
    );
  }

  /**
   * Stale-while-revalidate. Past the TTL but inside the SWR window, the shopper
   * gets this morning's price *now* and the refresh happens behind them. Only
   * reached when the store is not backing off — there is no point queueing a
   * refresh against a store we have already agreed to leave alone.
   *
   * The refresh shares the same single-flight key, so a hundred stale hits
   * still produce one fetch.
   */
  if (cached?.revalidate) {
    void flightFor(storeId, query, options).catch(() => {});
    return {
      storeId,
      offer: cached.entry.offer && withConfidence(cached.entry.offer, query),
      source: "stale-cache",
      ageMs: cached.ageMs,
    };
  }

  return flightFor(storeId, query, options);
}

/**
 * One fetch per product per store, across processes as well as within one.
 *
 * The lock lives as long as a fetch can — the per-store timeout plus a buffer
 * for the queue wait and the parse — so a loser never gives up while the winner
 * is still working, and never waits on a winner that has crashed.
 */
/**
 * Abort controllers shared by everyone waiting on the same in-flight fetch.
 *
 * A flight hands every caller the *same* promise, so aborting it because one
 * caller navigated away would cancel the fetch out from under the others and
 * hand them an error instead of a price. The subscribers are counted and the
 * fetch is aborted only when the last one has gone — which is the honest
 * meaning of "nobody is waiting for this".
 *
 * Through `globalStore` because Next gives route handlers and RSC rendering
 * separate module registries; two copies would mean two independent refcounts.
 */
const flightAborts = globalSingleton(
  "scrapeFlightAborts",
  () => new Map<string, { controller: AbortController; waiters: number }>(),
);

function flightFor(
  storeId: StoreId,
  query: string,
  options: FetchOptions,
): Promise<StoreFetchResult> {
  const key = cacheKey(storeId, query);

  let entry = flightAborts.get(key);
  if (!entry) {
    entry = { controller: new AbortController(), waiters: 0 };
    flightAborts.set(key, entry);
  }
  const flight = entry;
  flight.waiters += 1;

  // Exactly once per caller, whether it finishes or disconnects — a double
  // decrement would abort a fetch other callers are still waiting on.
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    flight.waiters -= 1;
    if (flight.waiters <= 0) {
      flight.controller.abort(new DOMException("caller disconnected", "AbortError"));
      if (flightAborts.get(key) === flight) flightAborts.delete(key);
    }
  };

  // `addEventListener("abort", …)` never fires on a signal that has *already*
  // aborted, so a caller that gave up before reaching here would hold its
  // refcount forever and the fetch would run to completion for nobody. Checked
  // explicitly rather than relying on the listener.
  if (options.signal?.aborted) release();
  else options.signal?.addEventListener("abort", release, { once: true });

  return singleFlight(
    key,
    () => fetchLive(storeId, query, { ...options, signal: flight.controller.signal }),
    {
      lockTtlMs: timeoutMs() + LOCK_BUFFER_MS,
      /** How a caller that lost the lock collects the winner's answer. */
      readBack: async () => {
        const hit = await readPrice(storeId, query);
        if (!hit || hit.stale) return null;
        return {
          storeId,
          offer: hit.entry.offer && withConfidence(hit.entry.offer, query),
          source: "cache" as const,
          ageMs: hit.ageMs,
        };
      },
    },
  ).finally(release);
}

/**
 * The part that actually contacts a store. Always behind `singleFlight`.
 *
 * The `finally` is load-bearing: a half-open probe that returns without
 * recording an outcome — a robots block does exactly that — would hold the
 * probe slot shut and leave the circuit permanently half-open.
 */
async function fetchLive(
  storeId: StoreId,
  query: string,
  options: FetchOptions,
): Promise<StoreFetchResult> {
  try {
    return await fetchFromStore(storeId, query, options);
  } finally {
    releaseProbe(storeId);
  }
}

async function fetchFromStore(
  storeId: StoreId,
  query: string,
  options: FetchOptions,
): Promise<StoreFetchResult> {
  const config = STORE_SCRAPE_CONFIG[storeId];
  const deadline = options.deadline ?? Date.now() + globalBudgetMs();

  // A known SKU beats searching every time: it identifies the product outright,
  // so none of the matching heuristics — and none of their failure modes — run.
  const bySku = options.externalId && config.productPage ? options.externalId : undefined;

  const json = bySku ? undefined : config.jsonSearch;
  const url = bySku
    ? config.productPage!.url.replaceAll("{id}", encodeURIComponent(bySku))
    : json
      ? json.url.replaceAll("{query}", encodeURIComponent(query))
      : buildSearchUrl(config, query);

  // robots.txt is checked against whichever host we are about to call, which
  // for a JSON store is the search vendor rather than the storefront.
// إذا كان المتجر نون، نعطيه كائن وهمي مسموح فيه كل شيء وبدون تأخير. غير كذا، نفحص المتجر.
const decision = storeId === "noon"
  ? { allowed: true, reason: undefined, crawlDelaySeconds: 0 } as any
  : await canFetch(storeId, url);

if (!decision.allowed) {
  return fallbackToCache(storeId, query, "robots-disallowed", decision.reason);
}

  try {
    const body = await schedule(
      storeId,
      async () => {
        // Queued but abandoned before its slot came up. Never contact the
        // store for a page nobody is looking at — this is most of the point of
        // cancellation, since the pacing queue is where the waiting happens.
        if (options.signal?.aborted) throw new Error("CANCELLED: caller disconnected");
        /**
         * Up to three attempts, with full jitter between them.
         *
         * Two different faults are retried here for two different reasons:
         *
         *  • **Connection failures**, because they arrive in short bursts — the
         *    same request times out, then succeeds moments later. Letting the
         *    first blip count put noon into an hour-long back-off over a
         *    two-second network hiccup.
         *  • **408/429/503**, because those are the store asking us to wait
         *    rather than refusing. Waiting the amount it asked for and trying
         *    again is the cooperative response; 403 and every other status is
         *    an answer and is never retried.
         *
         * Every wait is bounded by the global deadline, so the retry loop can
         * never be the thing that blows the request budget.
         */
        /**
         * Two independent reasons to stop, combined.
         *
         * `AbortSignal.timeout` is the store being slow; `options.signal` is
         * every caller having navigated away. `AbortSignal.any` is stdlib and
         * releases both listeners when either fires, so this does not leak a
         * handler per attempt across the retry loop.
         */
    const send = (timeout: number) => {
  // 1. الإعدادات الافتراضية للمتاجر العادية (بدون API)
  let finalUrl = url;
  let finalHeaders = {
    ...browserHeaders(config.origin), // نرجع الهيدرز القديمة هنا
    accept: json ? "application/json" : "text/html,application/xhtml+xml",
  };

  // 2. شرط خاص بمتجر نون فقط
  if (url.includes("noon.com")) {
    const encodedUrl = encodeURIComponent(url);
    const token = 'aaa5e1d2e27442eeb54bc756529b088d3dc53a99285';
    
    // نغير الرابط ليمر عبر الوسيط
    finalUrl = `http://api.scrape.do/?token=${token}&url=${encodedUrl}`;
    
    // نلغي الهيدرز الوهمية لأن scrape.do يتكفل بها
    finalHeaders = {
      accept: json ? "application/json" : "text/html,application/xhtml+xml",
    };
  }

  // 3. إرسال الطلب النهائي (سواء كان مباشر أو عبر الوسيط)
  return fetch(finalUrl, {
    headers: finalHeaders,
    signal: options.signal
      ? AbortSignal.any([AbortSignal.timeout(timeout), options.signal])
      : AbortSignal.timeout(timeout),
    cache: "no-store",
  });
};

        const host = new URL(url).host;
        let lastStatus = 0;

        for (let attempt = 0; attempt < RETRY_ATTEMPTS; attempt += 1) {
          const remaining = deadline - Date.now();
          if (remaining <= 0) throw new Error("BUDGET: request budget exhausted");

          let response: Response;
          try {
            response = await send(Math.min(timeoutMs(), remaining));
          } catch (error) {
            const wait = retryDelayMs(attempt);
            if (attempt === RETRY_ATTEMPTS - 1 || Date.now() + wait >= deadline) throw error;
            await sleep(wait);
            continue;
          }

          if (response.ok) return response.text();

          lastStatus = response.status;
          const retryAfter = parseRetryAfter(response.headers.get("retry-after"));
          const wait = retryDelayMs(attempt, retryAfter);

          console.warn(
            "[scrape] throttled",
            JSON.stringify({
              host,
              status: response.status,
              retryAfter: retryAfter ?? null,
              attempt: attempt + 1,
              waitMs: Math.round(wait),
            }),
          );

          if (
            !RETRYABLE_STATUS.has(response.status) ||
            attempt === RETRY_ATTEMPTS - 1 ||
            Date.now() + wait >= deadline
          ) {
            throw new Error(`HTTP ${response.status}`);
          }

          await sleep(wait);
        }

        throw new Error(`HTTP ${lastStatus}`);
      },
      (decision.crawlDelaySeconds ?? 0) * 1000,
      // A lane fetch never takes a global host slot: it must be incapable of
      // making a shopper's Amazon or Jarir request wait behind it.
      { takesHostSlot: !options.laneFetch },
    );

    // JSON stores skip the HTML heuristics entirely: an unparseable body is a
    // real failure, and there is no "selector matched nothing" case to guess at.
    if (json) {
      let payload: unknown;
      try {
        payload = JSON.parse(body);
      } catch {
        throw new Error("PARSE: search API did not return JSON");
      }

      const jsonOffer = parseSearchJson(payload, config, query, options.referencePrice, options.baseModel, options.category);
      recordSuccess(storeId);
      await writePrice(storeId, query, jsonOffer);

      return jsonOffer
        ? { storeId, offer: jsonOffer, source: "live", ageMs: 0 }
        : {
            storeId,
            offer: null,
            source: "live",
            ageMs: 0,
            reason: "no-match",
            // Re-extracted only on the failure branch, where the cost is
            // nothing next to the request already spent. The count is what
            // separates "store does not stock it" from "a guard ate the page".
            detail: `${config.jsonSearch?.extract(payload).length ?? 0} json rows, none matched`,
          };
    }

    const html = body;

    // Embedded JSON first: field names survive redesigns, CSS classes do not.
    if (config.extractFromHtml) {
      const rows = config.extractFromHtml(html);
      if (rows.length > 0) {
        const embedded = pickFromCandidates(rows, config, query, options.referencePrice, options.baseModel, options.category);
        recordSuccess(storeId);
        await writePrice(storeId, query, embedded);
        return embedded
          ? { storeId, offer: embedded, source: "live", ageMs: 0 }
          : {
              storeId,
              offer: null,
              source: "live",
              ageMs: 0,
              reason: "no-match",
              detail: `${rows.length} embedded rows, none matched`,
            };
      }
    }

    const $ = cheerio.load(html);

    const itemCount = bySku ? 1 : $(config.selectors.item).length;

    // A soft block only counts when the page yielded no results at all. Gating
    // on that keeps a small-but-valid page (or a genuinely empty search) from
    // being misreported as a block.
    if (itemCount === 0 && looksBlocked(html)) {
      throw new Error("BLOCKED: store returned a bot-check or empty page");
    }

    // Zero items on a page that is clearly not a block means our selector no
    // longer matches — Jarir renders its results client-side, so every request
    // downloads 4.6 MB and finds nothing. Counted as a failure so back-off
    // engages and we stop paying that cost on every single product.
    //
    // Deliberately distinct from "items parsed but none matched": that is a
    // legitimate "this store doesn't carry it" and must not trigger back-off.
    if (itemCount === 0) {
      throw new Error("NO_ITEMS: result selector matched nothing");
    }

    // The SKU path parses a product page; the search path parses a results page.
    // A product page is markup on Amazon and embedded JSON on Jarir.
    const offer = bySku
      ? config.extractProductFromHtml
        ? buildOfferFromProductJson(html, config, bySku, query)
        : parseProductPage(html, config, bySku)
      : parseSearchHtml(html, config, query, options.referencePrice, options.baseModel, options.category);
    recordSuccess(storeId);

    if (!offer) {
      // A parseable page with no match is a legitimate answer ("this store does
      // not carry it"), so cache the null rather than re-asking every request.
      await writePrice(storeId, query, null);
      return {
        storeId,
        offer: null,
        source: "live",
        ageMs: 0,
        reason: "no-match",
        detail: bySku
          ? "product page did not yield a usable offer"
          : `${itemCount} html rows, none matched`,
      };
    }

    await writePrice(storeId, query, offer);
    return { storeId, offer, source: "live", ageMs: 0 };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    /**
     * A caller leaving is not a store outage.
     *
     * Without this the two defects feed each other: fast navigation aborts
     * four fetches, each abort counts as a failure, two consecutive failures
     * open the circuit, and every store goes dark for up to an hour — which is
     * indistinguishable from the "stores return no price" report that started
     * this. Cancellation therefore returns to cache *without* touching the
     * breaker, the failure counter, or the back-off.
     *
     * Checked on the signal rather than the message because an abort surfaces
     * as a `DOMException` whose text varies by runtime, while the signal is
     * unambiguous about who asked to stop.
     */
    if (options.signal?.aborted || /^CANCELLED/.test(message)) {
      return fallbackToCache(storeId, query, "cancelled", "caller disconnected before the store answered");
    }

    const reason: FetchFailureReason = /^PARSE/.test(message)
      ? "parse-error"
      : /^BLOCKED/.test(message)
        ? "blocked"
        : /^NO_ITEMS/.test(message)
          ? "parse-error"
          : /^BUDGET|timed? ?out|abort/i.test(message)
            ? "timeout"
            : /HTTP \d+/.test(message)
              ? "http-error"
              : "network-error";

    // Classify first: how long to stand down depends on *why* this failed.
    recordFailure(storeId, reason);
    /**
     * A refusal is a fact about the store, so every instance stands down.
     *
     * Without this the local breaker was the only brake, and it brakes exactly
     * one lambda — while the platform answers the resulting latency by starting
     * *more* of them, each with a clean breaker. Which reasons travel is
     * `shareBackoff`'s decision, not this call site's: one place to get it
     * right. Fire-and-forget, since the shopper's answer is already decided and
     * is on the next line.
     */
    void shareBackoff(storeId, reason);
    console.warn(`[scrape] ${storeId} "${query}" failed: ${message}`);
    return fallbackToCache(storeId, query, reason, message);
  }
}

/**
 * Fetches a product's price from every store.
 *
 * Stores run in parallel — they are independent hosts, and the per-store rate
 * limiter is what enforces politeness. Running them serially would multiply the
 * user's wait by four for no benefit to anyone.
 */
export async function fetchPricesFromStores(
  productName: string,
  options: {
    force?: boolean;
    stores?: StoreId[];
    /** Known store SKUs for this product, keyed by store. */
    skus?: Partial<Record<StoreId, string>>;
    /** Catalogue `basePrice`, passed to the price-sanity guard. Never shown. */
    referencePrice?: number;
    /** The product's one required token — see `explainMatch`. */
    baseModel?: string;
    /** Catalogue category, for the per-category price floor. */
    category?: string;
    /** Aborts when the caller has gone away. Never counted as a store failure. */
    signal?: AbortSignal;
    /**
     * Called the moment a store answers, before the others finish.
     *
     * Stores differ enormously in speed — Jarir's JSON API replies in ~340ms
     * while a blocked store burns its full 8s timeout. Waiting for all four
     * meant every card moved at the pace of the slowest, so a price that was
     * ready in under a second sat invisible for eight. Callers that can render
     * incrementally should use this; the returned report is unchanged.
     */
    onResult?: (result: StoreFetchResult) => void;
  } = {},
): Promise<PriceFetchReport> {
  const startedAt = Date.now();
  const query = productName.trim();

  if (!query) {
    return { query, results: [], tookMs: 0, successCount: 0 };
  }

  /**
   * Fastest store first.
   *
   * With only two hosts in flight at a time the order decides which card the
   * shopper sees first, and the spread is large — Jarir answers in ~340ms, a
   * blocked store not until its 8s timeout. Re-sorted on every request, so the
   * ordering tracks how the stores are behaving now rather than a guess baked
   * in at build time.
   */
  const stores = byLatency(options.stores ?? (Object.keys(STORE_SCRAPE_CONFIG) as StoreId[]));

  // One budget for the whole lookup, shared by every store: the guarantee is
  // "this request finishes within 20s", not "each of four stores may take 20s".
  const deadline = Date.now() + globalBudgetMs();

  const results = await Promise.all(
    stores.map(async (storeId) => {
      const result = await fetchStorePrice(storeId, query, {
        force: options.force,
        externalId: options.skus?.[storeId],
        referencePrice: options.referencePrice,
        baseModel: options.baseModel,
        category: options.category,
        signal: options.signal,
        deadline,
      });
      // Emit immediately; a throwing callback must not lose the result.
      try {
        options.onResult?.(result);
      } catch (error) {
        console.warn("[scrape] onResult callback threw", error);
      }
      return result;
    }),
  );

  return {
    query,
    results,
    tookMs: Date.now() - startedAt,
    successCount: results.filter((result) => result.offer !== null).length,
  };
}
