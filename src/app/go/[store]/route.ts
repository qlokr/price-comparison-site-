import { NextResponse, type NextRequest } from "next/server";

import { recordClick } from "@/lib/analytics";
import { buildAffiliateUrl } from "@/lib/affiliate";
import { getProduct } from "@/lib/data-source";
import { isStoreId } from "@/lib/stores";
import { skuFor } from "@/lib/data/store-skus";

/**
 * Outbound affiliate redirect: `/go/amazon?q=iPhone+16+Pro&p=iphone-16-pro-128`
 *
 * Doing the hop server-side means (a) affiliate tags stay out of the HTML,
 * (b) every click is trackable, and (c) affiliate URL formats can change
 * without touching the UI.
 */

// Never cached: the click has to reach `recordClick` every time.
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest, context: { params: Promise<{ store: string }> }) {
  const { store } = await context.params;

  if (!isStoreId(store)) {
    return NextResponse.json({ error: `Unknown store "${store}"` }, { status: 404 });
  }

  const productId = request.nextUrl.searchParams.get("p") ?? undefined;
  let query = (request.nextUrl.searchParams.get("q") ?? "").trim();
  let externalId: string | undefined;

  // A product id is more trustworthy than a client-supplied query string: use
  // the catalogue's own name and the store's SKU when we can resolve it.
  if (productId) {
    // A hand-verified SKU works even when no price has been fetched, so deep
    // links do not depend on scraping having run.
    externalId = skuFor(productId, store);

    try {
      const resolved = await getProduct(productId);
      if (resolved) {
        query = resolved.product.name;
        if (!externalId) {
          const offer = resolved.offers.find((candidate) => candidate.storeId === store);
          externalId = offer?.available ? offer.externalId : undefined;
        }
      }
    } catch (error) {
      console.error("[go] product lookup failed; falling back to query", error);
    }
  }

  if (!query) {
    return NextResponse.json({ error: "Missing product query" }, { status: 400 });
  }

  const destination = buildAffiliateUrl({ storeId: store, query, externalId });

  recordClick({
    storeId: store,
    query,
    productId,
    destination,
    referer: request.headers.get("referer") ?? undefined,
    at: Date.now(),
  });

  return NextResponse.redirect(destination, {
    status: 302,
    headers: { "Cache-Control": "no-store" },
  });
}
