import "server-only";

import { cached, forget } from "../cache";
import { PRODUCTS, CATEGORY_LABELS } from "../products";
import type { Category } from "../types";
import { namesModel, specConflict } from "./validate";

/**
 * Natural-language search: one Gemini call turns a free-form Arabic sentence
 * into store-shaped product names.
 *
 * Everything here is **ephemeral**. A parsed name never enters `PRODUCTS`, is
 * never written to disk, and lives only in the in-process query cache for
 * `SEARCH_CACHE_TTL_SECONDS`. The names then flow through the ordinary price
 * pipeline (`fetchPricesFromStores`) with no relaxation of any guard — a
 * generated name is matched by exactly the rules a catalogue product is.
 *
 * Gated behind `NL_SEARCH_ENABLED`. Off means the route 404s and the home-page
 * button does not render, so the default install is byte-identical to before.
 */

export interface EphemeralProduct {
  /** The store-shaped English name. This *is* the search term. */
  name: string;
  /**
   * Catalogue category, constrained to the `Category` union by the prompt.
   *
   * Asked for because it is the only input `CATEGORY_PRICE_FLOOR` needs to
   * work; without it the per-category price floor goes silent and the global
   * 0.25 is all that guards an ephemeral row. It is never displayed and never
   * used for matching — see `aiPricesFor`.
   */
  category?: Category;
}

export type ParseOutcome =
  | { ok: true; products: EphemeralProduct[] }
  | {
      ok: false;
      reason: "disabled" | "no-key" | "timeout" | "bad-json" | "empty" | "http" | "too-generic";
    };

/**
 * How many generated names one search may price.
 *
 * Each name costs up to one request **per enabled store**, and Amazon serves
 * bot-check shells after roughly ten quick requests (CLAUDE.md, and the reason
 * `SCRAPE_INTERVAL_AMAZON_MS` defaults to 9000). Three names is therefore three
 * Amazon requests per search — under a third of that budget — and the client
 * queue (`priceQueue.ts`) still paces them 5.2s apart, so two searches back to
 * back stay inside it too. Four would exceed the amazon budget on two
 * consecutive searches inside a minute.
 */
export const MAX_EPHEMERAL_PRODUCTS = 3;

const MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const TIMEOUT_MS = Number(process.env.NL_SEARCH_TIMEOUT_MS ?? 12000);

export function nlSearchEnabled(): boolean {
  return process.env.NL_SEARCH_ENABLED === "1";
}

/** Distinct non-empty values of one spec field across the catalogue. */
function specValues(pick: (p: (typeof PRODUCTS)[number]) => string | undefined): string[] {
  return [...new Set(PRODUCTS.map(pick).filter((v): v is string => Boolean(v)))].sort();
}

/**
 * The catalogue's own vocabulary, handed to the model so it cannot invent a
 * spec value that no product in this market is sold with.
 *
 * Derived, not listed: adding a product adds its vocabulary automatically, and
 * there is no second table to drift out of sync with `src/lib/data/`.
 */
function vocabulary() {
  return {
    brands: [...new Set(PRODUCTS.map((p) => p.brand))].sort(),
    categories: Object.keys(CATEGORY_LABELS),
    cpu: specValues((p) => p.specs.cpu),
    gpu: specValues((p) => p.specs.gpu),
    ram: specValues((p) => p.specs.ram),
    display: specValues((p) => p.specs.display),
  };
}

/**
 * Models wrap JSON in ```json fences even when told not to, and even with
 * `responseMimeType: "application/json"` set. Stripping defensively costs two
 * lines; not stripping costs every response.
 */
function stripFences(text: string): string {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return (fenced ? fenced[1] : text).trim();
}

function normalizeQuery(query: string): string {
  return query.trim().replace(/\s+/g, " ").toLowerCase();
}

