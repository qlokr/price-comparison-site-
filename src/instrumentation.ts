/**
 * Next runs this once per server process, before handling requests.
 * Used only to start the background price refresh — itself a no-op unless
 * `PRICE_REFRESH_ENABLED=1` and at least one store is opted in.
 *
 * **Never import `node:*` here, directly or through a dynamic import.** This
 * file is bundled for the edge and browser builds as well, and webpack resolves
 * imports statically — a `NEXT_RUNTIME` guard stops execution but not
 * resolution, so the build fails with:
 *
 *   UnhandledSchemeError: Reading from "node:dns" is not handled by plugins
 *
 * Anything needing node built-ins belongs in a route handler or a module that
 * only a server component imports.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { startRefreshJob } = await import("./lib/scrape/refreshJob");
  startRefreshJob();

  // The AliExpress lane. A no-op unless ALIEXPRESS_LANE_ENABLED=1, and it never
  // touches the request path — see `aliexpressLane.ts`.
  const { startAliexpressLane } = await import("./lib/scrape/aliexpressLane");
  startAliexpressLane();

  // Pays the DNS/TCP/TLS handshake here rather than inside the first render,
  // where it blew the page's cache-read budget. Not awaited: the first request
  // should not queue behind it either.
  const { warmConnection } = await import("./lib/scrape/cacheAdapter");
  void warmConnection().catch(() => {});
}
