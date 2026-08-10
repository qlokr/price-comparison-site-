import { ImageResponse } from "next/og";

import { STORES } from "@/lib/stores";

export const alt = "Qarin — compare prices across Amazon.sa, Jarir, noon, eXtra and AliExpress";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/**
 * The link preview card, which the site shipped without.
 *
 * ## Why it is in English on an Arabic-first site
 *
 * `next/og` ships Latin faces only. Every Arabic glyph renders as tofu unless
 * an Arabic font file is fetched and passed in per request — which means either
 * a runtime dependency on fonts.gstatic.com inside the image route, or a ~200KB
 * TTF committed to the repo. CLAUDE.md's standing note said "a preview with a
 * correct title and no image beats one with a broken image", and that is still
 * the rule; this just takes the third option it did not consider. The card is
 * Latin **by construction** — no Arabic string can reach it, so it cannot break
 * the way the note was worried about — and the `og:title` beside it is still
 * Arabic, so a WhatsApp bubble reads Arabic text over a legible card.
 *
 * It also does real work for the English half of the keyword set: this is the
 * only surface where the product explains itself to a non-Arabic reader.
 *
 * Swap for an Arabic card the moment a licensed Arabic face is bundled — the
 * layout below needs no changes, only `fonts` on the `ImageResponse` options.
 *
 * ## The card is the product, not a logo on a gradient
 *
 * A wordmark centred on a brand gradient is what every one of these looks like
 * and says nothing about what the page does. The signature here is one real
 * price comparison — four store chips, four numbers, the cheapest in the same
 * green the app reserves for exactly that — because a shopper who sees the
 * artifact understands the site without reading the caption. The numbers are a
 * fixed illustrative row, not live data: an OG image is cached by every
 * scraper that touches it, so a real price baked into one would be a stale
 * claim inside an asset we cannot recall.
 */
const ROW = [
  { store: STORES.jarir, price: "3,599.00", best: true },
  { store: STORES.amazon, price: "3,749.00", best: false },
  { store: STORES.noon, price: "3,820.00", best: false },
  { store: STORES.extra, price: "3,999.00", best: false },
];

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: 64,
          background: "#0a0e16",
          color: "#eef2f8",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              width: 56,
              height: 56,
              borderRadius: 16,
              background: "#1d63d8",
              color: "#ffffff",
              fontSize: 26,
              fontWeight: 700,
            }}
          >
            SAR
          </div>
          <div style={{ display: "flex", fontSize: 40, fontWeight: 700, letterSpacing: -1 }}>
            Qarin
            <span style={{ color: "#3b98f6" }}>.</span>
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {ROW.map(({ store, price, best }) => (
            <div
              key={store.id}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 20,
                padding: "18px 24px",
                borderRadius: 18,
                background: best ? "#15803d" : "#151c2b",
                border: `1px solid ${best ? "#22c55e" : "#232c3d"}`,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  width: 44,
                  height: 44,
                  borderRadius: 12,
                  background: store.color,
                  color: store.onColor,
                  fontSize: 18,
                  fontWeight: 700,
                }}
              >
                {store.initials}
              </div>
              <div style={{ display: "flex", flex: 1, fontSize: 28, fontWeight: 600 }}>
                {store.name}
              </div>
              <div style={{ display: "flex", fontSize: 32, fontWeight: 700 }}>{price} SAR</div>
            </div>
          ))}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ display: "flex", fontSize: 34, fontWeight: 700 }}>
            Compare prices before you buy
          </div>
          <div style={{ display: "flex", fontSize: 24, color: "#93a1b8" }}>
            Amazon.sa · Jarir · noon · eXtra · AliExpress — one page, in SAR
          </div>
        </div>
      </div>
    ),
    size,
  );
}
