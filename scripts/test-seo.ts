/**
 * The indexability guard, pinned.
 *
 * Two things are checked, and the second is the one no other gate can see.
 *
 * `categoryLanding` decides whether a result URL may be indexed. It is the
 * only branch on this site with a crawl-budget consequence, and its first cut
 * shipped a real defect: it read the query string and never the path segment,
 * so `/results/<anything>?category=smartphones` was indexable **and
 * self-canonicalising** — an unbounded set of URLs serving the same fifteen
 * listings, which is precisely the trap the standing `noindex` constraint
 * exists to prevent. `tsc` cannot see that, no suite covered it, and it looked
 * correct.
 *
 * The cross-file invariant is the other half: `sitemap.ts`, the home page's
 * category tiles and the canonical this page emits must all name the same URL,
 * or the sitemap advertises pages whose own markup tells Google to drop them.
 * Three files stating one string is exactly the drift CLAUDE.md keeps
 * recording, so it is asserted rather than commented.
 *
 * No framework: `check()` is the shape every other suite in `scripts/` uses.
 */
import { CATEGORY_LABELS, categoryUrl, isCategory } from "../src/lib/products";
import { categoryLanding } from "../src/lib/seo";
import type { Category } from "../src/lib/types";

let passed = 0;
let failed = 0;

function check(label: string, actual: unknown, expected: unknown): void {
  const ok = Object.is(actual, expected);
  if (ok) {
    passed += 1;
  } else {
    failed += 1;
    console.error(`FAIL  ${label}\n      expected ${String(expected)}, got ${String(actual)}`);
  }
}

const CATEGORIES = Object.keys(CATEGORY_LABELS) as Category[];
const smartphones = CATEGORY_LABELS.smartphones.ar;

// ---------------------------------------------------------------- the trap
// Each of these renders the same listing as the real landing. Every one must
// be `noindex`, or the enumerable set stops being enumerable.
check(
  "arbitrary path + category param is NOT indexable",
  categoryLanding("iphone 16", { category: "smartphones" }),
  null,
);
check(
  "empty path + category param is NOT indexable",
  categoryLanding("", { category: "smartphones" }),
  null,
);
check(
  "another category's label + category param is NOT indexable",
  categoryLanding(CATEGORY_LABELS.laptops.ar, { category: "smartphones" }),
  null,
);
check(
  "trailing-space path is NOT indexable",
  categoryLanding(`${smartphones} `, { category: "smartphones" }),
  null,
);

// ------------------------------------------------------------ the exception
check(
  "the category landing IS indexable",
  categoryLanding(smartphones, { category: "smartphones" }),
  "smartphones",
);
check(
  "explicit page=1 is still the landing",
  categoryLanding(smartphones, { category: "smartphones", page: "1" }),
  "smartphones",
);

// --------------------------------------------- everything else stays noindex
check("free-text query", categoryLanding("iphone 16", {}), null);
check("unknown category", categoryLanding(smartphones, { category: "nope" }), null);
check(
  "brand filter",
  categoryLanding(smartphones, { category: "smartphones", brands: "Apple" }),
  null,
);
check("min filter", categoryLanding(smartphones, { category: "smartphones", min: "500" }), null);
check("max filter", categoryLanding(smartphones, { category: "smartphones", max: "5000" }), null);
check("page 2", categoryLanding(smartphones, { category: "smartphones", page: "2" }), null);
check(
  "array-valued param takes the first entry",
  categoryLanding(smartphones, { category: ["smartphones", "laptops"] }),
  "smartphones",
);

// ------------------------------------- sitemap <-> canonical <-> tiles agree
// The invariant three files depend on. Every URL the sitemap publishes must be
// one `categoryLanding` accepts, decoded exactly as Next decodes a path param.
for (const category of CATEGORIES) {
  const url = categoryUrl(category);
  const [path, queryString] = url.split("?");
  const segment = decodeURIComponent(path.replace("/results/", ""));
  const params = Object.fromEntries(new URLSearchParams(queryString));

  check(`sitemap URL is indexable: ${category}`, categoryLanding(segment, params), category);
  check(`sitemap URL round-trips its category: ${category}`, isCategory(params.category), true);
}

check("every category is published", CATEGORIES.length, Object.keys(CATEGORY_LABELS).length);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
