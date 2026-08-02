/**
 * What the trending window actually contains, day by day.
 *
 *   CACHE_BACKEND=redis npm run diag:trending
 *
 * Exists to answer one question with data rather than taste: does a 1-day
 * window have enough sample to rank anything, or does it need 3? Prints each
 * day's bucket and the ranking each candidate window produces, so the two can
 * be compared on the traffic that exists rather than on the traffic hoped for.
 */
import { Redis } from "@upstash/redis";

import { PRODUCTS_BY_ID } from "../src/lib/products.ts";

const redis =
  process.env.CACHE_BACKEND === "redis" &&
  process.env.UPSTASH_REDIS_REST_URL &&
  process.env.UPSTASH_REDIS_REST_TOKEN
    ? new Redis({
        url: process.env.UPSTASH_REDIS_REST_URL,
        token: process.env.UPSTASH_REDIS_REST_TOKEN,
      })
    : null;

if (!redis) {
  console.log("memory backend — nothing recorded across processes. Set CACHE_BACKEND=redis.");
  process.exit(0);
}

const dayKey = (offset: number) =>
  new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);

const DAYS = 7;
const buckets: { day: string; counts: Map<string, number> }[] = [];

for (let i = 0; i < DAYS; i += 1) {
  const day = dayKey(i);
  const row = await redis.zrange<(string | number)[]>(`trend:d:${day}`, 0, -1, {
    withScores: true,
  });
  const counts = new Map<string, number>();
  for (let j = 0; j + 1 < (row?.length ?? 0); j += 2) {
    counts.set(String(row[j]), Number(row[j + 1]));
  }
  buckets.push({ day, counts });
}

console.log("per-day buckets");
for (const { day, counts } of buckets) {
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  console.log(`  ${day}  searches=${String(total).padStart(4)}  distinct=${counts.size}`);
}

function windowRank(days: number) {
  const totals = new Map<string, number>();
  for (const { counts } of buckets.slice(0, days)) {
    for (const [id, n] of counts) totals.set(id, (totals.get(id) ?? 0) + n);
  }
  return {
    total: [...totals.values()].reduce((sum, n) => sum + n, 0),
    distinct: totals.size,
    ranked: [...totals.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])),
  };
}

for (const days of [1, 3, 7]) {
  const { total, distinct, ranked } = windowRank(days);
  console.log(`\n=== ${days}-day window: ${total} searches, ${distinct} distinct products ===`);
  const top = ranked.slice(0, 10);
  console.log(`  showing ${top.length} of ${ranked.length}`);
  for (const [id, n] of top) {
    const name = PRODUCTS_BY_ID.get(id)?.name ?? `(not in catalogue: ${id})`;
    console.log(`  ${String(n).padStart(4)}  ${name}`);
  }
  if (ranked.length === 0) console.log("  (empty — the cold-start list would ship)");
}
