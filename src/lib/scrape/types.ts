import type { StoreId } from "../types";
import type { MatchConfidence } from "./priceFetcher";

/**
 * Where a price came from and what was discarded to get it.
 *
 * Diagnostics, not display. Nine guards and two price-selection rules can each
 * turn a real product into an empty cell or a wrong number, and all of them
 * look identical from the outside — the AliExpress 8.58 SAR badge and the
 * pre-discount prices both took a full investigation to attribute. Carrying the
 * decision with the price means the next one is a `try:store` away.
 *
 * Optional because cached offers written before this existed have none, and a
 * missing provenance must never invalidate a usable price.
 */
export interface PriceProvenance {
  /** Price text exactly as the store printed it, before parsing. */
  rawText: string;
  parsedValue: number;
  /** CSS selector that produced it, or `shape:…` for the fallback scan. */
  selectorUsed: string;
  sourcePage: "search" | "detail";
  priceType: "sale" | "regular" | "unknown";
  /** Struck-through prices found in the same row and deliberately skipped. */
  strikethroughRejected: string[];
  /** Catalogue `basePrice` used for the sanity floor, when one was supplied. */
  referencePrice?: number;
  /** `parsedValue / referencePrice` — below the floor means a different item. */
  sanityRatio?: number;
}

/** One product row parsed out of a store's search page. */
export interface ScrapedOffer {
  storeId: StoreId;
  /** Product title exactly as the store printed it. */
  name: string;
  /**
   * The manufacturer the store stated in its own **brand field**, where it
   * publishes one — carried so a cached entry can be re-judged the way it was
   * judged when it was fetched.
   *
   * Without it, everything that reads a cached offer back re-scores against
   * `name` alone and reaches a *different* verdict from the one production
   * reached — `cell-census`, `census-frozen`, `diag-confidence` and the legacy
   * `withConfidence` recompute, all four silently one guard short. That is the
   * same "diagnostic does not reproduce the app's request" class as the title
   * this field was added for, and it is not fixable in the tools: they cannot
   * pass a field the cache never stored.
   */
  brand?: string;
  /** Price in SAR, converted from the store's currency when needed. */
  price: number;
  /**
   * Pre-discount price in SAR, when the store shows one struck through.
   * Only ever the store's own figure — never derived, or the discount would
   * be an invention rather than a fact.
   */
  wasPrice?: number;
  currency: "SAR";
  /** Price as originally quoted, before conversion. */
  sourcePrice: number;
  sourceCurrency: "SAR" | "USD";
  /** Absolute product URL on the store. */
  url: string;
  /** Store-side SKU / ASIN, only when parsed from a real URL — never invented. */
  externalId?: string;
  imageUrl?: string;
  inStock: boolean;
  /**
   * True when the listing states the same configuration the catalogue asked
   * for. False means it is the right model in a different capacity — a real
   * price, but for a variant the shopper did not ask for, so the UI labels it.
   */
  exactVariant: boolean;
  /**
   * The capacity the listing actually states, when `exactVariant` is false —
   * `"128GB"`. The UI says «سعة مختلفة: 128GB» rather than the old generic
   * «نسخة مختلفة عن المطلوبة»: a shopper cannot evaluate a difference they
   * cannot see, and the generic wording made a 128GB unit look like a colour.
   *
   * Capacity is the only axis `exactVariant` relaxes (`findOffer`'s second pass
   * relaxes nothing else), so one field is the whole story rather than a
   * placeholder for a general mechanism.
   */
  variantCapacity?: string;
  /**
   * `"refurbished"` for a graded / used unit. Only ever set when
   * `CONDITION_ALLOW_REFURBISHED` is on — otherwise such rows are rejected
   * outright and never become an offer. Absent means new.
   */
  condition?: "refurbished";
  /**
   * How many identity fields the listing positively confirmed — see
   * `confidenceOf`. Optional so an offer cached before this existed stays
   * usable; `cachedOffers` recomputes it from the stored title in that case, so
   * a rule change takes effect immediately instead of after the 12h TTL.
   */
  confidence?: MatchConfidence;
  scrapedAt: number;
  /** How this price was chosen. Diagnostics only — never rendered. */
  provenance?: PriceProvenance;
}

/** Why a store produced no price — surfaced so the UI can explain itself. */
export type FetchFailureReason =
  | "disabled"
  | "robots-disallowed"
  | "backoff"
  /** 200 OK, but the body was a bot-check or an empty shell — a soft block. */
  | "blocked"
  | "http-error"
  | "no-match"
  /** Too many fetches already in flight — served from cache instead. */
  | "load-shed"
  /**
   * The caller navigated away before the store answered. Deliberately *not* a
   * failure: it says nothing about the store, and counting it would let fast
   * navigation open every circuit breaker.
   */
  | "cancelled"
  | "parse-error"
  | "timeout"
  | "network-error"
  /**
   * AliExpress only. The background lane owns this store — demand has been
   * registered and a price will appear on a later view, not this one.
   */
  | "lane-queued"
  /** The lane is off, latched off after repeated blocks, or the store is not opted in. */
  | "lane-unavailable";

export interface StoreFetchResult {
  storeId: StoreId;
  offer: ScrapedOffer | null;
  /** Where the number came from — drives the "last updated" wording. */
  source: "live" | "cache" | "stale-cache" | "none";
  /** Age of the returned price in ms; 0 for a live fetch. */
  ageMs: number;
  reason?: FetchFailureReason;
  /** Human-readable detail for logs and the debug endpoint. */
  detail?: string;
}

export interface PriceFetchReport {
  query: string;
  results: StoreFetchResult[];
  tookMs: number;
  /** Stores that returned a usable price, live or cached. */
  successCount: number;
}
