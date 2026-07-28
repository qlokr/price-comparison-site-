import { NextResponse, type NextRequest } from "next/server";

import type { StoreId } from "@/lib/types";

import { getProduct } from "@/lib/data-source";
import { fetchPricesFromStores } from "@/lib/scrape/priceFetcher";
import { isPriceCached, priceCacheStats } from "@/lib/scrape/priceCache";
import { enabledScrapeStores } from "@/lib/scrape/storeSelectors";
import { STORE_SKUS } from "@/lib/data/store-skus";

/**
 * Live price endpoint:
 *   `/api/prices?q=iPhone 16 Pro`
 *   `/api/prices?p=<productId>`     — resolves the name from the catalogue
 *   `/api/prices?q=...&force=1`     — bypasses the cache (the refresh button)
 *
 * Scraping is slow (seconds, not milliseconds), so this is deliberately a
 * separate endpoint rather than something `/api/search` waits on. Pages render
 * instantly from the seeded catalogue; live prices arrive after, if enabled.
 *
 * Two independent rate limits apply:
 *   • per-caller here, so one client cannot drive our outbound traffic;
 *   • per-store in `rateLimiter.ts`, which is what the stores actually feel.
 */

export const dynamic = "force-dynamic";

/** Per-IP spacing, per spec: 1 request / 5s. */
const CALLER_INTERVAL_MS = 5000;
const CALLER_LIMIT = 500;

const callers = new Map<string, number>();

function rateLimitCaller(key: string): number {
  const now = Date.now();
  const last = callers.get(key);

  if (last !== undefined && now - last < CALLER_INTERVAL_MS) {
    return CALLER_INTERVAL_MS - (now - last);
  }

  if (callers.size >= CALLER_LIMIT) {
    for (const [ip, seen] of callers) {
      if (now - seen > CALLER_INTERVAL_MS * 10) callers.delete(ip);
    }
    if (callers.size >= CALLER_LIMIT) {
      const oldest = callers.keys().next();
      if (!oldest.done) callers.delete(oldest.value);
    }
  }

  callers.set(key, now);
  return 0;
}

