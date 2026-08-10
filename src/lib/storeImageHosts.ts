/**
 * The image CDNs a store product photo may be served from.
 *
 * **Every hostname here was measured, not recalled.** The first version of this
 * list was written from memory and had `cdn.jarir.com`; Jarir actually serves
 * `ak-asset.jarir.com`, so all 244 captured Jarir rows carried a URL that
 * `next/image` rejected with a 400 — a **broken image** on the card, which is
 * strictly worse than the tile it replaced. Measured over the 63 captures on
 * disk, through the production extraction path:
 *
 *   amazon   572/572 rows  m.media-amazon.com
 *   extra    393/393 rows  media.extra.com
 *   jarir    244/244 rows  ak-asset.jarir.com
 *   noon     679/679 rows  f.nooncdn.com
 *
 * AliExpress is **deliberately absent**: there are no AliExpress captures, so
 * its host is unmeasured, and a guess here is the exact defect above. Its
 * photos will fall back to the generated tile until someone captures a page —
 * which is the honest state rather than a silent breakage.
 *
 * This module is imported by **both** `next.config.ts` (to build
 * `remotePatterns`) and `ProductThumb` (to reject a URL before rendering it),
 * so the optimiser's allowlist and the component's expectation cannot drift.
 * Two copies of this list is how a store's CDN change becomes a page of broken
 * images instead of a page of tiles.
 *
 * Keep it dependency-free — `next.config.ts` is evaluated before the app is
 * built, so anything imported here is loaded in that context too.
 */
export const STORE_IMAGE_HOSTS = [
  "m.media-amazon.com",
  "media.extra.com",
  "ak-asset.jarir.com",
  "f.nooncdn.com",
] as const;

/**
 * Whether this URL is one `next/image` will actually accept.
 *
 * The guard exists because the failure it prevents is invisible until a
 * shopper looks: an unlisted host does not throw, does not log, and does not
 * fall back — `next/image` renders an `<img>` pointing at `/_next/image?url=…`
 * which answers `400`, and the card shows the browser's broken-image glyph.
 * Checking first turns that into the tile, which is the correct answer for "we
 * have no usable photo".
 *
 * So a store changing its CDN, or a host nobody has measured yet, costs a
 * generated tile rather than a broken card — and the list above stays the only
 * thing that has to be right.
 *
 * Rejects on whitespace as well. `pickAttr` reads `data-srcset` among its
 * candidate attributes, and a srcset is `"url 1x, url2 2x"` — not a URL. No
 * captured row currently takes that path, but `new URL()` would happily encode
 * the space and produce a 404 rather than an error.
 */
export function isRenderableStoreImage(url: string | undefined): url is string {
  if (!url || /\s/.test(url)) return false;
  try {
    const { protocol, hostname } = new URL(url);
    return protocol === "https:" && (STORE_IMAGE_HOSTS as readonly string[]).includes(hostname);
  } catch {
    return false;
  }
}

/**
 * Which store's photograph to show, in order.
 *
 * **Amazon first, and the fallback chain is deliberate.** A shopper cannot tell
 * which CDN served an individual photo — but they can tell on a *page*. Amazon
 * shoots on white with consistent framing, so a grid sourced Amazon-first reads
 * as one set rather than four studios, and Amazon carries the broadest
 * catalogue so it wins most rows anyway.
 *
 * It is an ordering and **not a filter**, because the complaint that started
 * this was pictures going missing. Amazon-only would delete the noon, Jarir and
 * eXtra photos and make that strictly worse. **For strict Amazon-only, cut this
 * to `["amazon"]`** — `pickStorePhoto` needs no other change.
 *
 * AliExpress is absent for the same reason it is absent from the host list
 * above: no capture, so no measured hostname, so its URL fails the guard.
 */
export const PHOTO_STORE_ORDER = ["amazon", "noon", "jarir", "extra"] as const;

/**
 * The best renderable photo among a product's store answers.
 *
 * Deliberately shaped around `{ storeId, imageUrl }` rather than around an
 * offer type, because the two callers hold different objects — the server card
 * has `StoreOffer[]` from the price cache, the live grid has NDJSON results
 * from `/api/prices`. One picker means the photo cannot change when a live
 * price replaces a cached one, which is the "same offer rendering two shapes"
 * defect this codebase keeps recording.
 */
export function pickStorePhoto(
  entries: ReadonlyArray<{ storeId: string; imageUrl?: string }>,
): string | undefined {
  for (const storeId of PHOTO_STORE_ORDER) {
    const hit = entries.find(
      (entry) => entry.storeId === storeId && isRenderableStoreImage(entry.imageUrl),
    );
    if (hit) return hit.imageUrl;
  }
  return undefined;
}
