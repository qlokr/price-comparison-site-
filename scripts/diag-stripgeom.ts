/**
 * The trending strip's measured geometry, at the widths that decide the fix.
 *
 *   npm run diag:stripgeom -- --url http://localhost:3100/
 *
 * The drift loop returns early on `scrollWidth - clientWidth <= 1`, so whether
 * the row moves at all is a question about **pixels**, not about the animation.
 * A row that fits its viewport has nowhere to drift to and sits still, which
 * looks exactly like a broken loop — so this prints the numbers instead of
 * arguing from card counts.
 *
 * Same zero-dependency CDP transport as `diag-strip.ts` and `diag-cls.ts`.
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

const WIDTHS = [390, 1280, 1920];

async function measure(width: number) {
  const port = 9700 + Math.floor(Math.random() * 200);
  const profile = mkdtempSync(join(tmpdir(), "geom-chrome-"));
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      `--window-size=${width},900`,
      "--no-first-run",
      "--no-default-browser-check",
      "--hide-scrollbars",
    ],
    { stdio: "ignore" },
  );
  try {
    let target = "";
    for (let i = 0; i < 120 && !target; i += 1) {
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
    const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      const waiter = message.id != null ? pending.get(message.id) : undefined;
      if (!waiter) return;
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(JSON.stringify(message.error)));
      else waiter.resolve(message.result);
    });
    const send = (method: string, params: Record<string, unknown> = {}) =>
      new Promise<any>((resolve, reject) => {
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
     * **Headless Chrome asks for `prefers-reduced-motion: reduce` by default**,
     * and the component honours it by never starting the loop. Without this
     * override the row measures as motionless at every width — which is the
     * same reading a genuinely broken animation gives. `diag-strip.ts` opens
     * with an assertion about exactly this for the same reason.
     */
    await send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-motion", value: "no-preference" }],
    });
    await send("Page.navigate", { url });
    await new Promise((r) => setTimeout(r, 3500));

    const health = await evaluate(`(async () => {
      const frames = await new Promise((resolve) => {
        let n = 0; const t0 = performance.now();
        const tick = () => { n += 1; if (performance.now() - t0 < 500) requestAnimationFrame(tick); else resolve(n); };
        requestAnimationFrame(tick);
      });
      return { frames, hidden: document.hidden, reduced: matchMedia('(prefers-reduced-motion: reduce)').matches };
    })()`);

    const before = await evaluate(`(() => {
      const el = document.querySelector('.trending-strip');
      if (!el) return null;
      const card = el.querySelector('li');
      return {
        cards: el.querySelectorAll('li').length,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        max: el.scrollWidth - el.clientWidth,
        cardWidth: card ? Math.round(card.getBoundingClientRect().width) : 0,
        gap: parseFloat(getComputedStyle(el).columnGap || '0'),
        dir: getComputedStyle(el).direction,
      };
    })()`);
    if (!before) return { width, missing: true } as const;

    // Does it actually move? 1.5s of wall clock, same test the loop is judged on.
    const start = await evaluate(`Math.abs(document.querySelector('.trending-strip').scrollLeft)`);
    await new Promise((r) => setTimeout(r, 1500));
    const end = await evaluate(`Math.abs(document.querySelector('.trending-strip').scrollLeft)`);
    return { width, ...before, ...health, drift: Math.round((end - start) * 100) / 100, missing: false } as const;
  } finally {
    chrome.kill();
  }
}

console.log(`url: ${url}`);
console.log(
  `\n${"width".padStart(6)} ${"cards".padStart(6)} ${"card".padStart(6)} ${"gap".padStart(5)} ` +
    `${"scrollW".padStart(8)} ${"clientW".padStart(8)} ${"max".padStart(6)} ${"drift/1.5s".padStart(11)}  verdict`,
);
for (const width of WIDTHS) {
  const m = await measure(width);
  if (m.missing) {
    console.log(`${String(width).padStart(6)}  (no .trending-strip element — zero cards rendered)`);
    continue;
  }
  const verdict = m.max <= 1 ? "STATIC — `if (max <= 1) return`" : "drifts";
  console.log(
    `${String(m.width).padStart(6)} ${String(m.cards).padStart(6)} ${String(m.cardWidth).padStart(6)} ` +
      `${String(m.gap).padStart(5)} ${String(m.scrollWidth).padStart(8)} ${String(m.clientWidth).padStart(8)} ` +
      `${String(m.max).padStart(6)} ${String(m.drift).padStart(11)}  ${verdict}` +
      `   [rAF ${m.frames}/500ms hidden=${m.hidden} reduced=${m.reduced}]`,
  );
}
console.log(
  `\nThe loop's own gate is \`const max = el.scrollWidth - el.clientWidth; if (max <= 1) return;\`` +
    `\nso "does it move" is decided by the max column, not by the animation.`,
);
