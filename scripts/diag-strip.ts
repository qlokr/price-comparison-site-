/**
 * The trending strip's behaviour, asserted in a real browser.
 *
 *   npm run diag:strip -- --url http://localhost:3100/
 *
 * Every requirement here is a *timing* property of a live scroll container —
 * "drifts", "pauses on hover", "does not resume after a manual scroll" — and
 * none of them is reachable from a unit test or visible in a screenshot. A
 * still frame cannot tell a strip that is drifting from one that is stuck, and
 * the RTL sign error in particular fails silently: the row simply never moves
 * because it is already pinned at scroll position 0.
 *
 * Same zero-dependency CDP transport as `diag-cls.ts`.
 */
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const args = process.argv.slice(2);
const arg = (name: string, fallback = "") => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const url = arg("url", "http://localhost:3100/");

const CHROME =
  process.env.CHROME_PATH ?? "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";

let passed = 0;
let failed = 0;
function check(label: string, ok: boolean, detail = ""): void {
  if (ok) {
    passed += 1;
    console.log(`  ok   ${label}${detail ? ` — ${detail}` : ""}`);
  } else {
    failed += 1;
    console.error(`  FAIL ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

type Send = (method: string, params?: Record<string, unknown>) => Promise<any>;

/**
 * A recent-search history, written before the page loads.
 *
 * «آخر عمليات البحث» reads `localStorage` and renders nothing on a first visit,
 * so without this the row does not exist in any headless run and its assertions
 * would pass by being vacuous. The long entry is the exact one from the report.
 */
const SEED_RECENT = [
  "Lenovo IdeaPad Slim 3 Ryzen 5 8GB 512GB",
  "ايفون 16",
  "بلايستيشن 5",
  "سماعة بلوتوث",
  "شاشة 27 بوصة",
];

async function session(
  reducedMotion: boolean,
  fn: (send: Send, evaluate: (expression: string) => Promise<any>) => Promise<void>,
  viewport: { width: number; height: number } = { width: 1280, height: 900 },
): Promise<void> {
  const port = 9700 + Math.floor(Math.random() * 200);
  const profile = mkdtempSync(join(tmpdir(), "strip-chrome-"));
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      `--window-size=${viewport.width},${viewport.height}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--hide-scrollbars",
    ],
    { stdio: "ignore" },
  );

  try {
    let target = "";
    for (let i = 0; i < 100 && !target; i += 1) {
      try {
        const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as {
          type: string;
          webSocketDebuggerUrl: string;
        }[];
        target = list.find((t) => t.type === "page")?.webSocketDebuggerUrl ?? "";
      } catch {
        /* booting */
      }
      if (!target) await new Promise((r) => setTimeout(r, 100));
    }

    const socket = new WebSocket(target);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener("error", () => reject(new Error("cdp failed")), { once: true });
    });

    let nextId = 1;
    const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      const waiter = message.id != null ? pending.get(message.id) : undefined;
      if (!waiter) return;
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(JSON.stringify(message.error)));
      else waiter.resolve(message.result);
    });

    const send: Send = (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      });

    const evaluate = async (expression: string) => {
      const { result, exceptionDetails } = await send("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (exceptionDetails) throw new Error(JSON.stringify(exceptionDetails));
      return result.value;
    };

    await send("Page.enable");
    await send("Runtime.enable");
    /**
     * State the motion preference explicitly, **before navigating**.
     *
     * Headless Chrome answers `prefers-reduced-motion` with `reduce` by
     * default, which is the correct default for a screenshot tool and silently
     * wrong for this test: the strip reads the query once at mount and returns
     * before starting its loop, so the whole suite measured a strip that was
     * behaving perfectly — for a user who had asked it not to move. Emulating
     * the feature rather than passing a Chrome flag also means the reduce case
     * is asserted against the same mechanism instead of a different one.
     */
    await send("Emulation.setEmulatedMedia", {
      features: [
        { name: "prefers-reduced-motion", value: reducedMotion ? "reduce" : "no-preference" },
      ],
    });
    await send("Emulation.setDeviceMetricsOverride", {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: viewport.width <= 500,
    });
    await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `try { localStorage.setItem("qaran:recent", ${JSON.stringify(JSON.stringify(SEED_RECENT))}); } catch {}`,
    });
    await send("Page.navigate", { url });
    await new Promise((r) => setTimeout(r, 3500));

    await fn(send, evaluate);
    socket.close();
  } finally {
    chrome.kill();
  }
}

const STRIP = `document.querySelector(".trending-strip")`;
const POS = `Math.abs(${STRIP}.scrollLeft)`;
/** The drift is ~18px/s, so a second of it is unmistakable against 0. */
const sample = (ms: number) =>
  `(async () => { const a = ${POS}; await new Promise(r => setTimeout(r, ${ms})); return ${POS} - a; })()`;

