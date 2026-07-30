import type { Metadata, Viewport } from "next";
import { Readex_Pro } from "next/font/google";
import Link from "next/link";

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

export const metadata: Metadata = {
  title: {
    default: "قارن — مقارنة أسعار المنتجات في السعودية",
    template: "%s · قارن",
  },
  description:
    "ابحث عن أي منتج مرة واحدة وشاهد سعره في أمازون السعودية وجرير ونون وإكسترا وعلي إكسبريس جنباً إلى جنب بالريال السعودي.",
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
        <header className="sticky top-0 z-40 border-b surface/95 backdrop-blur">
          <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-4">
            <Link href="/" className="flex shrink-0 items-center gap-2.5">
              <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand-700 text-lg font-bold text-white">
                ﷼
              </span>
              <span className="text-lg font-bold tracking-tight">
                قـارِن<span className="text-brand-500">.</span>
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

        <main className="flex-1">{children}</main>

        <footer className="mt-16 border-t">
          <div className="mx-auto w-full max-w-6xl space-y-3 px-4 py-8 text-sm text-muted">
            <p>
              <strong className="text-brand-500">إفصاح:</strong> الروابط الخارجية إلى أمازون
              السعودية وجرير ونون وإكسترا وعلي إكسبريس هي روابط تسويق بالعمولة. قد نحصل على عمولة عند
              الشراء دون أي تكلفة إضافية عليك.
            </p>
            <p>
              نعرض الأسعار كما جلبناها من صفحات المتاجر، وقد تتغير في أي وقت. تأكد دائماً من
              السعر النهائي في صفحة المتجر قبل الشراء.
            </p>
            <p className="pt-2">
              © {new Date().getFullYear()} قارِن. غير تابع لأي من المتاجر المذكورة.
            </p>
          </div>
        </footer>
      </body>
    </html>
  );
}
