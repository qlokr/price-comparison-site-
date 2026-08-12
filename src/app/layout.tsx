import type { Metadata, Viewport } from "next";
import { Readex_Pro } from "next/font/google";
import Link from "next/link";

import { JsonLd } from "@/components/JsonLd";
import { KEYWORDS, SITE_NAME_AR, SITE_URL, websiteLd } from "@/lib/seo";
import "./globals.css";

/**
 * One family, Arabic-first, self-hosted by `next/font`.
 *
 * The site shipped on `"Segoe UI", "Noto Sans Arabic", …` — a system stack,
 * which on an Arabic-first product means the entire typographic identity was
 * "whatever the visitor's OS happens to ship", and on Windows that is Segoe
 * UI's Arabic. Readex Pro is drawn for Arabic and Latin together, so «قارِن»
 * and `3,599` sit on the same rhythm instead of looking like two fonts.
 *
 * Deliberately **one** family rather than a display/body pair: this is a
 * utility people open on mobile to read four numbers, a second family is a
 * second download for no gain, and the hierarchy below comes from scale and
 * weight instead.
 */
const readex = Readex_Pro({
  subsets: ["arabic", "latin"],
  weight: ["300", "400", "500", "600", "700"],
  variable: "--font-readex",
  display: "swap",
});

/**
 * The English brand sits in the title because a Latin brand query has nothing
 * else to match. The page carried no Latin characters at all, so "mqarin" and
 * "MQARIN" could only ever reach it through `alternateName` — a weaker signal
 * than the title, and the title is the one field a brand query is ranked on.
 * The Arabic name stays first: the interface is Arabic and stays Arabic.
 */
const TITLE = "مقارِن MQARIN — مقارنة أسعار المنتجات في السعودية";
const DESCRIPTION =
  "قارن سعر أي منتج في أمازون السعودية وجرير ونون وإكسترا وعلي إكسبريس بالريال السعودي، في صفحة واحدة.";