console.log("trending strip, normal motion");
await session(false, async (send, evaluate) => {
  check(
    "the browser is not silently asking for reduced motion",
    (await evaluate(`matchMedia("(prefers-reduced-motion: reduce)").matches`)) === false,
  );
  check("the strip exists and overflows", await evaluate(`!!${STRIP} && ${STRIP}.scrollWidth > ${STRIP}.clientWidth`));

  const rtl = await evaluate(`getComputedStyle(${STRIP}).direction`);
  check("the row is RTL", rtl === "rtl", rtl);

  /**
   * Printed unconditionally, because "the strip did not move" has half a dozen
   * indistinguishable causes — a hidden page, no rAF, a clamped negative
   * scrollLeft, a row that does not overflow — and the failure line alone
   * cannot tell them apart.
   */
  console.log(
    "  ..  state:",
    await evaluate(`JSON.stringify({
      visibility: document.visibilityState,
      hidden: document.hidden,
      overflow: ${STRIP}.scrollWidth - ${STRIP}.clientWidth,
      canGoNegative: (() => { ${STRIP}.scrollLeft = -50; const v = ${STRIP}.scrollLeft; ${STRIP}.scrollLeft = 0; return v; })(),
      rafPerSecond: 0,
    })`),
  );
  const frames = await evaluate(
    `(async () => { let n = 0; const t = performance.now();
       await new Promise(r => { const f = () => { n += 1; if (performance.now() - t > 500) r(); else requestAnimationFrame(f); }; requestAnimationFrame(f); });
       return n; })()`,
  );
  console.log("  ..  rAF frames in 500ms:", frames);

  // The one that fails silently: a sign error leaves scrollLeft pinned at 0.
  const drift = await evaluate(sample(1200));
  check("it drifts on its own", drift > 8, `${Math.round(drift)}px in 1.2s`);

  /**
   * Direction-agnostic on purpose. Asserting a *sign* would bake in one of the
   * two RTL `scrollLeft` conventions — the mistake this whole check exists to
   * catch. What must be true in either is that drifting reveals later cards, so
   * the assertion is that the first card has left the start edge.
   */
  const firstCardMoved = await evaluate(
    `(() => {
       const strip = ${STRIP};
       const card = strip.querySelector("li");
       const a = strip.getBoundingClientRect();
       const b = card.getBoundingClientRect();
       return getComputedStyle(strip).direction === "rtl" ? b.right - a.right : a.left - b.left;
     })()`,
  );
  check(
    "drifting reveals later cards, in the direction the text runs",
    firstCardMoved > 8,
    `first card is ${Math.round(firstCardMoved)}px past the start edge`,
  );

  // Hover: dispatched as a real input event so the listener path is the same
  // one a pointer takes. A synthetic `new PointerEvent` would also work here,
  // but Input.dispatchMouseEvent exercises the browser's own hit testing.
  const box = await evaluate(
    `(() => { const r = ${STRIP}.getBoundingClientRect(); return JSON.stringify({x: r.x + r.width/2, y: r.y + r.height/2}); })()`,
  );
  const { x, y } = JSON.parse(box);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await new Promise((r) => setTimeout(r, 200));
  const hovered = await evaluate(sample(1200));
  check("hover pauses it", Math.abs(hovered) < 1, `${hovered.toFixed(2)}px in 1.2s`);

  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
  await new Promise((r) => setTimeout(r, 200));
  const resumed = await evaluate(sample(1200));
  check("and it resumes when the pointer leaves", resumed > 8, `${Math.round(resumed)}px in 1.2s`);

  // Focus is the other half: a card reached by keyboard must not slide away.
  await evaluate(`${STRIP}.querySelector("a").focus()`);
  await new Promise((r) => setTimeout(r, 200));
  const focused = await evaluate(sample(1200));
  check("focus pauses it", Math.abs(focused) < 1, `${focused.toFixed(2)}px in 1.2s`);
  await evaluate(`document.activeElement.blur()`);
  await new Promise((r) => setTimeout(r, 300));

  // Hidden tab. Overriding `document.hidden` rather than actually
  // backgrounding the tab, because a real hidden tab also stops firing
  // `requestAnimationFrame` — which would pass this test without the
  // component's own visibility check existing at all.
  const hiddenDrift = await evaluate(
    `(() => { Object.defineProperty(document, "hidden", { get: () => true, configurable: true }); return document.hidden; })()`,
  );
  check("document.hidden is overridable for the test", hiddenDrift === true);
  const whileHidden = await evaluate(sample(1200));
  check("a hidden tab pauses it", Math.abs(whileHidden) < 1, `${whileHidden.toFixed(2)}px in 1.2s`);
  await evaluate(
    `(() => { Object.defineProperty(document, "hidden", { get: () => false, configurable: true }); return document.hidden; })()`,
  );
  await new Promise((r) => setTimeout(r, 300));

  // Manual scroll: permanent for the session.
  await evaluate(`${STRIP}.dispatchEvent(new WheelEvent("wheel", { deltaX: -120, bubbles: true }))`);
  await new Promise((r) => setTimeout(r, 300));
  const afterWheel = await evaluate(sample(1500));
  check("a wheel scroll stops it", Math.abs(afterWheel) < 1, `${afterWheel.toFixed(2)}px in 1.5s`);

  const afterWait = await evaluate(sample(1500));
  check("...and it does not come back", Math.abs(afterWait) < 1, `${afterWait.toFixed(2)}px in 1.5s`);
});

