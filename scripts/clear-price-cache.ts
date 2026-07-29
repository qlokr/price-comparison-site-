/**
 * Deletes every cached price, so the next render refetches from the stores.
 *
 *   CACHE_BACKEND=redis npm run cache:clear          # dry run, counts only
 *   CACHE_BACKEND=redis npm run cache:clear -- --yes # actually deletes
 *
 * A matcher change does not touch what is already cached: `ScrapedOffer` holds
 * the store title and price that the *old* rules accepted, and `cachedOffers.ts`
 * renders them without re-matching. So a wrong price fixed here keeps rendering
 * until its entry expires (`PRICE_CACHE_TTL_HOURS`, 12) or is deleted.
 *
 * Scoped to this app's own keys — `price:<store>:<hash>` — rather than
 * `FLUSHDB`, because the Upstash instance may not be ours alone. Deleting is
 * always safe: every entry is refetchable, and a miss costs one store request.
 *
 * The in-process tiers (L1, and the search cache in `lib/cache.ts`) live in the
 * server process and are cleared by restarting it.
 */
import { Redis } from "@upstash/redis";

const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
if (!url || !token) {
  console.error("UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN are unset.");
  console.error("Load them first:  set -a && . ./.env.local && set +a");
  process.exit(1);
}

const apply = process.argv.includes("--yes");
const redis = new Redis({ url, token });

let cursor = "0";
let found = 0;
let deleted = 0;
const byStore = new Map<string, number>();

do {
  const [next, keys] = await redis.scan(cursor, { match: "price:*", count: 500 });
  cursor = String(next);
  if (keys.length === 0) continue;
  found += keys.length;
  for (const key of keys) {
    const store = String(key).split(":")[1] ?? "?";
    byStore.set(store, (byStore.get(store) ?? 0) + 1);
  }
  if (apply) {
    await redis.del(...(keys as string[]));
    deleted += keys.length;
  }
} while (cursor !== "0");

for (const [store, n] of [...byStore].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${store.padEnd(12)} ${n}`);
}
console.log(
  apply
    ? `deleted ${deleted} of ${found} price keys`
    : `${found} price keys would be deleted — re-run with --yes`,
);
