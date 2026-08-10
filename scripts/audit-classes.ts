/**
 * Every Tailwind class the components ask for, against the CSS Tailwind
 * actually emitted. Contacts nothing; reads `.next` and `src`.
 *
 *   npm run build && npm run audit:classes
 *
 * **Why this exists.** `layout.tsx` carried `surface/95` on the sticky header
 * for the whole life of the file. `surface` is a Tailwind v4 `@utility`
 * declared as a plain block, and such a utility has **no opacity modifier** —
 * so `surface/95` matched no rule, was dropped at build time with no warning,
 * and the site's header painted no background at all on every page. It was not
 * invisible: `backdrop-blur` still applied, so scrolled content showed through
 * blurred, which reads as a browser artefact rather than as a missing class.
 * Nothing in this repo could have caught it — `tsc` does not see strings,
 * `next lint` is unusable, and both suites are pure functions.
 *
 * That is the shape this catches: a class that is **spelled plausibly and
 * emits nothing**. A typo (`bg-brnad-700`) fails the same way. The failure is
 * always silent and always visual, which is the combination this project keeps
 * paying for elsewhere — see the `noon` selectors that rotted to matching
 * nothing, and `5g` in `NOISE_TOKENS`, which has never once matched.
 *
 * **Two passes, because classes do not all live in `className`.**
 *
 *  - Every `className={…}` literal is checked in full. One miss is a failure;
 *    that is the `surface/95` case, where the whole attribute was the defect.
 *  - A `const`/`let` string is checked only when it is **already mostly
 *    Tailwind** — 60% of its tokens resolve. That is what makes an extracted
 *    `const note = "mt-2 rounded-lg …"` reachable without a vocabulary list to
 *    maintain: the compiled CSS is the oracle for what a class list looks like,
 *    so an Arabic sentence and a URL fall under the threshold on their own.
 *
 * A token inside `${…}` is skipped — it is a runtime value, not a class.
 *
 * Two things the first cut of this script got wrong, both worth keeping here
 * because they are the ways a checker like this reports noise and gets muted:
 *
 *  - **It scanned every string literal, so SVG path data became tokens.**
 *    `d="M4 13v-1a8 8 0 0 1 16 0v1"` is eight "classes", and enough of them
 *    "resolved" to clear the threshold. Only `const`/`let`/`var` initialisers
 *    are scanned now — the declaration keyword is what a JSX attribute cannot
 *    have, so no heuristic about the content is needed.
 *  - **`css.includes(".16")` matched `rgba(255,255,255,0.16)`.** A substring
 *    test cannot tell a class selector from the decimal point in a colour, so
 *    numeric tokens resolved against arbitrary numbers and propped the ratio
 *    up. The lookup is selector-boundary-aware now.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** Tailwind's CSS-escaped form of a class name, as it appears in a selector. */
function escapeClass(token: string): string {
  return token.replace(/[.:/[\]()!#%,+*&<>'"=]/g, (ch) => `\\${ch}`);
}

function filesUnder(dir: string, ext: string): string[] {
  try {
    return readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter((name) => name.endsWith(ext))
      .map((name) => join(dir, name));
  } catch {
    return [];
  }
}

const cssFiles = [...filesUnder(".next/static", ".css")];
if (cssFiles.length === 0) {
  console.error("no compiled CSS under .next/static — run `npm run build` (or `npm run dev`) first");
  process.exit(2);
}

const css = cssFiles.map((file) => readFileSync(file, "utf8")).join("\n");

/**
 * Is there a rule for this class?
 *
 * The trailing lookahead is the load-bearing part: a plain `includes` matched
 * `.16` inside `rgba(255,255,255,0.16)` and `.0` inside `0.08`, so numeric
 * tokens resolved against colours and lengths. A class selector ends at a
 * character that cannot continue a class name.
 */
const emitted = (token: string) => {
  const selector = `.${escapeClass(token)}`.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
  return new RegExp(`${selector}(?![-\\w\\\\])`).test(css);
};

/** Not utilities: React/Tailwind escape hatches that never emit a rule. */
const NOT_A_UTILITY = new Set(["group", "peer", "contents", "dark", "ltr", "rtl"]);

const sources = filesUnder("src", ".tsx");
const misses: Array<{ token: string; file: string }> = [];
const seen = new Set<string>();

function check(raw: string, file: string, strict: boolean) {
  const tokens = raw
    .replace(/\$\{[^}]*\}/g, " ") // runtime values are not classes
    .split(/\s+/)
    .filter((token) => token && !NOT_A_UTILITY.has(token));
  if (tokens.length === 0) return;

  const missing = tokens.filter((token) => !emitted(token));
  // A non-`className` literal only counts as a class list when most of it
  // already resolves; otherwise every Arabic sentence in the app is a finding.
  if (!strict && (tokens.length < 2 || missing.length / tokens.length > 0.4)) return;

  for (const token of missing) {
    const key = `${file}|${token}`;
    if (seen.has(key)) continue;
    seen.add(key);
    misses.push({ token, file });
  }
}

for (const file of sources) {
  const text = readFileSync(file, "utf8");

  for (const m of text.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\}|\{"([^"]*)"\})/g)) {
    check(m[1] ?? m[2] ?? m[3] ?? "", file, true);
  }
  // Extracted class lists — `const note = "mt-2 rounded-lg …"`. The declaration
  // keyword is the discriminator that keeps `d="M4 13v-1a8 8 0 0 1 16 0v1"` out.
  for (const m of text.matchAll(/(?:const|let|var)\s+[\w$]+\s*(?::[^=]*)?=\s*(?:"([^"]*)"|`([^`]*)`)/g)) {
    check(m[1] ?? m[2] ?? "", file, false);
  }
}

console.log(`${sources.length} components, ${cssFiles.length} CSS files, ${css.length} bytes\n`);

if (misses.length === 0) {
  console.log("OK — every class asked for is emitted.");
  process.exit(0);
}

console.log(`${misses.length} class(es) that emit NOTHING:\n`);
for (const { token, file } of misses) console.log(`  ${token.padEnd(46)} ${file}`);
console.log("\nEach one is a style the browser never receives. Usually an opacity or");
console.log("variant modifier on a custom `@utility` (which do not support them), or a typo.");
process.exit(1);
