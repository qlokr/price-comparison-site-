/**
 * Tiny in-process TTL cache.
 *
 * The mock source is cheap, but the cache sits in front of it on purpose: once
 * a real source does network calls or DB queries, throttling repeated searches
 * for the same term is already wired in. On serverless it is per-instance —
 * swap the Map for Redis / Vercel KV when you need a shared cache.
 */

interface Entry<T> {
  value: T;
  expiresAt: number;
}

const store = new Map<string, Entry<unknown>>();

/** Hard cap so a long-lived server cannot grow the cache without bound. */
const MAX_ENTRIES = 500;

function ttlMs(): number {
  const seconds = Number(process.env.SEARCH_CACHE_TTL_SECONDS ?? 300);
  return (Number.isFinite(seconds) && seconds > 0 ? seconds : 300) * 1000;
}

export async function cached<T>(key: string, produce: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.expiresAt > now) {
    return hit.value as T;
  }

  const value = await produce();

  if (store.size >= MAX_ENTRIES) {
    // Cheap eviction: drop expired entries, and the oldest key if that is not enough.
    for (const [k, entry] of store) {
      if (entry.expiresAt <= now) store.delete(k);
    }
    if (store.size >= MAX_ENTRIES) {
      const oldest = store.keys().next();
      if (!oldest.done) store.delete(oldest.value);
    }
  }

  store.set(key, { value, expiresAt: now + ttlMs() });
  return value;
}

export function clearCache(): void {
  store.clear();
}

/** Drops one entry, for a caller that has decided its own result is not worth keeping. */
export function forget(key: string): void {
  store.delete(key);
}
