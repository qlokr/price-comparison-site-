import "server-only";

import { Redis } from "@upstash/redis";

import { globalSingleton, setGlobalSingleton } from "./globalStore";
import type { CachedPrice } from "./priceCache";

/**
 * Where cached prices live.
 *
 * Two implementations, chosen by `CACHE_BACKEND` at module load: `memory` for
 * dev and single-instance deploys, `redis` for anything running more than one
 * instance, where an in-process Map means each instance re-fetches everything
 * the others already have.
 *
 * ## The sync `peek`
 *
 * Every method is async except `peek`, and that asymmetry is the whole design.
 * Measured against the configured Upstash instance: a warm round-trip is
 * **289ms**, and a results page reads 24 products × 4 stores. Awaiting those
 * one at a time is a **27-second** render; even pipelined it is 292ms added to
 * every page, including the overwhelmingly common case where no prices are
 * cached at all because scraping is off.
 *
 * So the render path never awaits. It calls `peek()`, which reads the
 * in-process L1 and returns immediately, and the progressive stream built in
 * Phase 3 fills in anything L1 does not have — which is exactly the mechanism
 * that already exists for live prices. `RedisAdapter` keeps its own
 * `MemoryAdapter` as that L1, populated on every read-through and write.
 *
 * ## Failing open
 *
 * A cache outage must cost latency, never availability. Every Redis call is
 * wrapped: on failure the adapter logs once and serves L1 for the rest of the
 * process lifetime. A dead Redis degrades this to exactly the memory backend.
 */
export interface CacheAdapter {
  readonly name: "memory" | "redis";

  /** Synchronous L1 read. Never awaits, never touches the network. */
  peek(key: string): CachedPrice | null;

  get(key: string): Promise<CachedPrice | null>;
  /**
   * Reads many keys in **one** round trip, in the order asked.
   *
   * The render path needs this, not `get()` in a loop: a results page covers 20
   * products × 4 stores, and 80 sequential round trips is ~23s against a remote
   * instance. One `MGET` is ~292ms regardless of key count.
   */
  getMany(keys: string[]): Promise<(CachedPrice | null)[]>;
  /** `keyTtlMs` is the entry's lifetime; expiry boundaries live in the value. */
  set(key: string, entry: CachedPrice, keyTtlMs: number): Promise<void>;
  delete(key: string): Promise<void>;

  /** `SET NX PX`. True when this caller took the lock. */
  lock(key: string, ttlMs: number): Promise<boolean>;
  unlock(key: string): Promise<void>;

  /** Local view only — see `priceCache.cachedQueries()` for why. */
  localEntries(): CachedPrice[];
  clear(): void;
}

/** Bounded like `lib/cache.ts`, but larger: one entry per store per query. */
const MAX_ENTRIES = 2000;

export class MemoryAdapter implements CacheAdapter {
  readonly name = "memory" as const;

  // Explicit field rather than a constructor parameter property: Node's
  // strip-only TypeScript loader (used by the test scripts) rejects those.
  private readonly entries = new Map<string, CachedPrice>();

  peek(key: string): CachedPrice | null {
    return this.entries.get(key) ?? null;
  }

  async get(key: string): Promise<CachedPrice | null> {
    return this.peek(key);
  }

  async getMany(keys: string[]): Promise<(CachedPrice | null)[]> {
    return keys.map((key) => this.peek(key));
  }

  async set(key: string, entry: CachedPrice): Promise<void> {
    if (this.entries.size >= MAX_ENTRIES) this.evict();
    this.entries.set(key, entry);
  }

  async delete(key: string): Promise<void> {
    this.entries.delete(key);
  }

  /**
   * In-process locking is what `singleFlight`'s promise map already does, and
   * it does it better — a joined promise beats a poll loop. This exists so the
   * interface is uniform; the memory backend never reaches the poll path.
   */
  async lock(_key: string, _ttlMs: number): Promise<boolean> {
    return true;
  }

  async unlock(_key: string): Promise<void> {}

  localEntries(): CachedPrice[] {
    return [...this.entries.values()];
  }

  clear(): void {
    this.entries.clear();
  }

  /** Drops the oldest fifth once full. Cheap, and these are all refetchable. */
  private evict(): void {
    const sorted = [...this.entries.entries()].sort((a, b) => a[1].fetchedAt - b[1].fetchedAt);
    for (const [key] of sorted.slice(0, Math.ceil(MAX_ENTRIES * 0.2))) this.entries.delete(key);
  }
}

export class RedisAdapter implements CacheAdapter {
  readonly name = "redis" as const;

  /** Read-through L1, and the whole cache once Redis has let us down. */
  private readonly l1 = new MemoryAdapter();
  private degraded = false;
  private readonly redis: Redis;

  constructor(redis: Redis) {
    this.redis = redis;
  }

  peek(key: string): CachedPrice | null {
    return this.l1.peek(key);
  }

  async get(key: string): Promise<CachedPrice | null> {
    const local = this.l1.peek(key);
    if (local) return local;
    if (this.degraded) return null;

    const raw = await this.guard("get", () => this.redis.get<CachedPrice>(key));
    if (!raw) return null;

    // Warm L1 so the render path can see it without awaiting anything.
    await this.l1.set(key, raw);
    return raw;
  }

