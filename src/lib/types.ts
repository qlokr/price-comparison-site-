/**
 * Domain types shared by the data layer, the search layer and the UI.
 *
 * The whole app talks to `ProductDataSource` only, so swapping the seeded
 * catalogue for a real database or a price API is a one-file change
 * (see `src/lib/data-source.ts`).
 */

export type StoreId = "amazon" | "jarir" | "aliexpress" | "noon" | "extra";

/**
 * The hard separation that keeps search results clean: a "device" is a product
 * someone shops for, an "accessory" is something bought *for* a device.
 * Searching "iPhone 16" must never return an iPhone 16 case, so accessories
 * are only reachable when the query itself asks for one — see `search.ts`.
 */
export type Family = "device" | "accessory";

export type Category =
  | "smartphones"
  | "laptops"
  | "tablets"
  | "headphones"
  | "monitors"
  | "keyboards"
  | "mice"
  | "gaming"
  | "wearables"
  | "cameras"
  | "components"
  | "storage"
  | "tv"
  | "home"
  | "accessories";

export interface Store {
  id: StoreId;
  /** Display name in English (kept for the outbound-link plumbing). */
  name: string;
  /** Display name in Arabic — this is what the UI shows. */
  nameAr: string;
  /** Public storefront, used for the "plain" fallback link. */
  domain: string;
  /** Short label for the logo chip, e.g. "az". */
  initials: string;
  /** Brand colour, used for chips and accents. */
  color: string;
  /** Contrasting text colour to place on top of `color`. */
  onColor: string;
}

/**
 * Technical specifications. Every field is optional because the meaningful set
 * differs per category (a laptop has a GPU, a keyboard has a switch type), but
 * the keys are fixed so the UI can label them in Arabic without guessing.
 */
export interface Specs {
  /** Processor / chipset. */
  cpu?: string;
  /** Graphics. */
  gpu?: string;
  ram?: string;
  storage?: string;
  /** Screen size / panel / refresh rate. */
  display?: string;
  battery?: string;
  camera?: string;
  /** Ports, wireless, switch type — the catch-all row. */
  connectivity?: string;
  /** Anything category-specific that does not fit above. */
  extra?: string;
}

export interface Product {
  id: string;
  /** Exact product name in English, precise enough to identify the SKU. */
  name: string;
  /** Exact product name in Arabic. */
  nameAr: string;
  brand: string;
  category: Category;
  /** Fine-grained Arabic type, e.g. "لابتوب ألعاب" — never mixed with others. */
  type: string;
  family: Family;
  /** Reference price in SAR; per-store offers deviate from it. */
  basePrice: number;
  specs: Specs;
  /** Extra search terms (Arabic + English) that should match this product. */
  /**
   * The one token that names this product, required to appear in a store's
   * title before the row can match — `playstation`, `iphone`, `macbook`.
   *
   * Coverage is a score, so a listing can miss several query tokens and still
   * pass; that is deliberate and it is why `Sony PlayStation 5 Pro 2TB` took a
   * **portable SSD** at 827.99 SAR, on the strength of "2TB", "Pro" and a free
   * brand. One token is exempt from that leniency: the product's own name.
   *
   * Explicit per product rather than derived, so adding a catalogue entry is a
   * decision rather than an accident of tokenisation. Empty means **no
   * requirement** — right for the 46 products whose name is a brand plus a
   * number (`Xiaomi 15`, `Honor 200`) and for panel words like `ULED` that
   * describe a screen rather than a model. Any registered alias or Arabic form
   * satisfies it, so «بلايستيشن» counts.
   */
  baseModel?: string;
  keywords: string[];
  /** Manufacturer model number, when it is a thing people search for. */
  model?: string;
  /**
   * Devices an accessory fits. Deliberately NOT part of the search haystack —
   * indexing it would make "iPhone 16" match every iPhone 16 case.
   */
  fits?: string[];
}

/**
 * One store's answer for one product.
 *
 * Modelled as a union so the UI is forced to handle the unavailable case: the
 * comparison always renders every store, showing "غير متوفر" where a store
 * does not carry the product rather than silently dropping the column.
 */