function buildPrompt(query: string): string {
  const vocab = vocabulary();
  return [
    "You are a product-name resolver for a Saudi price-comparison site.",
    "The shopper describes what they want in Arabic or English. Return the exact",
    "product names that match, written the way an online store writes them in its",
    "search results (English, brand first, model, key spec). The name is used as a",
    "store search term, so its format decides whether anything is found.",
    "",
    "CRITICAL RULES FOR ACCURACY:",
    "1. EVERY NAME MUST STATE A MODEL. A series name (Katana, QuietComfort, Fenix,",
    "   LOQ, Charge) or a model code (WH-1000XM5, Q60D, U8N, GW2790). A brand",
    "   followed only by specifications is NOT a product name and will be discarded:",
    "   'AOC 27\" IPS QHD 165Hz 1ms Gaming Monitor' and 'Samsung 55\" QLED 4K 60Hz",
    "   Smart TV' are the shopper's own words with a brand bolted on. If you cannot",
    "   name the actual model, leave it out.",
    "2. HONOUR EVERY NUMBER THE SHOPPER STATED. A 144Hz request may not be answered",
    "   with a 180Hz product, a 55-inch request not with a 65-inch one. If no real",
    "   model matches the stated figures, return fewer products.",
    "3. PRESERVE SPECIFIC MODEL VARIANTS: Never drop model suffixes, edition letters, or sub-brand tags (e.g., 'S', 'Pro', 'Max', 'Plus', 'SE', 'Slim', 'Ultra') if the shopper provided them.",
    "4. If the user query includes a specific SKU/variant like 'Cloud III Wireless S', the output MUST include 'S'.",
    "",
    `Return AT MOST ${MAX_EPHEMERAL_PRODUCTS} products, the closest matches first.`,
    "Fewer is correct and expected. One real product beats three invented ones, and",
    "an empty list is the right answer to a query too generic to name models.",
    "Use spec values from the vocabulary below when matching catalog attributes, but DO NOT strip unique model suffixes typed by the user.",
    "",
    "Respond with JSON only, no prose, no markdown fences:",
    '{"products":[{"name":"HyperX Cloud III Wireless S Gaming Headset","category":"headphones"}]}',
    "",
    "VOCABULARY",
    `brands: ${vocab.brands.join(", ")}`,
    `categories: ${vocab.categories.join(", ")}`,
    `cpu: ${vocab.cpu.join(" | ")}`,
    `gpu: ${vocab.gpu.join(" | ")}`,
    `ram: ${vocab.ram.join(" | ")}`,
    `display: ${vocab.display.join(" | ")}`,
    "",
    `SHOPPER QUERY: ${query}`,
  ].join("\n");
}

const VALID_CATEGORIES = new Set(Object.keys(CATEGORY_LABELS));

async function callGemini(query: string): Promise<ParseOutcome> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return { ok: false, reason: "no-key" };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
      {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          contents: [{ parts: [{ text: buildPrompt(query) }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
        }),
        signal: controller.signal,
      },
    );

    if (!response.ok) {
      console.warn(`[nl-search] gemini HTTP ${response.status}`, (await response.text()).slice(0, 300));
      return { ok: false, reason: "http" };
    }

    const body = (await response.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    const text = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? "";
    // The raw model output, verbatim, on the server console. This is the only
    // place it exists — it is never cached, never persisted and never sent to
    // the browser, and it is what you read to judge the parse quality.
    console.log(`[nl-search] query=${JSON.stringify(query)} raw=${text}`);

    let parsed: unknown;
    try {
      parsed = JSON.parse(stripFences(text));
    } catch {
      console.warn("[nl-search] unparseable model output", text.slice(0, 300));
      return { ok: false, reason: "bad-json" };
    }

    const rows = (parsed as { products?: unknown }).products;
    if (!Array.isArray(rows)) return { ok: false, reason: "bad-json" };

    const products: EphemeralProduct[] = [];
    const seen = new Set<string>();
    let offered = 0;
    for (const row of rows) {
      const name = typeof row === "object" && row ? (row as { name?: unknown }).name : undefined;
      if (typeof name !== "string" || !name.trim()) continue;
      offered += 1;
      const trimmed = name.trim().slice(0, 120);

      // The prompt states both rules; neither is trusted. A model told to name
      // a model still answers a spec-shaped query with a spec-shaped string,
      // and that string prices exactly like a product.
      if (!namesModel(trimmed)) {
        console.warn(`[nl-search] dropped, no model stated: ${JSON.stringify(trimmed)}`);
        continue;
      }
      const conflict = specConflict(query, trimmed);
      if (conflict) {
        console.warn(`[nl-search] dropped, ${conflict}: ${JSON.stringify(trimmed)}`);
        continue;
      }
      // Two names differing only in punctuation or case are one card, not two.
      const key = trimmed.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
      if (seen.has(key)) continue;
      seen.add(key);

      const category = (row as { category?: unknown }).category;
      products.push({
        name: trimmed,
        category:
          typeof category === "string" && VALID_CATEGORIES.has(category)
            ? (category as Category)
            : undefined,
      });
      if (products.length >= MAX_EPHEMERAL_PRODUCTS) break;
    }

    // "The model returned nothing" and "everything the model returned was a
    // spec sheet" are different answers and the shopper is told which. The
    // second one has an action attached: use the ordinary search.
    if (products.length === 0) return { ok: false, reason: offered > 0 ? "too-generic" : "empty" };
    return { ok: true, products };
  } catch (error) {
    console.warn("[nl-search] gemini call failed", error);
    return { ok: false, reason: "timeout" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Parse a free-form query into ephemeral products, memoised by normalised query.
 *
 * A failure is deliberately **not** cached — `forget` drops the key — so a
 * quota blip or a timeout does not pin an error message in front of every
 * subsequent shopper for the whole TTL.
 */
export async function parseNaturalQuery(query: string): Promise<ParseOutcome> {
  if (!nlSearchEnabled()) return { ok: false, reason: "disabled" };

  const key = `nl-search:${normalizeQuery(query)}`;
  const outcome = await cached(key, () => callGemini(query));
  if (!outcome.ok) forget(key);
  return outcome;
}
