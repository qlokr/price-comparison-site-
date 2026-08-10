import type { NextConfig } from "next";

import { STORE_IMAGE_HOSTS } from "./src/lib/storeImageHosts";

/**
 * Where a product photo may come from.
 *
 * The stores return an `imageUrl` on every search row and the pipeline has
 * been caching it all along; until recently nothing rendered it, so this list
 * was empty and any attempt to would have thrown at build time.
 *
 * **The hostnames live in `src/lib/storeImageHosts.ts` and are imported by
 * `ProductThumb` too.** Two copies would drift, and the drift is invisible:
 * a host missing from this list does not throw or log — `next/image` emits a
 * URL the optimiser answers with `400`, and the card shows a broken-image
 * glyph. That already happened once, with a Jarir hostname written from memory.
 *
 * Two properties this preserves, both of which the old empty list was
 * protecting by accident:
 *
 *  • **The browser still makes no third-party request.** `next/image` fetches
 *    the original on the server and serves an optimised copy from our own
 *    origin, so a shopper's IP is never handed to a store's CDN and no
 *    third-party cookie is set. That is a stronger guarantee than the data
 *    URIs gave, not a weaker one.
 *  • **It is still opt-in.** `NEXT_PUBLIC_STORE_IMAGES` is unset by default and
 *    `ProductThumb` renders the generated tile without it. Hotlinking a store's
 *    photography is a rights question of the same class as scraping, and
 *    CLAUDE.md is explicit that those are not decided in code.
 */
const nextConfig: NextConfig = {
  reactStrictMode: true,
  images: {
    remotePatterns: STORE_IMAGE_HOSTS.map((hostname) => ({
      protocol: "https" as const,
      hostname,
    })),
    /**
     * The widths the optimiser is allowed to generate.
     *
     * Trimmed from Next's defaults because this site asks for exactly one image
     * box — an 80/96px card thumbnail — and every unused entry in this list is
     * a cache key a crawler can walk. `formats` puts AVIF first: a product
     * photo on a 3G phone is the largest thing on a results page.
     */
    deviceSizes: [640, 828, 1080, 1920],
    imageSizes: [48, 96, 192],
    formats: ["image/avif", "image/webp"],
    // A store's photo URL is stable for far longer than the price beside it.
    minimumCacheTTL: 60 * 60 * 24 * 7,
  },
};

export default nextConfig;
