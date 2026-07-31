/**
 * Layout shift and screenshots, over CDP, with no dependency.
 *
 *   npm run diag:cls -- --url http://localhost:3100/ --runs 5
 *   npm run diag:cls -- --url http://localhost:3100/ --shot tmp/shots/home --width 390
 *
 * CLAUDE.md asks for a **range** over repeated runs rather than a point value,
 * because this page's CLS legitimately varies run to run (font swap, the
 * price-cache read landing before or after first paint). One number proves
 * nothing; five runs and a min–max do.
 *
 * Zero dependencies on purpose: Node's global `WebSocket` speaks CDP directly,
 * so this needs neither puppeteer nor playwright. Chrome is launched headless
 * with a throwaway profile so it cannot touch the user's real one.
 */
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const args = process.argv.slice(2);
const arg = (name: string, fallback = "") => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const url = arg("url", "http://localhost:3100/");
const runs = Number(arg("runs", "5"));
const width = Number(arg("width", "1280"));
const height = Number(arg("height", "900"));
const shot = arg("shot");
/** Mobile emulation numbers; 390x844 is the iPhone 14 viewport the notice work used. */
const mobile = width <= 500;

/**
 * `--seed-recent` writes a recent-search history before the page loads.
 *
 * «آخر عمليات البحث» reads `localStorage` and renders nothing on a first visit,
 * which is correct and makes the row invisible to every headless run — the
 * clipped-chip defect it was reported for cannot be photographed without this.
 * The long entry is the exact one named in the report, because a truncation
 * rule is only interesting against the string that overflowed.
 */
const seedRecent = args.includes("--seed-recent");
const SEED_RECENT = [
  "Lenovo IdeaPad Slim 3 Ryzen 5 8GB 512GB",
  "ايفون 16",
  "بلايستيشن 5",
  "سماعة بلوتوث",
  "شاشة 27 بوصة",
];

const CHROME =
  process.env.CHROME_PATH ??
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";

interface Pending {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
}

/** One CDP session against a fresh headless Chrome. */
async function withChrome<T>(fn: (send: Send) => Promise<T>): Promise<T> {
  const port = 9300 + Math.floor(Math.random() * 400);
  const profile = mkdtempSync(join(tmpdir(), "cls-chrome-"));
  const chrome = spawn(
    CHROME,
    [
      "--headless=new",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      `--window-size=${width},${height}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-extensions",
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
    ],
    { stdio: "ignore" },
  );

  try {
    const target = await waitForTarget(port);
    const socket = new WebSocket(target);
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener("error", () => reject(new Error("cdp socket failed")), {
        once: true,
      });
    });

    let nextId = 1;
    const pending = new Map<number, Pending>();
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

    const result = await fn(send);
    socket.close();
    return result;
  } finally {
    chrome.kill();
  }
}

type Send = (method: string, params?: Record<string, unknown>) => Promise<any>;

async function waitForTarget(port: number): Promise<string> {
  for (let i = 0; i < 100; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      const targets = (await response.json()) as { type: string; webSocketDebuggerUrl: string }[];
      const page = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch {
      // Chrome is still booting.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("chrome never exposed a debugging target");
}

/**
 * One page load, returning the cumulative layout shift.
 *
 * The observer is installed through `addScriptToEvaluateOnNewDocument` so it is
 * running before the document's first byte — a `PerformanceObserver` registered
 * after navigation misses the shifts that happen during hydration, which are
 * precisely the ones being measured. `hadRecentInput` entries are excluded, as
 * the metric defines.
 */
async function measure(send: Send, settleMs: number): Promise<number> {
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile,
  });
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `
      window.__cls = 0;
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) window.__cls += entry.value;
        }
      }).observe({ type: "layout-shift", buffered: true });
      ${
        seedRecent
          ? `try { localStorage.setItem("qaran:recent", ${JSON.stringify(JSON.stringify(SEED_RECENT))}); } catch {}`
          : ""
      }
    `,
  });

  await send("Page.navigate", { url });
  await new Promise((resolve) => setTimeout(resolve, settleMs));

  const { result } = await send("Runtime.evaluate", {
    expression: "window.__cls",
    returnByValue: true,
  });
  return Number(result.value ?? 0);
}

if (shot) {
  await withChrome(async (send) => {
    await measure(send, 4000);
    // Full-page rather than viewport: the strip, the chips and the categories
    // are the point and two of the three are below the fold on mobile.
    const { cssContentSize } = await send("Page.getLayoutMetrics");
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height: Math.ceil(cssContentSize.height),
      deviceScaleFactor: 1,
      mobile,
    });
    await new Promise((resolve) => setTimeout(resolve, 600));
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    const path = `${shot}-${width}.png`;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, Buffer.from(data, "base64"));
    console.log(`saved ${path}`);
  });
} else {
  const values: number[] = [];
  for (let i = 0; i < runs; i += 1) {
    values.push(await withChrome((send) => measure(send, 4000)));
  }
  const round = (n: number) => Math.round(n * 10000) / 10000;
  console.log(`${url}  ${width}x${height}  ${runs} runs`);
  console.log(`  values: ${values.map(round).join(", ")}`);
  console.log(`  range:  ${round(Math.min(...values))} – ${round(Math.max(...values))}`);
}
