import type { Category } from "./types";

/**
 * Formatting helpers shared by server and client components.
 * Keep these deterministic — they run on both sides and must not disagree,
 * or React will report a hydration mismatch.
 *
 * Numbers stay in Western digits: that is what Saudi storefronts use, and it
 * keeps prices comparable at a glance inside a right-to-left layout.
 */

const SAR = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const SAR_WHOLE = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** e.g. 4699 -> "4,699.00" (the ر.س mark is rendered separately). */
export function formatPrice(value: number): string {
  return SAR.format(value);
}

export function formatWholePrice(value: number): string {
  return SAR_WHOLE.format(value);
}

/** Arabic delivery wording. */
export function formatDelivery(days: number): string {
  if (days <= 1) return "التوصيل خلال يوم";
  if (days === 2) return "التوصيل خلال يومين";
  if (days <= 10) return `التوصيل خلال ${days} أيام`;
  return `التوصيل خلال ${days} يوماً (شحن دولي)`;
}

export function formatReviews(count: number): string {
  if (count >= 1000) return `${Math.round(count / 100) / 10} ألف تقييم`;
  return `${count} تقييم`;
}

/**
 * Arabic "how long ago", for the price-freshness label.
 *
 * Arabic marks duals and small plurals differently from English — "منذ ساعتين"
 * not "منذ 2 ساعة", and 3–10 takes the plural (ساعات) while 11+ returns to the
 * singular (ساعة). Getting this wrong reads as machine-translated.
 *
 * Rounded to the minute so a server-rendered label and a client re-render a few
 * seconds apart produce the same string.
 */
export function formatRelativeTime(timestamp: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.floor((now - timestamp) / 60000));

  if (minutes < 1) return "الآن";
  if (minutes === 1) return "منذ دقيقة";
  if (minutes === 2) return "منذ دقيقتين";
  if (minutes < 11) return `منذ ${minutes} دقائق`;
  if (minutes < 60) return `منذ ${minutes} دقيقة`;

  const hours = Math.floor(minutes / 60);
  if (hours === 1) return "منذ ساعة";
  if (hours === 2) return "منذ ساعتين";
  if (hours < 11) return `منذ ${hours} ساعات`;
  if (hours < 24) return `منذ ${hours} ساعة`;

  const days = Math.floor(hours / 24);
  if (days === 1) return "منذ يوم";
  if (days === 2) return "منذ يومين";
  if (days < 11) return `منذ ${days} أيام`;
  return `منذ ${days} يوماً`;
}

export function discountPercent(price: number, wasPrice?: number): number | null {
  if (!wasPrice || wasPrice <= price) return null;
  return Math.round(((wasPrice - price) / wasPrice) * 100);
}

/** Category glyphs used inside the generated product image. */
const CATEGORY_GLYPH: Record<Category, string> = {
  smartphones: "▭",
  laptops: "▬",
  tablets: "▢",
  headphones: "◠",
  monitors: "▭",
  keyboards: "▤",
  mice: "◗",
  gaming: "◉",
  wearables: "▣",
  cameras: "◎",
  components: "▩",
  storage: "▮",
  tv: "▭",
  home: "◈",
  accessories: "◇",
};

/** Stable 32-bit hash. Same one `popularityRank` uses — never for prices. */
function hashOf(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) {
    h = (h * 31 + text.charCodeAt(i)) >>> 0;
  }
  return h;
}

/**
 * Deterministic SVG product image, generated locally.
 *
 * Real product photography needs rights we do not have, and an external image
 * host would break the "no third-party requests" property of the app. This
 * gives every product a stable, recognisable tile instead: brand initials over
 * a glyph hinting at the category.
 *
 * **The hue comes from the brand, not the product id**, and that is the whole
 * change from the first version. Seeding on the id gave every product its own
 * hue out of 360 at 68% saturation, so a twenty-row results page rendered
 * twenty unrelated saturated gradients — the loudest thing on a page whose
 * palette otherwise reserves colour for meaning (green is the cheapest offer
 * and nothing else). Worse, the noise carried no information: two iPhones sat
 * under two unrelated colours while the one fact a shopper could have scanned
 * for, the maker, was a single letter.
 *
 * Per-brand hue makes the tiles a family — every Apple row in the same blue —
 * and the id then moves the hue and the top gradient stop by a few points
 * **within** that family, so a page of one brand is still scannable row to row
 * instead of twenty identical squares.
 *
 * **A pale tint with dark ink, not a saturated block with white ink**, and
 * that was measured rather than chosen. White initials on a mid-tone tile
 * bottom out at **2.07:1** — the failure is at yellow, where HSL lightness and
 * perceived lightness diverge most, so a hue-blind formula is legible for most
 * of the wheel and mushy for the rest. Inverting it puts the worst case at
 * **4.92:1** across all 360 hues (`test:scrape` pins the floor). It also lands
 * the tile in the same register as the `bg-brand-50` pills and muted panels the
 * rest of the site already uses, instead of twenty saturated squares competing
 * with the one colour that carries meaning here — green, for the cheapest offer.
 *
 * The bands below are the measured-safe ones. Widen either and the yellow end
 * goes under AA first; the check will say so.
 *
 * Swap this for real `<Image>` sources once you have licensed photos.
 */
export function productImage(seedText: string, label: string, category?: Category): string {
  const family = hashOf((label || seedText).trim().toLowerCase());
  const unit = hashOf(seedText);

  // ±10°: enough to tell two rows of one brand apart, not enough to read as a
  // different brand.
  const hue = ((((family % 360) + (unit % 21) - 10) % 360) + 360) % 360;
  const top = 88 + ((unit >>> 8) % 5); // 88–92; the foot of the gradient is fixed

  const initials = label
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0] ?? "")
    .join("")
    .toUpperCase();
  const glyph = category ? CATEGORY_GLYPH[category] : "◇";

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320">
<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">
<stop offset="0%" stop-color="hsl(${hue} 45% ${top}%)"/>
<stop offset="100%" stop-color="hsl(${hue} 45% 84%)"/>
</linearGradient></defs>
<rect width="320" height="320" rx="30" fill="url(#g)"/>
<text x="160" y="148" font-family="Segoe UI, Arial, sans-serif" font-size="96" font-weight="700"
 fill="hsl(${hue} 65% 24%)" text-anchor="middle" dominant-baseline="central">${initials}</text>
<text x="160" y="228" font-family="Segoe UI, Arial, sans-serif" font-size="44"
 fill="hsl(${hue} 50% 36%)" text-anchor="middle" dominant-baseline="central">${glyph}</text>
</svg>`;

  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/**
 * The reachable colour bands of `productImage`, exported for the contrast
 * assertion in `test:scrape`.
 *
 * Exported rather than re-typed in the test on purpose: the whole point of the
 * check is that it fails when *these* numbers move, and a test holding its own
 * copy of them would keep passing while the tiles went illegible.
 */
export const TILE_BANDS = {
  /** Gradient foot to gradient head — every lightness a tile can paint. */
  bgLightness: [84, 92] as const,
  bgSaturation: 45,
  ink: { saturation: 65, lightness: 24 },
  glyph: { saturation: 50, lightness: 36 },
  /** Measured worst case over all 360 hues. Do not lower without re-measuring. */
  minInkContrast: 4.5,
};
