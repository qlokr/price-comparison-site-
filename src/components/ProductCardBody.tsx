"use client";

import { useCallback, useState } from "react";

import { PriceSection } from "./PriceSection";
import { ProductThumb } from "./ProductThumb";
import type { ProductWithOffers } from "@/lib/types";

/**
 * The one piece of a result card that has to be a client component.
 *
 * ## Why anything moved at all
 *
 * The thumbnail is in the card header and the live prices are in the footer
 * panel, several DOM levels apart, and a photo that arrives with a live price
 * has to travel from the second to the first. React's answer is to own the
 * state at the nearest common parent — that parent is this component.
 *
 * The alternative shapes were worse. A module-level event bus keyed by product
 * id avoids the wrapper and reintroduces exactly the cross-page-lifetime
 * problem `priceQueue.ts` had to grow generations to fix. Making `ProductCard`
 * itself a client component would pull `storeSelectors.ts` — the whole scrape
 * configuration — into the browser bundle for one boolean.
 *
 * ## Why it costs almost nothing
 *
 * The middle of the card — badges, title, spec list — comes through as
 * `children`, so it is still **server-rendered** and ships as inert markup
 * rather than as client JSX. This component adds one `useState` and one
 * callback; the layout it wraps is byte-identical to the one it replaced, which
 * is what keeps the measured CLS numbers valid.
 *
 * ## Why the photo is not simply awaited
 *
 * A fresh search is, by definition, products nobody has fetched. The server can
 * only render what the price cache holds, so on a new query every card would
 * show the generated tile — and the picture would appear on your *second*
 * search for the same product. That is the «تحديث الأسعار» defect wearing a
 * different coat: an outcome that reads as a reward for interacting rather than
 * as the product working. The live fetch the page already makes carries the
 * photo in the same payload as the price, so showing it immediately costs no
 * request at all.
 */
export function ProductCardBody({
  item,
  autoFetch,
  children,
}: {
  item: ProductWithOffers;
  autoFetch: boolean;
  children: React.ReactNode;
}) {
  const [livePhoto, setLivePhoto] = useState<string | undefined>(undefined);

  // Stable identity: `PriceSection` lists this in an effect's dependencies, and
  // a fresh function each render would re-run the scan on every state change.
  const handlePhoto = useCallback((url: string) => setLivePhoto(url), []);

  return (
    <>
      <div className="flex flex-col gap-4 p-4 sm:flex-row sm:p-5">
        <ProductThumb product={item.product} offers={item.offers} livePhoto={livePhoto} />
        <div className="min-w-0 flex-1">{children}</div>
      </div>

      <div className="border-t bg-[var(--surface-muted)]/60 p-4 sm:p-5">
        <PriceSection item={item} autoFetch={autoFetch} onPhoto={handlePhoto} />
      </div>
    </>
  );
}
