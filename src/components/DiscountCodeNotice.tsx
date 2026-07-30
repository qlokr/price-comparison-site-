"use client";

import { useState } from "react";

import { storeNameAr } from "@/lib/stores";
import type { StoreId } from "@/lib/types";

/**
 * Public discount codes, one per store, from the environment.
 *
 * **The `NEXT_PUBLIC_` prefix is load-bearing.** The live grid
 * (`LiveStoreCard`) is a client component, so a server-only `NOON_DISCOUNT_CODE`
 * would render this notice on the cached grid and silently omit it on the live
 * one — the same offer in two shapes, which is precisely the defect `PriceBlock`
 * and `OfferNotes` were extracted to prevent. A promo code is public by
 * definition: it ships in the HTML either way, so there is nothing to protect by
 * keeping it server-side, and one source of truth is worth more.
 *
 * Adding a store is adding a line. The access has to be a **literal**
 * `process.env.NEXT_PUBLIC_…`: Next inlines those at build time, and a computed
 * `process.env[name]` is `undefined` in the browser — which would look exactly
 * like an unset code.
 */
const CODES: Partial<Record<StoreId, string | undefined>> = {
  noon: process.env.NEXT_PUBLIC_NOON_DISCOUNT_CODE,
};

/** The store's code, or `undefined` when none is configured. */
export function discountCodeFor(storeId: StoreId): string | undefined {
  const code = CODES[storeId]?.trim();
  return code ? code : undefined;
}

/**
 * A discount code the shopper can copy, above the price on the store's card.
 *
 * Renders **nothing** — not an empty box, not a margin — when the store has no
 * code, so the card is byte-identical to before for the other stores. Rendered
 * only inside the branch that has a real price, so it never appears on an empty,
 * withheld or unavailable cell.
 *
 * Deliberately quiet: dashed border on the muted surface, 11px, no colour of its
 * own. «السعر الأرخص» and the green treatment stay reserved for the cheapest
 * offer, and this is a hint next to the price, not a second call to action.
 *
 * It says only what the code is. No percentage, no conditions, no expiry — none
 * of that is known here, and «خصم 20%» is a claim a shopper can check.
 *
 * Zero layout shift by construction: the button is full-width, one line, with a
 * fixed `leading-5`, and the confirmation **replaces** the label inside that same
 * box. Nothing around it moves, and there is no reserved-then-filled gap because
 * the notice is in the first paint that has the price.
 */
export function DiscountCodeNotice({ storeId }: { storeId: StoreId }) {
  const code = discountCodeFor(storeId);
  const [copied, setCopied] = useState(false);

  if (!code) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable or refused (insecure origin, older browser, denied
      // permission). Stay silent rather than confirm a copy that did not happen;
      // the code is still on screen to read.
    }
  };

  return (
    <button
      type="button"
      onClick={copy}
      // `justify-center` and a full-width box, so the two states occupy exactly
      // the same rectangle. `leading-5` rather than the default, because a line
      // height that follows the font size differs between them by a pixel.
      className="mt-2 flex w-full items-center justify-center gap-1 rounded-lg border border-dashed bg-[var(--surface-muted)] px-2 py-1 text-[11px] leading-5 transition hover:border-brand-300"
      aria-label={`انسخ كود خصم ${storeNameAr(storeId)}: ${code}`}
    >
      {/**
       * The label truncates and the code never does.
       *
       * Five cards across a 1280px grid leaves each one ~148px, and a single
       * `truncate` on the whole line clipped the code itself — «كود خصم نون:
       * ‎…OSE», a discount code that cannot be read or typed and copies
       * something the shopper cannot verify. So the label gets `min-w-0` and
       * yields first, and the code is `shrink-0`.
       *
       * The store name is not in the label for the same reason: it is already
       * on the badge two rows above, and spending 40px repeating it is what
       * made the code clip. It stays in `aria-label`, where there is no width.
       */}
      <span aria-live="polite" className="flex min-w-0 items-center gap-1 text-muted">
        {copied ? (
          "تم النسخ"
        ) : (
          <>
            <span className="min-w-0 truncate">كود خصم:</span>
            {/* Latin inside an Arabic line, isolated for the same reason prices
                are — otherwise a neighbouring mark reorders around the token. */}
            <span className="ltr-nums shrink-0 font-bold text-[var(--text)]">{code}</span>
          </>
        )}
      </span>
    </button>
  );
}