  /**
   * L1 for whatever it already knows, one `MGET` for the rest.
   *
   * Splitting the two matters on a warm process: the misses are usually a
   * handful of keys, and asking Redis only for those keeps the payload small
   * without costing an extra round trip.
   */
  async getMany(keys: string[]): Promise<(CachedPrice | null)[]> {
    const out: (CachedPrice | null)[] = keys.map((key) => this.l1.peek(key));
    if (this.degraded) return out;

    const missing = keys.map((key, index) => ({ key, index })).filter(({ index }) => !out[index]);
    if (missing.length === 0) return out;

    const fetched = await this.guard("mget", () =>
      this.redis.mget<(CachedPrice | null)[]>(...missing.map(({ key }) => key)),
    );
    if (!fetched) return out;

    await Promise.all(
      missing.map(async ({ key, index }, slot) => {
        const value = fetched[slot];
        if (!value) return;
        out[index] = value;
        // Warm L1 so a second render in this process is free.
        await this.l1.set(key, value);
      }),
    );

    return out;
  }

  async set(key: string, entry: CachedPrice, keyTtlMs: number): Promise<void> {
    await this.l1.set(key, entry);
    if (this.degraded) return;
    await this.guard("set", () => this.redis.set(key, entry, { px: Math.max(1, Math.round(keyTtlMs)) }));
  }

  async delete(key: string): Promise<void> {
    await this.l1.delete(key);
    if (this.degraded) return;
    await this.guard("delete", () => this.redis.del(key));
  }

  async lock(key: string, ttlMs: number): Promise<boolean> {
    // Degraded means every instance thinks it holds the lock. That is the
    // right failure: duplicated upstream fetches, not a stalled page.
    if (this.degraded) return true;
    const result = await this.guard("lock", () =>
      this.redis.set(key, "1", { nx: true, px: Math.max(1, Math.round(ttlMs)) }),
    );
    // `guard` returns null both when Redis threw and when NX lost the race.
    // A thrown call has already flipped `degraded`, so re-check it.
    return this.degraded ? true : result === "OK";
  }

  async unlock(key: string): Promise<void> {
    if (this.degraded) return;
    await this.guard("unlock", () => this.redis.del(key));
  }

  localEntries(): CachedPrice[] {
    return this.l1.localEntries();
  }

  clear(): void {
    this.l1.clear();
  }

  /**
   * Runs a Redis call, and on any failure drops this process to L1 for good.
   *
   * Deliberately one-way: a flapping connection that recovers and fails again
   * would otherwise re-introduce a multi-second stall on every request. The
   * process restarts often enough (deploys, serverless recycling) that latching
   * is the honest trade.
   */
  private async guard<T>(op: string, run: () => Promise<T>): Promise<T | null> {
    this.commands += 1;
    try {
      return await run();
    } catch (error) {
      if (!this.degraded) {
        this.degraded = true;
        console.error(
          `[cache] Redis ${op} failed — falling back to in-memory for this process:`,
          error instanceof Error ? error.message : error,
        );
      }
      return null;
    }
  }

  /**
   * Round trips issued since boot. One per `guard` call, so an `MGET` of 80
   * keys counts once — which is exactly the number worth watching: the render
   * path must cost one command per page, not one per cell.
   */
  private commands = 0;

  get commandCount(): number {
    return this.commands;
  }

  /** Test seam: lets a test assert the fail-open path without killing a server. */
  forceDegraded(): void {
    this.degraded = true;
  }

  get isDegraded(): boolean {
    return this.degraded;
  }
}

/**
 * The process-wide adapter, selected once from the environment.
 *
 * A missing URL or token with `CACHE_BACKEND=redis` is a misconfiguration, not
 * a reason to crash the server — it logs and uses memory, same as any other
 * Redis failure.
 */
function build(): CacheAdapter {
  if ((process.env.CACHE_BACKEND ?? "").trim().toLowerCase() !== "redis") {
    return new MemoryAdapter();
  }

  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) {
    console.error(
      "[cache] CACHE_BACKEND=redis but UPSTASH_REDIS_REST_URL/TOKEN are unset — using memory",
    );
    return new MemoryAdapter();
  }

  console.info("[cache] backend: redis");
  return new RedisAdapter(new Redis({ url, token }));
}

/** Shared across Next's separate module registries — see `globalStore.ts`. */
export function adapter(): CacheAdapter {
  return globalSingleton("priceCacheAdapter", build);
}

/** Test seam: swaps the backend without a process restart. */
export function setAdapter(next: CacheAdapter): void {
  setGlobalSingleton("priceCacheAdapter", next);
}

/**
 * Opens the Redis connection at boot instead of inside the first render.
 *
 * Measured: a warm round trip to the configured instance is ~290ms, but the
 * *first* one in a process is 600–900ms — DNS, TCP and TLS on top of the query.
 * On Vercel almost every request is a fresh process, so that handshake landed
 * inside the first page render, blew the 400ms read budget, and the page
 * rendered with no prices: the cold-start case the batched read exists to fix
 * was the one case it silently failed.
 *
 * Paying it here costs nothing a user waits for. Failures are ignored on
 * purpose — this is an optimisation, and `guard()` already handles a dead Redis.
 */
export async function warmConnection(): Promise<void> {
  const store = adapter();
  if (store.name !== "redis") return;

  /**
   * Three, not one. The connection does not warm in a single round trip —
   * measured against the configured instance, consecutive identical reads went
   * 863ms → 446ms → 289ms → 286ms. One ping still left the first real render
   * paying ~450ms, over its budget. Three reaches the steady state.
   */
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const startedAt = Date.now();
    await store.get("price:__connection_warmup__").catch(() => null);
    console.info(`[cache] redis warm-up ${attempt}/3: ${Date.now() - startedAt}ms`);
  }
}