export type StoreOffer =
  | {
      storeId: StoreId;
      available: false;
      /**
       * True when the store **was** asked and returned nothing usable, as
       * opposed to never having been asked.
       *
       * Both render as an empty cell, and collapsing them was a trust problem:
       * three stores correctly reporting "we do not carry this" read as three
       * failures, while the one store showing a price was the one that was
       * wrong. The cache already knows the difference — a miss is stored with
       * its own short TTL — and `toOffer` was throwing it away.
       */
      checked?: boolean;
    }
  | {
      storeId: StoreId;
      available: true;
      /** Price in SAR, VAT included. */
      price: number;
      /** Pre-discount price in SAR, when the item is on offer. */
      wasPrice?: number;
      /** Delivery cost in SAR; 0 means free delivery. */
      shipping: number;
      /** `price + shipping` — the number the comparison actually ranks on. */
      total: number;
      inStock: boolean;
      /** Typical delivery time in days. */
      deliveryDays: number;
      rating: number;
      reviewCount: number;
      /** Store-side SKU / ASIN when known — enables deep product links. */
      externalId?: string;
      /**
       * The store's own product photo, absolute.
       *
       * Already scraped and already cached (`ScrapedOffer.imageUrl`, populated
       * by all four fetchers) and `toOffer` was dropping it on the floor — the
       * same shape as `fetchedAt`, which was read from the cache entry and
       * discarded until the age had to be rendered. The request was paid for;
       * only the field was missing.
       *
       * Optional and stays optional. A product renders the generated tile when
       * no store has answered yet, which is most cells most of the time — see
       * `ProductThumb`.
       */
      imageUrl?: string;
      /**
       * False when the store's listing is the same model in a different
       * configuration (e.g. 512GB where 256GB was asked for). The price is
       * real, but for a different variant, so the UI must say so.
       */
      exactVariant?: boolean;
      /** The capacity the listing states, when `exactVariant` is false — "128GB". */
      variantCapacity?: string;
      /** `"refurbished"` for a graded unit; absent means new. Never in the cheapest set. */
      condition?: "refurbished";
      /**
       * How firmly the store's title confirmed this is the product.
       *
       * `"high"` shows normally and may take «السعر الأرخص». `"medium"` shows the
       * price under «تطابق محتمل» and is barred from the badge and the delta.
       * `"low"` withholds the price entirely — the card says «لم نتمكن من تأكيد
       * المنتج» and offers the store's own search instead, because a number we
       * cannot attribute to the right product is worse than no number.
       *
       * Absent on offers cached before this existed, and treated as `"high"` so
       * behaviour does not regress while the cache turns over.
       */
      confidence?: "high" | "medium" | "low";
      /**
       * When this price was fetched, epoch ms.
       *
       * Carried so the server-rendered grid can show «سعر مخزن · منذ 21 ساعة» on
       * first paint. It used to be dropped in `toOffer`, which left the age
       * reachable only through `/api/prices` — i.e. only after the shopper
       * clicked. Age is part of a cached price, not a reward for interacting.
       */
      fetchedAt?: number;
      /** True past the TTL — the price is still real, just labelled as stored. */
      stale?: boolean;
    };

export type AvailableOffer = Extract<StoreOffer, { available: true }>;

export function isAvailable(offer: StoreOffer): offer is AvailableOffer {
  return offer.available;
}

export interface ProductWithOffers {
  product: Product;
  /** Always every store, in `STORE_IDS` order. */
  offers: StoreOffer[];
  /** Cheapest in-stock offer by `total`, or null when no store has it. */
  bestOffer: AvailableOffer | null;
  /** SAR saved by picking `bestOffer` over the priciest in-stock offer. */
  maxSaving: number;
  /** How many of the stores actually carry it. */
  availableCount: number;
}

export interface SearchFilters {
  category?: Category;
  /** Brand names as they appear in `Product.brand`. */
  brands?: string[];
  minPrice?: number;
  maxPrice?: number;
}

export interface FacetOption {
  value: string;
  label: string;
  count: number;
}

export interface SearchResult {
  query: string;
  items: ProductWithOffers[];
  /** Total matches before pagination. */
  total: number;
  /** Brands present in the unfiltered match set, for the filter sidebar. */
  brandFacets: FacetOption[];
  /** Categories present in the unfiltered match set. */
  categoryFacets: FacetOption[];
  /** Price range of the unfiltered match set, for the price filter bounds. */
  priceBounds: { min: number; max: number } | null;
  /** Milliseconds spent resolving the query. */
  tookMs: number;
  /** True when the numbers come from the seeded catalogue. */
  isMockData: boolean;
}

export interface SearchOptions extends SearchFilters {
  query: string;
  limit?: number;
  offset?: number;
}

/**
 * The single seam between the app and wherever prices come from.
 * The seeded implementation lives in `src/lib/sources/mock-source.ts`;
 * a database or scraper implementation just has to satisfy this shape.
 */
export interface ProductDataSource {
  readonly isMock: boolean;
  search(options: SearchOptions): Promise<Omit<SearchResult, "query" | "tookMs" | "isMockData">>;
  getById(productId: string): Promise<ProductWithOffers | null>;
  /** Products shown on the home page before the user searches. */
  trending(limit: number): Promise<ProductWithOffers[]>;
  suggestions(query: string, limit: number): Promise<string[]>;
}
