import "server-only";

import { STORES } from "./stores";
import { toLatinQuery } from "./scrape/tokenVariants";
import type { StoreId } from "./types";

/**
 * Builds outbound affiliate URLs on the server.
 *
 * Affiliate tags are read from env vars and never shipped to the browser —
 * the UI links to `/go/<store>?...` and this module resolves the real
 * destination during the redirect (see `src/app/go/[store]/route.ts`).
 */

interface StoreAffiliateConfig {
  /** Template used when we only know the product name. */
  searchTemplate: string;
  /** Template used when we know the store-side product id. */
  productTemplate: string;
  tag: string;
  /** Plain, non-affiliate search URL — the fallback before tags exist. */
  fallbackTemplate: string;
}

const FALLBACK_SEARCH: Record<StoreId, string> = {
  amazon: "https://www.amazon.sa/s?k={query}",
  // Jarir's storefront reads the term from `search=`; `q=` renders an empty
  // "Default Category" page instead of results.
  jarir: "https://www.jarir.com/sa-en/catalogsearch/result?search={query}",
  aliexpress: "https://www.aliexpress.com/w/wholesale-{querySlug}.html?SearchText={query}",
  noon: "https://www.noon.com/saudi-en/search/?q={query}",
  // The term rides in `textSearch=`, which is what extra.com's own search form
  // submits (`<form action="/en-sa/search/"><input name="textSearch">`).
  extra: "https://www.extra.com/en-sa/search/?textSearch={query}",
};

const ENV_PREFIX: Record<StoreId, string> = {
  amazon: "AMAZON",
  jarir: "JARIR",
  aliexpress: "ALIEXPRESS",
  noon: "NOON",
  extra: "EXTRA",
};

function readConfig(storeId: StoreId): StoreAffiliateConfig {
  const prefix = ENV_PREFIX[storeId];
  return {
    searchTemplate: (process.env[`${prefix}_AFFILIATE_URL`] ?? "").trim(),
    productTemplate: (process.env[`${prefix}_PRODUCT_URL`] ?? "").trim(),
    tag: (process.env[`${prefix}_AFFILIATE_TAG`] ?? "").trim(),
    fallbackTemplate: FALLBACK_SEARCH[storeId],
  };
}

/** True once the store's tag has been replaced with a real value. */
export function hasAffiliateTag(storeId: StoreId): boolean {
  const { tag } = readConfig(storeId);
  return tag.length > 0 && !tag.startsWith("ADD_YOUR_");
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");
}

function fillTemplate(
  template: string,
  values: { query: string; id: string; tag: string; url: string },
): string {
  /**
   * Outbound search terms go out in English.
   *
   * Every `FALLBACK_SEARCH` destination is an English storefront
   * (`amazon.sa/s`, `jarir.com/sa-en`, `noon.com/saudi-en`), and a shopper
   * following the link should land on results, not on an Arabic term the
   * English catalogue does not index. The `?p=` path already resolves to the
   * catalogue's English name in `/go/[store]`; this covers the raw `?q=`
   * fallback, which is the only way an Arabic term can still reach a store.
   */
  const query = toLatinQuery(values.query);
  return template
    .replaceAll("{query}", encodeURIComponent(query))
    .replaceAll("{queryPlus}", encodeURIComponent(query).replaceAll("%20", "+"))
    .replaceAll("{querySlug}", slugify(query))
    .replaceAll("{id}", encodeURIComponent(values.id))
    .replaceAll("{tag}", encodeURIComponent(values.tag))
    .replaceAll("{urlEncoded}", encodeURIComponent(values.url))
    .replaceAll("{url}", values.url);
}

/**
 * Strips placeholders that could not be filled, so a missing tag degrades to a
 * working plain link instead of `...&tag=` or a literal `{tag}` in the URL.
 */
function cleanUnresolved(url: string): string {
  return url
    .replace(/[?&][^?&=]+=(\{[a-zA-Z]+\})?(?=($|[?&]))/g, "")
    .replace(/\{[a-zA-Z]+\}/g, "")
    .replace(/\?&/, "?")
    .replace(/&&+/g, "&")
    .replace(/[?&]$/, "");
}

export interface AffiliateLinkInput {
  storeId: StoreId;
  /** Product name used as the search term on the destination store. */
  query: string;
  /** Store-side SKU / ASIN, when the data source knows one. */
  externalId?: string;
}

/**
 * Resolves the final outbound URL for a store.
 *
 * Order of preference: product template (needs an id) → search template →
 * plain store search. The tag is only injected when it looks real, so the
 * MVP still links out correctly with placeholder env values.
 */
export function buildAffiliateUrl({ storeId, query, externalId }: AffiliateLinkInput): string {
  const config = readConfig(storeId);
  const tagIsReal = config.tag.length > 0 && !config.tag.startsWith("ADD_YOUR_");
  const tag = tagIsReal ? config.tag : "";

  const plainUrl = fillTemplate(config.fallbackTemplate, {
    query,
    id: externalId ?? "",
    tag: "",
    url: STORES[storeId].domain,
  });

  const template =
    externalId && config.productTemplate
      ? config.productTemplate
      : config.searchTemplate || config.fallbackTemplate;

  const filled = fillTemplate(template, {
    query,
    id: externalId ?? "",
    tag,
    url: plainUrl,
  });

  const cleaned = cleanUnresolved(filled);
  return isSafeHttpUrl(cleaned) ? cleaned : cleanUnresolved(plainUrl);
}

function isSafeHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}
