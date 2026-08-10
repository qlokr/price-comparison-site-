import Image from "next/image";

import { productImage } from "@/lib/format";
import { pickStorePhoto } from "@/lib/storeImageHosts";
import { isAvailable } from "@/lib/types";
import type { Product, StoreOffer } from "@/lib/types";

/**
 * Whether a store's own photography may be rendered.
 *
 * Unset by default, and that is a rights decision rather than a performance
 * one — CLAUDE.md lists "real assets need rights from each store" under
 * constraints to preserve, and a flag is how this project has always expressed
 * "the code is ready, a human has not said yes". `NEXT_PUBLIC_` because the
 * live price grid is a client component and would otherwise disagree with the
 * server-rendered one about whether a photo exists, which is the exact defect
 * `PriceBlock` and `OfferNotes` were extracted to stop.
 *
 * A **literal** `process.env.…` read: Next inlines those at build time and a
 * computed lookup is `undefined` in the browser, indistinguishable from unset.
 */
const STORE_IMAGES_ENABLED = process.env.NEXT_PUBLIC_STORE_IMAGES === "1";

/**
 * The best available photo for this product, Amazon first.
 *
 * The ordering and the render guard both live in `storeImageHosts.ts`, shared
 * with the live grid — a second copy here is how the cached card and the live
 * card start disagreeing about which photo a product has.
 *
 * `isRenderableStoreImage` inside `pickStorePhoto` is what keeps an unlisted
 * host from reaching `next/image`, which does not error on one: it renders a
 * URL the optimiser answers `400`, and the shopper gets a broken-image glyph
 * instead of the tile.
 */
function storePhoto(offers: StoreOffer[] | undefined): string | undefined {
  if (!STORE_IMAGES_ENABLED || !offers) return undefined;
  return pickStorePhoto(offers.filter(isAvailable));
}

/**
 * The alt text, which is the whole accessibility and SEO story for this element.
 *
 * `alt={product.name}` was the old value and it is a caption, not a
 * description: a screen reader announced «Apple iPhone 16 128GB» and a crawler
 * read a string already present in the `<h2>` two lines below. This states what
 * the image *is* — the product, its category, in Arabic, the page's language —
 * so it adds information at both ends instead of repeating the heading.
 *
 * The product name stays in Latin inside it because that is how it is printed
 * on the box and how the stores list it; see the `<bdi>` note in `ProductCard`.
 */
function altText(product: Product): string {
  return `${product.name} — ${product.type} من ${product.brand}`;
}

/**
 * A product's image, from whichever source exists.
 *
 * Two sources, one box, and the box never changes size — which is what keeps
 * this off the CLS budget the price grid was measured against. A store photo
 * is a cutout on white, so it gets a white pad and `object-contain`: without
 * those, mixed sources read as a broken grid on the dark theme (a bright
 * square) and a portrait photo of a monitor crops to its own bezel.
 *
 * The generated tile is not a "fallback" in the apologetic sense. It is the
 * default state of most cells — a price is only fetched for products someone
 * asked about — and it is measured for contrast across all 360 hues
 * (`TILE_BANDS`, pinned by `test:scrape`).
 */
export function ProductThumb({
  product,
  offers,
  livePhoto,
  className = "h-20 w-20 sm:h-24 sm:w-24",
}: {
  product: Product;
  offers?: StoreOffer[];
  /**
   * A photo that arrived with a **live** price, after this card was rendered.
   *
   * Without it a fresh search shows no photograph at all: the server can only
   * render what the price cache already holds, and the whole point of a new
   * search is products nobody has fetched yet. The live fetch the page already
   * makes carries `imageUrl` in the same payload as the price — it was simply
   * being dropped at the client type boundary, the same place `wasPrice` died.
   *
   * So this costs **no extra request**. It takes precedence over the cached
   * photo because it is the newer answer from the same source.
   *
   * Getting this wrong is the "«تحديث الأسعار» had to be clicked twice" defect
   * in a different coat — without it, a picture only appears on your *second*
   * search for the same product, which reads as a reward for interacting.
   */
  livePhoto?: string;
  className?: string;
}) {
  const photo = livePhoto ?? storePhoto(offers);
  const alt = altText(product);
  const tile = productImage(product.id, product.brand, product.category);

  if (photo) {
    return (
      <div
        className={`relative shrink-0 self-start overflow-hidden rounded-2xl border bg-white ${className}`}
      >
        <Image
          /**
           * Keyed on the URL so a photo arriving *after* first paint remounts
           * the element and replays `settle`.
           *
           * Without the key React reuses the node and only swaps `src`, so the
           * animation — which runs on mount — never fires and the picture
           * replaces the tile in a single frame. A 0ms state change is the
           * anti-pattern the UX rules name directly, and it is worst in exactly
           * this case: the swap happens seconds after the card settled, with no
           * input from the shopper, so an instant one reads as a glitch.
           */
          key={photo}
          src={photo}
          alt={alt}
          fill
          // The box is 80px, 96px past the `sm` breakpoint. Stating it stops
          // the optimiser generating and the browser downloading a 640px copy
          // for a thumbnail, which is the default when `sizes` is omitted.
          sizes="(min-width: 640px) 96px, 80px"
          /**
           * The generated tile **is** the placeholder.
           *
           * `next/image` paints nothing until the remote bytes arrive, so the
           * box went tile → blank → photo: the one visibly broken frame in the
           * whole sequence, and the longest one on a slow connection. Handing
           * it the tile as `blurDataURL` closes that gap with an asset the card
           * has already generated — no skeleton element, no second network
           * request, and the product keeps its brand colour throughout instead
           * of flashing white.
           *
           * It also covers the failure the host allowlist cannot: a URL on an
           * allowed host that 404s leaves the placeholder in place rather than
           * an empty white square.
           */
          placeholder="blur"
          blurDataURL={tile}
          className="settle object-contain p-1.5"
          // Never above the fold in a way that matters: the search field is,
          // and a results page paints its first card below it.
          loading="lazy"
        />
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- locally generated SVG data URI; nothing for the optimiser to do
    <img
      src={tile}
      alt={alt}
      width={96}
      height={96}
      loading="lazy"
      decoding="async"
      className={`shrink-0 self-start rounded-2xl ${className}`}
    />
  );
}
