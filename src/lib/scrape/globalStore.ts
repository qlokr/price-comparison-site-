/**
 * Process-wide singletons.
 *
 * Next does not give you one module instance per process. Route handlers, RSC
 * rendering and the edge/node layers each get their own module registry, so a
 * plain `const map = new Map()` at module scope becomes *several* maps. The
 * symptom that exposed this: `/api/prices` fetched and cached a real price,
 * `/api/search` saw it, and the results page rendered "no price" — the page was
 * reading a different Map.
 *
 * The price cache getting this wrong shows a stale UI. The **rate limiter**
 * getting it wrong is worse: two instances means two independent 5-second
 * windows, so a store quietly receives double the request rate we promised it.
 *
 * Hanging state off `globalThis` is the standard Next workaround. It survives
 * HMR in development too, which is a bonus — an edit no longer silently drops
 * every cached price.
 */

const REGISTRY = Symbol.for("price-compare-sa.global-store");

type Registry = Record<string, unknown>;

function registry(): Registry {
  const host = globalThis as typeof globalThis & { [REGISTRY]?: Registry };
  if (!host[REGISTRY]) host[REGISTRY] = {};
  return host[REGISTRY];
}

/**
 * Returns the one instance of `key`, creating it on first use.
 * `create` must be cheap and side-effect free — it may run in any layer.
 */
export function globalSingleton<T>(key: string, create: () => T): T {
  const store = registry();
  if (!(key in store)) store[key] = create();
  return store[key] as T;
}

/** Test seam: replaces a singleton that would otherwise need a process restart. */
export function setGlobalSingleton<T>(key: string, value: T): void {
  registry()[key] = value;
}
