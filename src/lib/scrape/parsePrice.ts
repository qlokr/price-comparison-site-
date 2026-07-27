/**
 * Price-text → number, for a storefront that may print Arabic.
 *
 * Store price strings are messier than they look:
 *   "SAR 4,699.00"   "4,699"   "ر.س ٤٬٦٩٩٫٠٠"   "1.299,00"   "US $12.34"
 *
 * Two traps this exists to avoid:
 *   • Arabic-Indic digits (٤٦٩٩) and the Arabic thousands separator (U+066C)
 *     — `Number()` returns NaN and the offer silently disappears.
 *   • Comma-as-decimal ("1.299,00") — naive comma-stripping turns 1,299.00 into
 *     129900, a 100× error that would sit at the top of a price comparison.
 */

/** Arabic-Indic and Eastern Arabic-Indic digits → ASCII. */
function foldDigits(input: string): string {
  return input.replace(/[٠-٩۰-۹]/g, (char) => {
    const code = char.charCodeAt(0);
    const base = code >= 0x06f0 ? 0x06f0 : 0x0660;
    return String((code - base) as number);
  });
}

export function parsePrice(raw: string | undefined | null): number | null {
  if (!raw) return null;

  // Fold digits, normalise Arabic separators (U+066B decimal, U+066C thousands).
  const text = foldDigits(String(raw))
    .replace(/٬/g, ",")
    .replace(/٫/g, ".")
    .replace(/[‎‏‪-‮ ]/g, " ");

  // First number-ish run, allowing both separators.
  const match = /\d[\d.,\s]*\d|\d/.exec(text);
  if (!match) return null;

  let candidate = match[0].replace(/\s/g, "");
  const lastComma = candidate.lastIndexOf(",");
  const lastDot = candidate.lastIndexOf(".");

  if (lastComma !== -1 && lastDot !== -1) {
    // Both present: whichever comes last is the decimal separator.
    if (lastComma > lastDot) candidate = candidate.replace(/\./g, "").replace(",", ".");
    else candidate = candidate.replace(/,/g, "");
  } else if (lastComma !== -1) {
    // Only commas. Exactly two trailing digits after a single comma reads as a
    // decimal ("1299,00"); anything else is a thousands separator ("4,699").
    const afterComma = candidate.length - lastComma - 1;
    const commaCount = (candidate.match(/,/g) ?? []).length;
    candidate =
      commaCount === 1 && afterComma === 2
        ? candidate.replace(",", ".")
        : candidate.replace(/,/g, "");
  } else if (lastDot !== -1) {
    // Only dots. Same logic mirrored: "1.299" is thousands, "1299.00" decimal.
    const afterDot = candidate.length - lastDot - 1;
    const dotCount = (candidate.match(/\./g) ?? []).length;
    if (dotCount > 1 || afterDot === 3) candidate = candidate.replace(/\./g, "");
  }

  const value = Number(candidate);
  if (!Number.isFinite(value) || value <= 0) return null;

  // A storefront price above ~SAR 1M is a parse artefact, not a product.
  if (value > 1_000_000) return null;

  return Math.round(value * 100) / 100;
}

/** Detects the currency a price string was quoted in, when it says. */
export function detectCurrency(raw: string): "SAR" | "USD" | null {
  const text = raw.toLowerCase();
  if (/\$|usd/.test(text)) return "USD";
  if (/sar|ر\.?س|﷼/.test(text)) return "SAR";
  return null;
}
