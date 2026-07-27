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

/**
 * Deterministic SVG product image, generated locally.
 *
 * Real product photography needs rights we do not have, and an external image
 * host would break the "no third-party requests" property of the app. This
 * gives every product a stable, recognisable tile instead: brand initials on a
 * hue derived from the product id, with a glyph hinting at the category.
 * Swap this for real `<Image>` sources once you have licensed photos.
 */
export function productImage(seedText: string, label: string, category?: Category): string {
  let h = 0;
  for (let i = 0; i < seedText.length; i += 1) {
    h = (h * 31 + seedText.charCodeAt(i)) >>> 0;
  }
  const hue = h % 360;
  const hue2 = (hue + 40) % 360;
  const initials = label
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0] ?? "")
    .join("")
    .toUpperCase();
  const glyph = category ? CATEGORY_GLYPH[category] : "◇";

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
<stop offset="0%" stop-color="hsl(${hue} 68% 68%)"/>
<stop offset="100%" stop-color="hsl(${hue2} 62% 52%)"/>
</linearGradient></defs>
<rect width="320" height="320" rx="30" fill="url(#g)"/>
<circle cx="252" cy="70" r="88" fill="rgba(255,255,255,0.16)"/>
<circle cx="66" cy="258" r="58" fill="rgba(0,0,0,0.08)"/>
<text x="160" y="148" font-family="Segoe UI, Arial, sans-serif" font-size="96" font-weight="700"
 fill="rgba(255,255,255,0.95)" text-anchor="middle" dominant-baseline="central">${initials}</text>
<text x="160" y="228" font-family="Segoe UI, Arial, sans-serif" font-size="44"
 fill="rgba(255,255,255,0.75)" text-anchor="middle" dominant-baseline="central">${glyph}</text>
</svg>`;

  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}
