import type { MetadataRoute } from "next";

import { SITE_URL } from "@/lib/seo";

/**
 * The site had no robots.txt at all, so every crawler was free to walk the two
 * route families that cost real money to serve and index nothing useful.
 *
 * `/go/` is the affiliate redirect. A crawler following those is spending our
 * outbound link budget and recording a 307 as a page; they are also the URLs
 * that carry the affiliate tag, which has no business in an index.
 *
 * `/api/` answers JSON that duplicates what the pages render — the definition
 * of a crawl trap.
 *
 * ## Why the filtered and paginated URLs are NOT disallowed here
 *
 * The first cut of this file disallowed `/*?brands=`, `/*?min=`, `/*?max=` and
 * `/*?page=`, which is wrong twice over.
 *
 * It does not work: `?` is a literal in robots.txt, not a wildcard, so
 * `/*?page=` matches `…?page=2` and never `…?category=x&page=2` — the form
 * every paginated URL on this site actually takes, since pagination only
 * appears inside a filtered view.
 *
 * And **if it had worked it would have been worse.** Those pages carry
 * `robots: { index: false }`, and a crawler that is forbidden to fetch a page
 * can never read the `noindex` on it — a URL blocked here can still be indexed
 * from an inbound link, with no snippet, and no way to remove it. `Disallow`
 * and `noindex` are alternatives, never a pair. The meta tag is the mechanism,
 * so crawling has to stay open for it to be seen.
 *
 * `/search` is likewise crawlable on purpose: it is a 308 to `/results/`, and
 * blocking a redirect strands whatever links still point at the old path.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: ["/api/", "/go/"],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
    // No `Host:`. Google ignores it, Yandex wants a bare hostname rather than
    // the origin this file has, and a directive that is wrong for the one
    // crawler that reads it is worse than an absent one.
  };
}
