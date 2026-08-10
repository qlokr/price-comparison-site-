/**
 * A JSON-LD block.
 *
 * It lives in `components/` and not beside the data it renders in `lib/seo.ts`,
 * and that split is load-bearing rather than tidy-mindedness: the scripts in
 * `scripts/` run under plain node, which strips TypeScript types but **cannot
 * parse JSX**. One JSX component in `lib/seo` made the whole module — including
 * `categoryLanding`, the one branch on this site with a crawl-budget
 * consequence — unimportable by any test. Logic in `lib`, JSX in `components`,
 * and the guard stays pinned.
 *
 * `\\u003c` rather than a raw `<`: a string reaching this from the catalogue
 * could otherwise close the surrounding `<script>` tag. Everything passed in is
 * ours today, which is exactly when this escaping gets left out and then stops
 * being true.
 */
export function JsonLd({ data }: { data: object }) {
  return (
    <script
      type="application/ld+json"
      // eslint-disable-next-line react/no-danger -- escaped above; the only way to emit ld+json
      dangerouslySetInnerHTML={{
        __html: JSON.stringify(data).replace(/</g, "\\u003c"),
      }}
    />
  );
}
