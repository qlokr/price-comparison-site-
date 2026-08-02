/**
 * Redis-backed cache tests, including the cross-process single-flight proof.
 *
 *   npm run test:redis
 *
 * Unlike the other suites this one talks to a real Upstash instance, because
 * the thing being tested — one upstream fetch across *separate processes* — has
 * no meaning inside a single process. `test-cache.ts` covers the same TTL and
 * SWR boundaries against the memory backend; this re-checks them through the
 * network path, where values are JSON round-tripped and keys carry their own
 * expiry.
 *
 * Skips cleanly when `UPSTASH_REDIS_REST_URL` / `_TOKEN` are unset, so it is
 * safe to run anywhere.
 *
 * The lock test spawns two children against one local HTTP server that answers
 * slowly on purpose: without the delay the winner finishes before the loser
 * even starts, and the test would pass on the shared cache alone without ever
 * exercising the lock.
 */
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";

// ---------------------------------------------------------------------------
// .env.local, which plain node (unlike Next) does not read for us.
// ---------------------------------------------------------------------------
function loadEnvLocal(): Record<string, string> {
  try {
    return Object.fromEntries(
      readFileSync(".env.local", "utf8")
        .split(/\r?\n/)
        .filter((line) => line.includes("=") && !line.trim().startsWith("#"))
        .map((line) => {
          const at = line.indexOf("=");
          return [line.slice(0, at).trim(), line.slice(at + 1).trim().replace(/^["']|["']$/g, "")];
        }),
    );
  } catch {
    return {};
  }
}

const fileEnv = loadEnvLocal();
for (const [key, value] of Object.entries(fileEnv)) {
  if (process.env[key] === undefined) process.env[key] = value;
}

const hasRedis = Boolean(
  process.env.UPSTASH_REDIS_REST_URL?.trim() && process.env.UPSTASH_REDIS_REST_TOKEN?.trim(),
);

if (!hasRedis) {
  console.log("SKIP test:redis — UPSTASH_REDIS_REST_URL/TOKEN not set");
  process.exit(0);
}

process.env.CACHE_BACKEND = "redis";

// ---------------------------------------------------------------------------
// The child half: one process, one fetch, exits with the outcome on stdout.
// ---------------------------------------------------------------------------
if (process.argv[2] === "child") {
  const [, , , port, query] = process.argv;
  const { STORE_SCRAPE_CONFIG } = await import("../src/lib/scrape/storeSelectors.ts");
  const { fetchStorePrice } = await import("../src/lib/scrape/priceFetcher.ts");

  const config = STORE_SCRAPE_CONFIG.amazon;
  config.origin = `http://127.0.0.1:${port}`;
  config.searchUrl = `http://127.0.0.1:${port}/s?k={query}`;
  config.minIntervalMs = 0;
  process.env.SCRAPE_AMAZON = "1";

  const result = await fetchStorePrice("amazon", query);
  console.log(JSON.stringify({ source: result.source, price: result.offer?.price ?? null }));
  process.exit(0);
}

// ---------------------------------------------------------------------------
// Parent.
// ---------------------------------------------------------------------------
const { cacheKey, clearPriceCache, readPrice, peekPrice, writePrice, priceTtlMs } = await import(
  "../src/lib/scrape/priceCache.ts"
);
const { RedisAdapter, adapter, setAdapter } = await import(
  "../src/lib/scrape/cacheAdapter.ts"
);
const { Redis } = await import("@upstash/redis");
import type { ScrapedOffer } from "../src/lib/scrape/types.ts";

let pass = 0;
let fail = 0;

function check(label: string, actual: unknown, expected: unknown) {
  if (actual === expected) pass += 1;
  else {
    fail += 1;
    console.log(`FAIL ${label}: got ${JSON.stringify(actual)}, want ${JSON.stringify(expected)}`);
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Unique per run, so a previous run's entries can never satisfy a test. */
const RUN = `t${Date.now()}`;

function offer(price: number): ScrapedOffer {
  return {
    storeId: "amazon",
    name: "Apple iPhone 16 Pro 256GB",
    price,
    currency: "SAR",
    sourcePrice: price,
    sourceCurrency: "SAR",
    url: "https://www.amazon.sa/-/en/dp/B0CHX1W1XY",
    inStock: true,
    exactVariant: true,
    scrapedAt: Date.now(),
  };
}

check("redis backend selected", adapter().name, "redis");

// ---------------------------------------------------------------------------
// Round-trip through the network path.
// ---------------------------------------------------------------------------
{
  const query = `${RUN} roundtrip`;
  await writePrice("amazon", query, offer(4699));

  // Clearing wipes L1 only, so the next read has to come back from Redis.
  clearPriceCache();
  const hit = await readPrice("amazon", query);
  check("value survives the round trip", hit?.entry.offer?.price, 4699);
  check("it comes back fresh", hit?.stale, false);
  check("the original query text survives", hit?.entry.query, query);
  check("the read warms L1", peekPrice("amazon", query)?.entry.offer?.price, 4699);
}

// ---------------------------------------------------------------------------
// TTL boundaries, over the wire. Same rules as the memory suite: fresh below
// 1× TTL, revalidate 1–2×, stale-only 2–4×, gone past 4×.
// ---------------------------------------------------------------------------
{
  /**
   * 2s, not the memory suite's 400ms. A round trip to this instance is ~290ms
   * each way, so a sub-second TTL expires *during* the write-then-read and the
   * entry is stale before the first assertion — measuring the network, not the
   * boundary. Ages are taken from the entry's own `fetchedAt` rather than from
   * accumulated sleeps, so variable latency cannot drift the test either.
   */
  process.env.PRICE_CACHE_TTL_SECONDS = "2";
  check("short ttl applied", priceTtlMs(), 2000);

  const query = `${RUN} ttl`;
  const written = await writePrice("amazon", query, offer(1234));
  const ageAt = async (ms: number) => {
    const wait = written.fetchedAt + ms - Date.now();
    if (wait > 0) await sleep(wait);
    clearPriceCache(); // wipe L1 so the read must come back over the wire
    return readPrice("amazon", query);
  };

  let hit = await ageAt(0);
  check("fresh inside the ttl", hit?.stale, false);
  check("fresh means no revalidation", hit?.revalidate, false);

  hit = await ageAt(2600); // 1.3× TTL — stale, inside the SWR window
  check("stale past the ttl", hit?.stale, true);
  check("and inside the swr window", hit?.revalidate, true);
  check("value still served while stale", hit?.entry.offer?.price, 1234);

  hit = await ageAt(4600); // 2.3× TTL — past SWR, inside the hard limit
  check("past swr: still stale", hit?.stale, true);
  check("past swr: no background refresh", hit?.revalidate, false);
  check("past swr: still readable as fallback", hit?.entry.offer?.price, 1234);

  check("expired past the hard limit", await ageAt(8600), null); // 4.3× TTL

  process.env.PRICE_CACHE_TTL_SECONDS = "43200";
}

// ---------------------------------------------------------------------------
// Negative caching keeps its shorter life through Redis too.
// ---------------------------------------------------------------------------
{
  const query = `${RUN} missing`;
  const written = await writePrice("amazon", query, null);
  check("a miss still lives 30 minutes", written.expiresAt - written.fetchedAt, 30 * 60 * 1000);

  clearPriceCache();
  const hit = await readPrice("amazon", query);
  check("the null round-trips as a hit", hit?.stale, false);
  check("and is still null", hit?.entry.offer, null);
}

// ---------------------------------------------------------------------------
// Fail open. A dead Redis must cost latency, never availability.
// ---------------------------------------------------------------------------
{
  const dead = new RedisAdapter(
    new Redis({ url: "https://127.0.0.1:9", token: "not-a-token", retry: false }),
  );
  setAdapter(dead);

  const query = `${RUN} outage`;
  // Writes must not throw, and must still be readable from this process.
  await writePrice("amazon", query, offer(999));
  const hit = await readPrice("amazon", query);

  check("a write survives a dead redis", hit?.entry.offer?.price, 999);
  check("the adapter latched into degraded mode", dead.isDegraded, true);
  check("a miss is still just a miss", await readPrice("amazon", `${RUN} never-written`), null);
  check("the lock is granted when redis is gone", await dead.lock("lock:x", 1000), true);

  // Back to the real one for the lock test.
  setAdapter(
    new RedisAdapter(
      new Redis({
        url: process.env.UPSTASH_REDIS_REST_URL!,
        token: process.env.UPSTASH_REDIS_REST_TOKEN!,
      }),
    ),
  );
  check("recovered onto a live adapter", adapter().name, "redis");
}

// ---------------------------------------------------------------------------
// The headline: two separate processes, one upstream request.
// ---------------------------------------------------------------------------
{
  let requestCount = 0;

  const PRODUCT_HTML = `
<html><body>
<div data-component-type="s-search-result">
  <h2><a class="a-link-normal" href="/dp/B0CHX1W1XY/ref=x"><span>Apple iPhone 16 Pro 256GB Black Titanium</span></a></h2>
  <div class="a-price"><span class="a-price-whole">4,699</span><span class="a-price-fraction">00</span></div>
</div>
</body></html>`;

  const server = createServer((req, res) => {
    if (req.url === "/robots.txt") {
      res.writeHead(200, { "content-type": "text/plain" });
      res.end("User-agent: *\nAllow: /\n");
      return;
    }
    requestCount += 1;
    // Slow on purpose: the winner must still be fetching when the loser looks,
    // or the loser is served by the cache and the lock is never exercised.
    setTimeout(() => {
      res.writeHead(200, { "content-type": "text/html" });
      res.end(PRODUCT_HTML);
    }, 1500);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  /**
   * A query the matcher will actually accept — it has to match the title the
   * server returns, or the fetch legitimately produces `no-match` and both
   * children read back a cached null. Isolation from previous runs comes from
   * deleting the keys outright rather than from a unique query string.
   */
  const query = "Apple iPhone 16 Pro 256GB";
  clearPriceCache();
  await adapter().delete(cacheKey("amazon", query));
  await adapter().unlock(`lock:${cacheKey("amazon", query)}`);

  const runChild = () =>
    new Promise<{ source: string; price: number | null }>((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [
          "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
          "--import",
          "./scripts/register-hooks.mjs",
          "./scripts/test-redis.ts",
          "child",
          String(port),
          query,
        ],
        { env: { ...process.env, CACHE_BACKEND: "redis" } },
      );

      let out = "";
      let err = "";
      child.stdout.on("data", (chunk) => (out += chunk));
      child.stderr.on("data", (chunk) => (err += chunk));
      child.on("error", reject);
      child.on("close", (code) => {
        const line = out.trim().split(/\r?\n/).filter((l) => l.startsWith("{")).pop();
        if (!line) {
          console.log(`  child exited ${code} with no result:\n${err.trim().slice(0, 600)}`);
          resolve({ source: "none", price: null });
          return;
        }
        resolve(JSON.parse(line));
      });
    });

  const [a, b] = await Promise.all([runChild(), runChild()]);

  check("two processes made one upstream request", requestCount, 1);
  check("both processes returned the price", `${a.price}/${b.price}`, "4699/4699");
  check(
    "one fetched live and the other read the shared cache",
    [a.source, b.source].sort().join("+"),
    "cache+live",
  );

  server.close();
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
