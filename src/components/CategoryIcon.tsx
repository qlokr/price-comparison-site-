import type { Category } from "@/lib/types";

/**
 * One icon per featured category, drawn to one specification.
 *
 * What this replaces is twelve emoji, and emoji were the wrong tool for a
 * reason that is not taste: they are rendered by the *platform*, so the set had
 * three visual weights on one row — 📱 and 📺 are full-colour pictograms with
 * their own perspective, ⌨️ and 🖱️ are flat greys, 🧩 is a saturated green — and
 * none of them inherit the text colour, so nothing changed on hover and the
 * dark theme got a row of light-mode artwork. They also differ per OS, which
 * makes the row unreviewable: it does not look the same on the machine it is
 * designed on and the machine it is used on.
 *
 * These are one grid (24×24), one stroke (1.6, round caps and joins), no fill,
 * and `currentColor` throughout — so they take the link's colour, including its
 * hover and focus states, in both themes, for free.
 *
 * No dependency. An icon package for twelve glyphs is a build-time cost and a
 * licence to read for something that is a dozen `<path>` elements; these are
 * bytes in the page and tree-shake to exactly what is used.
 */

/** Paths only — the wrapper below owns every shared attribute, so they cannot drift. */
const PATHS: Partial<Record<Category, React.ReactNode>> = {
  smartphones: (
    <>
      <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
      <path d="M10.75 5.5h2.5" />
    </>
  ),
  laptops: (
    <>
      <rect x="4" y="5" width="16" height="11" rx="1.5" />
      <path d="M2.5 19h19" />
    </>
  ),
  tablets: (
    <>
      <rect x="5" y="2.5" width="14" height="19" rx="2" />
      <path d="M10.5 18.5h3" />
    </>
  ),
  headphones: (
    <>
      <path d="M4 13v-1a8 8 0 0 1 16 0v1" />
      <rect x="2.5" y="13" width="4.5" height="7" rx="2.25" />
      <rect x="17" y="13" width="4.5" height="7" rx="2.25" />
    </>
  ),
  gaming: (
    <>
      <path d="M7.5 7.5h9a5 5 0 0 1 4.9 5.9l-.6 3.2a2.6 2.6 0 0 1-4.6 1.1L14.6 15H9.4l-1.6 2.7a2.6 2.6 0 0 1-4.6-1.1l-.6-3.2A5 5 0 0 1 7.5 7.5Z" />
      <path d="M6.5 11.2v1.6M5.7 12h1.6M16 11.5h.01M18 13h.01" />
    </>
  ),
  monitors: (
    <>
      <rect x="2.5" y="4" width="19" height="12.5" rx="1.5" />
      <path d="M12 16.5V20M8.5 20h7" />
    </>
  ),
  wearables: (
    <>
      <rect x="7" y="7" width="10" height="10" rx="2.5" />
      <path d="M9 7V4.5h6V7M9 17v2.5h6V17M12 10.2V12l1.4 1" />
    </>
  ),
  components: (
    <>
      <rect x="7.5" y="7.5" width="9" height="9" rx="1.5" />
      <path d="M10 4v3.5M14 4v3.5M10 16.5V20M14 16.5V20M4 10h3.5M4 14h3.5M16.5 10H20M16.5 14H20" />
    </>
  ),
  keyboards: (
    <>
      <rect x="2.5" y="6" width="19" height="12" rx="2" />
      <path d="M6 9.5h.01M9.5 9.5h.01M13 9.5h.01M16.5 9.5h.01M6 13h.01M18 9.5h.01M8.5 14.5h7" />
    </>
  ),
  mice: (
    <>
      <rect x="7" y="2.5" width="10" height="19" rx="5" />
      <path d="M12 6.5v3.5" />
    </>
  ),
  tv: (
    <>
      <rect x="2.5" y="5.5" width="19" height="13" rx="2" />
      <path d="m8 2.5 4 3 4-3" />
    </>
  ),
  accessories: (
    <>
      <path d="M8 3v5M16 3v5" />
      <path d="M5.5 8h13v3.5a6.5 6.5 0 0 1-13 0Z" />
      <path d="M12 18v3" />
    </>
  ),
};

export function CategoryIcon({ category, className }: { category: Category; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden
    >
      {PATHS[category]}
    </svg>
  );
}