export const metadata: Metadata = {
  /**
   * The one field that makes every other absolute URL on the site work.
   *
   * Without it Next emits `og:image` and `canonical` as relative paths, and a
   * crawler or a chat preview resolves those against *its own* origin. The
   * `opengraph-image.tsx` beside this file is picked up automatically, but only
   * ever pointed at correctly because of this line.
   */
  metadataBase: new URL(SITE_URL),

  title: { default: TITLE, template: "%s · مقارِن " },
  description: DESCRIPTION,

  /**
   * Bilingual, on a site whose interface is Arabic and stays Arabic.
   *
   * The split is between what the *interface* says and what a *searcher*
   * types. «مقارنة أسعار» and "price comparison Saudi Arabia" land on the same
   * page and neither implies the other to a crawler, so both vocabularies are
   * declared here and in the `og:locale:alternate` below. Nothing in the UI
   * changes language — see CLAUDE.md, the product is Arabic-first.
   */
  keywords: KEYWORDS,
  applicationName: SITE_NAME_AR,
  category: "shopping",

  /**
   * Link previews, which the site had none of.
   *
   * A price comparison gets shared — in KSA overwhelmingly on WhatsApp — and
   * with no `og:` tags at all a shared link rendered as a bare URL.
   *
   * `og:image` is no longer absent: `opengraph-image.tsx` renders one that is
   * Latin **by construction**, which is what the old note here could not see a
   * way to do. It was right that drawing «قارِن» through `next/og` produces
   * tofu; the card simply never contains an Arabic string. The title beside it
   * is still Arabic, so the bubble reads Arabic over a legible card.
   */
  openGraph: {
    type: "website",
    siteName: SITE_NAME_AR,
    locale: "ar_SA",
    alternateLocale: ["en_US"],
    url: SITE_URL,
    title: TITLE,
    description: DESCRIPTION,
  },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION },

  verification: { google: "jh-gj7iDBE1lvEM5-h9MjrTNsDE9IqBh4x7KefXFiFk" },

  /**
   * Explicit rather than implied.
   *
   * `max-image-preview: large` is what lets a result carry the product tile
   * instead of a thumbnail, and it is opt-in — a site that says nothing gets
   * the small one. The per-page `robots: { index: false }` on filtered and
   * free-text result pages still wins over this; page-level metadata is merged
   * on top, which is exactly the layering we want.
   */
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large", "max-snippet": -1 },
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f8fb" },
    { media: "(prefers-color-scheme: dark)", color: "#0a0e16" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl" className={readex.variable}>
      {/*
        Browser extensions inject attributes into <body> before React hydrates
        (Bitdefender's `bis_register`, various `__processed_<uuid>__` markers),
        which React reports as a hydration mismatch the app cannot fix.
        Suppression is one level deep, so it silences those attributes without
        hiding a real mismatch in any component inside.
      */}
      <body className="min-h-dvh flex flex-col antialiased" suppressHydrationWarning>
        {/*
          The site graph, once, on every page.

          `WebSite` + `SearchAction` is what lets Google render a search box
          under the result and is the only structured data that has to be on
          the root rather than on a page; `Organization` is `@id`-referenced by
          the per-page blocks instead of being repeated into each of them.
        */}
        <JsonLd data={websiteLd} />

        {/*
          Skip link — the first thing in the tab order and invisible until
          focused.

          The header holds a logo and two nav links, so a keyboard or screen
          reader user was three tabs from the search field on every page. It is
          `sr-only` rather than off-screen-positioned so it cannot be left
          behind by the RTL layout the way a hard `left: -9999px` would be.
        */}
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:start-3 focus:z-50 focus:rounded-xl focus:bg-brand-700 focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-white"
        >
          تخطَّ إلى المحتوى
        </a>

        {/*
          The background is an arbitrary value, not the `surface` utility.

          This read `surface/95` for a long time and painted **nothing**: a
          Tailwind v4 `@utility` declared as a plain block has no opacity
          modifier, so `surface/95` matched no rule and was dropped silently at
          build time. The header was transparent on every page — `backdrop-blur`
          still applied, so scrolled content showed through it blurred rather
          than hidden, which reads as a rendering artefact rather than a missing
          class. `npm run audit:classes` exists because of this line.
        */}
        <header className="sticky top-0 z-40 border-b bg-[var(--surface-raised)]/95 backdrop-blur">
          <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-4">
            <Link href="/" className="flex shrink-0 items-center gap-2.5">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand-700 text-lg font-bold text-white">
                ﷼
              </span>
              <span className="text-lg font-bold tracking-tight">
                مقارِن<span className="text-brand-500"></span>
              </span>
            </Link>

            <nav className="flex items-center gap-1 text-sm">
              <Link
                href="/results/ايفون 16"
                className="rounded-lg px-3 py-2 text-muted transition hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-ink-800 dark:hover:text-brand-300"
              >
                الأكثر بحثاً
              </Link>
              <Link
                href="/about"
                className="rounded-lg px-3 py-2 text-muted transition hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-ink-800 dark:hover:text-brand-300"
              >
                كيف يعمل الموقع
              </Link>
            </nav>
          </div>
        </header>

        <main id="main" className="flex-1">
          {children}
        </main>

        <footer className="mt-16 border-t">
          <div className="mx-auto w-full max-w-6xl space-y-3 px-4 py-8 text-sm text-muted">
            <p>
              <strong className="text-brand-500">إفصاح:</strong> الروابط الخارجية إلى أمازون
              السعودية وجرير ونون وإكسترا وعلي إكسبريس هي روابط تسويق بالعمولة. قد نحصل على عمولة عند
              الشراء دون أي تكلفة إضافية عليك.
            </p>
            <p>
              الأسعار كما وردت من صفحات المتاجر وقد تتغير في أي وقت. السعر النهائي هو المعروض
              في صفحة المتجر عند الشراء.
            </p>
            {/*
              One line of English, and it earns its place twice.

              A shopper who lands here from an English query gets a plain
              statement of what the site is instead of a page they cannot read
              a word of, and a crawler gets the English half of the vocabulary
              attached to real prose rather than to a `keywords` tag it largely
              ignores. `lang` + `dir` so the run is announced in English and
              set left-to-right inside the RTL document — the same isolation
              `.ltr-nums` gives prices, at the paragraph level.

              It is one sentence on purpose. A second English paragraph starts
              being a second site.
            */}
            <p lang="en" dir="ltr" className="text-start">
              Qarin is a price comparison site for Saudi Arabia: compare products across Amazon.sa,
              Jarir, noon, eXtra and AliExpress to find the lowest price in SAR, with the best deals
              and current offers side by side.
            </p>
            <p className="pt-2">
              © {new Date().getFullYear()} مقارِن. غير تابع لأي من المتاجر المذكورة.
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