function callerKey(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0].trim() || request.headers.get("x-real-ip") || "unknown";
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const productId = (params.get("p") ?? "").trim();
  let query = (params.get("q") ?? "").trim();
  let skus: Partial<Record<StoreId, string>> = {};
  /**
   * Catalogue reference price, forwarded to the price-sanity guard.
   *
   * Never rendered and never compared to a store's price for the shopper —
   * `basePrice` is reference metadata (CLAUDE.md), not a quote. It exists here
   * only so a listing priced at a fraction of the real product can be rejected
   * before it reaches the UI: AliExpress once answered a ~4,000 SAR MacBook Air
   * with an 8.58 SAR parts listing that scored a perfect title match.
   *
   * Only available on the `?p=` path. `?q=` has no catalogue entry to consult,
   * so it falls back to `selectBest`'s reference-free outlier guard.
   */
  let referencePrice: number | undefined;
  /** The product's one required token — see `explainMatch`. `?q=` has none. */
  let baseModel: string | undefined;
  /** Catalogue category, for the per-category price floor. */
  let category: string | undefined;

  if (!query && !productId) {
    return NextResponse.json(
      { error: "يجب تحديد اسم المنتج 'q' أو معرّف المنتج 'p'" },
      { status: 400 },
    );
  }
  if (query.length > 120) {
    return NextResponse.json({ error: "اسم المنتج طويل جداً (الحد 120 حرفاً)" }, { status: 400 });
  }

  // A product id gives us the exact English name, which matches store listings
  // far better than whatever the user typed.
  if (productId) {
    const product = await getProduct(productId);
    if (!product) {
      return NextResponse.json({ error: "المنتج غير موجود" }, { status: 404 });
    }
    query = product.product.name;
    referencePrice = product.product.basePrice;
    baseModel = product.product.baseModel;
    category = product.product.category;
    // Known SKUs switch each store to the exact product-page path.
    skus = STORE_SKUS[productId] ?? {};
  }

  const enabled = enabledScrapeStores();
  const force = params.get("force") === "1";

  // The caller limit exists to throttle *outbound* traffic. A request every
  // store can answer from cache costs the stores nothing, so charging it
  // against the limit would only break the page's automatic fill-in on a
  // revisit — 20 cached products would 429 nineteen times.
  // `isPriceCached` is async now, so this must resolve before `.every()`:
  // a bare `.every(s => isPriceCached(s, q))` tests promises, which are always
  // truthy, and would silently mark every request as cache-served — disabling
  // the caller rate limit entirely.
  const cachedPerStore = force
    ? []
    : await Promise.all(enabled.map((storeId) => isPriceCached(storeId, query)));
  const servedFromCache = !force && cachedPerStore.every(Boolean);

  // The client paces itself off this. It must reflect whether the *limit was
  // charged*, not whether a store was contacted — those differ whenever every
  // store is in back-off, and the mismatch caused a 429 storm: the server
  // charged each request while the client saw "no network used" and fired the
  // next one immediately.
  const chargedRateLimit = !servedFromCache;

  if (!servedFromCache) {
    const waitMs = rateLimitCaller(callerKey(request));
    if (waitMs > 0) {
      return NextResponse.json(
        {
          error: "طلبات كثيرة جداً. حاول مرة أخرى بعد قليل.",
          retryAfterMs: waitMs,
        },
        {
          status: 429,
          headers: {
            "Retry-After": String(Math.ceil(waitMs / 1000)),
            "Cache-Control": "no-store",
          },
        },
      );
    }
  }

  /**
   * `?stream=1` — newline-delimited JSON, one line per store as it answers.
   *
   * Stores answer at wildly different speeds: Jarir's JSON API in ~340ms, a
   * blocked store only after its full 8s timeout. Returning a single object
   * made every card wait for the slowest, so a price ready in under a second
   * stayed invisible for eight. Each line is a complete `StoreFetchResult`; a
   * final line carries the summary.
   *
   * NDJSON rather than SSE: the payload is one-way and the client is `fetch`,
   * so `EventSource`'s reconnection machinery would buy nothing.
   */
  if (params.get("stream") === "1") {
    const encoder = new TextEncoder();
    const enabledStores = enabled;

    /**
     * Fires when the browser goes away — a navigation, a closed tab, a reload.
     *
     * Both sources are wired because they fail in different situations:
     * `request.signal` covers the connection dropping, and the stream's own
     * `cancel()` covers the reader being released. Whichever arrives first
     * aborts the same controller, and `AbortController.abort()` is idempotent
     * so the second one is free.
     *
     * Without this the server finished every abandoned lookup in full: four
     * stores, each paced seconds apart, for a page that no longer exists —
     * while the next search waited behind it.
     */
    const abort = new AbortController();
    request.signal.addEventListener("abort", () => abort.abort(), { once: true });

    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (payload: unknown) => {
          controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
        };

        // Header first, so the client can render store columns before any
        // price exists rather than waiting to learn which stores are on.
        send({ type: "start", query, scrapingEnabled: enabledStores.length > 0, enabledStores, chargedRateLimit });

        try {
          const report = await fetchPricesFromStores(query, {
            force,
            skus,
            referencePrice,
            baseModel,
            category,
            signal: abort.signal,
            onResult: (result) => send({ type: "result", result }),
          });
          send({ type: "done", tookMs: report.tookMs, successCount: report.successCount, cache: priceCacheStats() });
        } catch (error) {
          console.error("[api/prices] stream failed", error);
          send({ type: "error", error: "تعذّر جلب الأسعار المباشرة" });
        } finally {
          controller.close();
        }
      },
      /**
       * The reader was released — the client is gone. Aborting here is what
       * makes in-flight store fetches stop rather than run to completion, and
       * it releases the host slot and pacing slot immediately instead of after
       * the full timeout.
       */
      cancel() {
        abort.abort();
      },
    });

    return new Response(body, {
      headers: {
        "content-type": "application/x-ndjson; charset=utf-8",
        "cache-control": "no-store",
        // Proxies that buffer would defeat the entire point of streaming.
        "x-accel-buffering": "no",
      },
    });
  }

  try {
    const report = await fetchPricesFromStores(query, { force, skus, referencePrice });

    return NextResponse.json(
      {
        ...report,
        // Makes the "no prices" case self-explanatory instead of looking broken:
        // with no store opted in, every result is `reason: "disabled"`.
        scrapingEnabled: enabled.length > 0,
        enabledStores: enabled,
        /** Whether this request consumed a caller slot — the client paces on it. */
        chargedRateLimit,
        cache: priceCacheStats(),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("[api/prices] failed", error);
    return NextResponse.json({ error: "تعذّر جلب الأسعار المباشرة" }, { status: 500 });
  }
}
