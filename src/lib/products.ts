import { ACCESSORIES } from "./data/accessories";
import { AUDIO } from "./data/audio";
import { CAMERAS } from "./data/cameras";
import { COMPONENTS } from "./data/components";
import { GAMING } from "./data/gaming";
import { HOME } from "./data/home";
import { LAPTOPS } from "./data/laptops";
import { MONITORS } from "./data/monitors";
import { PERIPHERALS } from "./data/peripherals";
import { PHONES } from "./data/phones";
import { STORAGE } from "./data/storage";
import { TABLETS } from "./data/tablets";
import { TVS } from "./data/tv";
import { WEARABLES } from "./data/wearables";
import type { Category, Product } from "./types";

/**
 * The product catalogue.
 *
 * ⚠️  Seeded reference data, NOT live store prices. `basePrice` is a realistic
 * SAR reference; the four per-store offers are derived from it in
 * `src/lib/pricing.ts`. Replacing this file (and `pricing.ts`) with rows from a
 * database is enough to go live — nothing in the UI reads it directly.
 *
 * Rows are split per category under `src/lib/data/` purely for editability.
 */
export const PRODUCTS: Product[] = [
  ...PHONES,
  ...LAPTOPS,
  ...TABLETS,
  ...AUDIO,
  ...MONITORS,
  ...PERIPHERALS,
  ...GAMING,
  ...WEARABLES,
  ...COMPONENTS,
  ...STORAGE,
  ...TVS,
  ...CAMERAS,
  ...HOME,
  ...ACCESSORIES,
];

export const PRODUCTS_BY_ID = new Map(PRODUCTS.map((product) => [product.id, product]));

/** Every brand in the catalogue, sorted — powers the brand filter. */
export const ALL_BRANDS: string[] = [...new Set(PRODUCTS.map((p) => p.brand))].sort((a, b) =>
  a.localeCompare(b, "en"),
);

export const CATEGORY_LABELS: Record<Category, { ar: string; en: string; icon: string }> = {
  smartphones: { ar: "هواتف ذكية", en: "Smartphones", icon: "📱" },
  laptops: { ar: "لابتوبات", en: "Laptops", icon: "💻" },
  tablets: { ar: "أجهزة لوحية", en: "Tablets", icon: "🧾" },
  headphones: { ar: "سماعات وصوتيات", en: "Audio", icon: "🎧" },
  monitors: { ar: "شاشات كمبيوتر", en: "Monitors", icon: "🖥️" },
  keyboards: { ar: "لوحات مفاتيح", en: "Keyboards", icon: "⌨️" },
  mice: { ar: "فأرة", en: "Mice", icon: "🖱️" },
  gaming: { ar: "ألعاب", en: "Gaming", icon: "🎮" },
  wearables: { ar: "ساعات ذكية", en: "Wearables", icon: "⌚" },
  cameras: { ar: "كاميرات", en: "Cameras", icon: "📷" },
  components: { ar: "قطع كمبيوتر", en: "PC Components", icon: "🧩" },
  storage: { ar: "تخزين", en: "Storage", icon: "💾" },
  tv: { ar: "تلفزيونات", en: "TVs", icon: "📺" },
  home: { ar: "أجهزة منزلية", en: "Home", icon: "🏠" },
  accessories: { ar: "إكسسوارات", en: "Accessories", icon: "🔌" },
};

/** Categories shown as quick filters on the home page, in display order. */
export const FEATURED_CATEGORIES: Category[] = [
  "smartphones",
  "laptops",
  "tablets",
  "headphones",
  "gaming",
  "monitors",
  "wearables",
  "components",
  "keyboards",
  "mice",
  "tv",
  "accessories",
];

export function categoryLabelAr(category: Category): string {
  return CATEGORY_LABELS[category].ar;
}

export function isCategory(value: string): value is Category {
  return value in CATEGORY_LABELS;
}

/**
 * The one spelling of a category's URL.
 *
 * Four callers need this exact string and each had built it itself: the home
 * page's category tiles, `sitemap.ts`, the canonical on the results page, and
 * the `categoryLanding` check that decides whether that page may be indexed at
 * all. Those last two are the dangerous pair — if the check and the canonical
 * disagree by one character, the sitemap advertises a URL whose own markup
 * tells Google to drop it, and nothing in the build would say so.
 *
 * `encodeURIComponent` on the label, not on the whole path: the label is the
 * one segment that is Arabic, and encoding the slashes would make it a single
 * path segment named `results/…`.
 */
export function categoryUrl(category: Category): string {
  return `/results/${encodeURIComponent(CATEGORY_LABELS[category].ar)}?category=${category}`;
}