/**
 * Touch gets its own browser, because "the user took over" is deliberately
 * permanent and module-scoped — once the wheel test above has fired, nothing in
 * that page can drift again, so a touch assertion there would pass whatever the
 * touch handlers did.
 */
console.log("\ntrending strip, touch");
await session(false, async (_send, evaluate) => {
  const touch = (type: string) =>
    evaluate(`(() => { ${STRIP}.dispatchEvent(new TouchEvent("${type}", { bubbles: true })); return true; })()`);

  await touch("touchstart");
  await new Promise((r) => setTimeout(r, 150));
  const held = await evaluate(sample(1200));
  check("a touch pauses it", Math.abs(held) < 1, `${held.toFixed(2)}px in 1.2s`);

  await touch("touchend");
  await new Promise((r) => setTimeout(r, 200));
  const afterTap = await evaluate(sample(1200));
  check("a tap that ends resumes it", afterTap > 8, `${Math.round(afterTap)}px in 1.2s`);

  await touch("touchmove");
  await new Promise((r) => setTimeout(r, 300));
  const afterSwipe = await evaluate(sample(1500));
  check("a swipe stops it for good", Math.abs(afterSwipe) < 1, `${afterSwipe.toFixed(2)}px in 1.5s`);

  check(
    "...and snapping is handed back once the row is theirs",
    (await evaluate(`getComputedStyle(${STRIP}).scrollSnapType`)) !== "none",
  );
});

console.log("\ntrending strip, prefers-reduced-motion: reduce");
await session(true, async (_send, evaluate) => {
  const reduced = await evaluate(`matchMedia("(prefers-reduced-motion: reduce)").matches`);
  check("the preference is applied", reduced === true);
  const drift = await evaluate(sample(1500));
  check("no auto-motion at all", Math.abs(drift) < 1, `${drift.toFixed(2)}px in 1.5s`);
  check(
    "but the row is still scrollable",
    await evaluate(`${STRIP}.scrollWidth > ${STRIP}.clientWidth`),
  );
  check("and snapping is off", (await evaluate(`getComputedStyle(${STRIP}).scrollSnapType`)) === "none");
});

/**
 * The page itself at 320px — the narrowest width the guardrails name, and the
 * one where a fixed-width card or an un-truncated chip shows up as a document
 * wider than its viewport.
 */
for (const width of [320, 390]) {
  console.log(`\npage at ${width}px`);
  await session(
    false,
    async (_send, evaluate) => {
      const overflow = await evaluate(
        `document.documentElement.scrollWidth - document.documentElement.clientWidth`,
      );
      check("no horizontal page overflow", overflow <= 0, `${overflow}px past the viewport`);

      /**
       * Part 5's actual requirement, and the only one a screenshot cannot
       * settle: *no chip may be partially clipped at rest*. Every rendered chip
       * must sit inside its row on both edges — asked on both, not just the
       * end, so the assertion is correct under RTL and LTR alike.
       */
      const chips = await evaluate(
        `(() => {
           const row = document.querySelector('ul[aria-label="آخر عمليات البحث"]');
           if (!row) return JSON.stringify({ found: 0 });
           const box = row.getBoundingClientRect();
           const shown = [...row.children].filter((li) => !li.hidden);
           const clipped = shown.filter((li) => {
             const r = li.getBoundingClientRect();
             return r.left < box.left - 0.5 || r.right > box.right + 0.5;
           });
           return JSON.stringify({ found: shown.length, clipped: clipped.length, total: row.children.length });
         })()`,
      );
      const { found, clipped, total } = JSON.parse(chips);
      check("the recent-search row rendered", found > 0, `${found} of ${total} chips shown`);
      check("no chip is partially clipped at rest", clipped === 0, `${clipped} clipped`);

      // A hidden chip must not still be reachable by keyboard.
      const hiddenFocusable = await evaluate(
        `(() => {
           const row = document.querySelector('ul[aria-label="آخر عمليات البحث"]');
           if (!row) return -1;
           return [...row.children].filter((li) => li.hidden && li.querySelector("a")?.offsetParent !== null).length;
         })()`,
      );
      check("chips that were dropped are not tab stops", hiddenFocusable === 0);

      const longChip = await evaluate(
        `(() => {
           const a = document.querySelector('ul[aria-label="آخر عمليات البحث"] a');
           return JSON.stringify({ width: Math.round(a.getBoundingClientRect().width), title: a.title });
         })()`,
      );
      const parsedChip = JSON.parse(longChip);
      check(
        "a long query is truncated rather than allowed to own the row",
        parsedChip.width <= 190,
        `${parsedChip.width}px`,
      );
      check(
        "...with the full text kept in `title`",
        parsedChip.title === SEED_RECENT[0],
        parsedChip.title,
      );
    },
    { width, height: 760 },
  );
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
