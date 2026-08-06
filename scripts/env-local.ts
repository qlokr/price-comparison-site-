import { readFileSync } from "node:fs";

/**
 * Loads `.env.local` into `process.env`, for the scripts that read the price
 * cache.
 *
 * **This exists because its absence produced a confidently wrong diagnosis.**
 * `next dev` loads `.env.local` automatically; plain `node` does not, and the
 * price cache key is prefixed by `PRICE_CACHE_KEY_PREFIX` (`v2` here). A
 * diagnostic run without it looks under `price:amazon:…` while the app wrote
 * `v2.0:price:amazon:…`, finds nothing, and reports an **empty cache** — which
 * is indistinguishable from a genuinely empty one and was believed for a whole
 * report. Redis held 18 price keys the entire time.
 *
 * The same shape as every other entry in CLAUDE.md's diagnostics table: a tool
 * that does not reproduce the app's configuration measures the tool.
 *
 * **Deliberately not loaded globally from `register-hooks.mjs`.** Doing that
 * would set `SCRAPE_NOON` / `SCRAPE_JARIR` / `SCRAPE_ALIEXPRESS` for every
 * script, and `test:pipeline` has two assertions that expect exactly one
 * enabled store — the trap CLAUDE.md already records for sourcing the file into
 * a shell. So this is opt-in, called by the cache-reading diagnostics only.
 *
 * An inline variable always wins: `CACHE_BACKEND=memory npm run …` still means
 * memory, so the documented override in CLAUDE.md keeps working.
 */
export function loadEnvLocal(file = ".env.local"): string[] {
  let raw: string;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    return [];
  }

  const applied: string[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    // Strip one layer of matching quotes — an Upstash URL is written quoted
    // here, and a quoted URL fails the client's `startsWith("https")` check
    // with a message that blames the URL rather than the quoting.
    const value = trimmed
      .slice(eq + 1)
      .trim()
      .replace(/^(['"])(.*)\1$/, "$2");
    if (process.env[key] !== undefined) continue;
    process.env[key] = value;
    applied.push(key);
  }
  return applied;
}
