import type { MetadataRoute } from "next";

import { CATEGORY_LABELS, categoryUrl } from "@/lib/products";
import { SITE_URL } from "@/lib/seo";
import type { Category } from "@/lib/types";

/**
 * The indexable surface, which is deliberately small.
 *
 * A price comparison site can generate a URL for every string a shopper types,
 * and listing those is how a crawl budget gets spent on 40,000 pages that are
 * each one product different. So the sitemap holds exactly what
 * `results/[query]/generateMetadata` allows to be indexed: the home page, the
 * explainer, and one landing page per category. Everything else — free-text
 * queries, filtered views, page 2 — stays `noindex` and stays out of here, and
 * those two facts have to agree or the sitemap is advertising pages that tell
 * Google to drop them.
 *
 * `/` weekly rather than daily: the catalogue changes on a deploy, not on a
 * clock, and a `changeFrequency` that overstates gets discounted.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();

  const categories = (Object.keys(CATEGORY_LABELS) as Category[]).map((category) => ({
    // `categoryUrl` is the single spelling, shared with the home page's tiles
    // and with the canonical the results page emits — so the sitemap cannot
    // advertise a URL whose own markup says `noindex`.
    url: `${SITE_URL}${categoryUrl(category)}`,
    lastModified: now,
    changeFrequency: "weekly" as const,
    priority: 0.8,
  }));

  return [
    { url: SITE_URL, lastModified: now, changeFrequency: "weekly", priority: 1 },
    { url: `${SITE_URL}/about`, lastModified: now, changeFrequency: "monthly", priority: 0.5 },
    ...categories,
  ];
}
