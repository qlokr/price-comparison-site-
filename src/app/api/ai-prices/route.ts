import { NextResponse, type NextRequest } from "next/server";

import { fetchPricesFromStores } from "@/lib/scrape/priceFetcher";
import { enabledScrapeStores } from "@/lib/scrape/storeSelectors";
import { nlSearchEnabled } from "@/lib/ai/nlSearch";
import { modelToken } from "@/lib/ai/validate";
import { CATEGORY_LABELS } from "@/lib/products";

/**
 * Live prices for one **ephemeral** (AI-generated) product name.
 *
 * Deliberately a separate route from `/api/prices` rather than a new parameter
 * on it: that endpoint is what the ordinary results page calls, and this
 * feature ships without touching a byte of it. It calls the same
 * `fetchPricesFromStores` with the same guards — the only difference is that an
 * ephemeral name has no catalogue entry behind it, so it carries no
 * `referencePrice` and no `baseModel`. That is the pre-existing `?q=` path's
 * behaviour, not a relaxation introduced here: `selectBest`'s reference-free
 * outlier guard and the global price-sanity floor still apply, and the
 * confidence bar is unchanged.
 *
 * 404s when `NL_SEARCH_ENABLED` is off, so the feature has no reachable surface
 * by default.
 */

export const dynamic = "force-dynamic";

const CALLER_INTERVAL_MS = 5000;
const callers = new Map<string, number>();

function rateLimit(key: string): number {
  const now = Date.now();
  const last = callers.get(key);
  if (last !== undefined && now - last < CALLER_INTERVAL_MS) {
    return CALLER_INTERVAL_MS - (now - last);
  }
  if (callers.size > 500) callers.clear();
  callers.set(key, now);
  return 0;
}

export async function GET(request: NextRequest) {
  if (!nlSearchEnabled()) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }

  const params = request.nextUrl.searchParams;
  const query = (params.get("q") ?? "").trim();
  const rawCategory = params.get("category") ?? "";
  // Only a real catalogue category reaches the per-category price floor; an
  // unknown value is dropped rather than trusted.
  const category = rawCategory in CATEGORY_LABELS ? rawCategory : undefined;

  if (!query) return NextResponse.json({ error: "q مطلوب" }, { status: 400 });
  if (query.length > 120) {
    return NextResponse.json({ error: "اسم المنتج طويل جداً" }, { status: 400 });
  }

  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    request.headers.get("x-real-ip") ||
    "unknown";
  const waitMs = rateLimit(ip);
  if (waitMs > 0) {
    return NextResponse.json(
      { error: "طلبات كثيرة جداً. حاول مرة أخرى بعد قليل.", retryAfterMs: waitMs },
      { status: 429, headers: { "Retry-After": String(Math.ceil(waitMs / 1000)) } },
    );
  }

  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort(), { once: true });

  try {
    const report = await fetchPricesFromStores(query, {
      category,
      /**
       * The one token a store's title must state, derived from the generated
       * name — see `modelToken`.
       *
       * This is the AI path's largest single defect, measured: an ephemeral
       * product is a catalogue product minus `basePrice` and `baseModel`, and
       * `npm run diag:guards` runs every catalogue product against every
       * captured page both ways. Without the two fields the selection prices
       * **304** cells where the catalogue prices 176, and **129** of them pick a
       * row the catalogue run rejected — 125 of those on `base-model` alone,
       * 4 on price sanity. None of the 129 is hand-classified `accept`; 24 are
       * hand-classified `reject`. `Honor Watch 5` took an `Echo Dot (5th Gen)`,
       * `Fujifilm X-T5 Body` took the same Echo Dot, `Apple Pencil (USB-C)`
       * took `EarPods (USB-C)`.
       *
       * `fetchPricesFromStores` has always accepted the field; this route
       * simply never passed one. So the fix touches no matcher rule, no
       * scraper and no other caller — the ordinary results page keeps passing
       * the catalogue's own hand-picked token exactly as before, and this can
       * only ever *add* a rejection on one route.
       *
       * `undefined` for a name with no derivable line word, which is the
       * behaviour this route had for every name until now.
       */
      baseModel: modelToken(query),
      signal: abort.signal,
    });
    return NextResponse.json(
      {
        ...report,
        scrapingEnabled: enabledScrapeStores().length > 0,
        enabledStores: enabledScrapeStores(),
        chargedRateLimit: true,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("[api/ai-prices] failed", error);
    return NextResponse.json({ error: "تعذّر جلب الأسعار المباشرة" }, { status: 500 });
  }
}
