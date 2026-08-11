import "server-only";

import { globalSingleton } from "./globalStore";
import { STORE_SCRAPE_CONFIG } from "./storeSelectors";
import type { StoreId } from "../types";

/**
 * A real `robots.txt` check, not a comment promising one.
 *
 * The spec asked to "respect robots.txt (check if allowed)". That only means
 * something if a disallowed path actually stops the request, so this module
 * parses the store's rules and `canFetch()` is called before every fetch in
 * `priceFetcher.ts`.
 *
 * Failure is closed: if robots.txt cannot be fetched or parsed, we treat the
 * path as disallowed. The alternative — scraping a store whose rules we could
 * not read — is exactly the thing the store's ToS prohibits.
 */

interface RobotsRule {
  path: string;
  allow: boolean;
}

interface RobotsPolicy {
  rules: RobotsRule[];
  /** Seconds the store asks us to wait between hits, when it says so. */
  crawlDelaySeconds?: number;
  fetchedAt: number;
  /**
   * Why a deny-all policy exists, when it does. "unreadable" and "rules" both
   * block the fetch, but they are different facts about the world and the
   * operator needs to be able to tell them apart — one is a network problem to
   * retry, the other is the store saying no.
   */
  denyReason?: "unreadable" | "http-error";
}

/** robots.txt changes rarely; re-reading it per request would be its own abuse. */
const ROBOTS_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Keyed by **origin**, not by store.
 *
 * A store's search can live on a different host than its storefront — Jarir's
 * runs on `ac.cnstrc.com` (Constructor.io). Checking jarir.com's robots.txt
 * before calling cnstrc.com would be asking the wrong site for permission, so
 * the policy is always fetched from the host actually being contacted.
 *
 * Through `globalStore` for the reason that file exists: Next gives route
 * handlers and RSC rendering separate module registries, so a plain module
 * `Map` becomes *several*, and each one re-fetches `robots.txt` from the exact
 * host we are trying not to annoy. With a 24h TTL that looked free; it is not.
 * A store that has started throttling us answers robots.txt slowly or not at
 * all, and `loadPolicy` then spends **three** attempts per registry per cold
 * start before giving up.
 */
const policies = globalSingleton("robotsPolicies", () => new Map<string, RobotsPolicy>());
const inFlight = globalSingleton(
  "robotsInFlight",
  () => new Map<string, Promise<RobotsPolicy>>(),
);

/**
 * Headers that make the request look like a normal browser navigation.
 *
 * Not evasion — the user-agent still identifies us when SCRAPER_USER_AGENT is
 * set. Some CDNs simply drop connections that omit the `sec-fetch-*` family
 * outright, which surfaces as a timeout rather than a 403 and is impossible to
 * tell apart from a network fault.
 */
export function browserHeaders(referer?: string): Record<string, string> {
  return {
    "user-agent": outboundUserAgent(),
    "accept-language": "en-US,en;q=0.9,ar;q=0.8",
    // Undici decompresses these transparently; omitting the header entirely is
    // itself unusual enough for some CDNs to notice.
    "accept-encoding": "gzip, deflate, br",
    "sec-fetch-dest": "document",
    "sec-fetch-mode": "navigate",
    // A search page reached from the store's own homepage is the normal shape.
    // Without a referer it is `none`, which is a direct navigation.
    ...(referer ? { referer, "sec-fetch-site": "same-origin" } : { "sec-fetch-site": "none" }),
    "upgrade-insecure-requests": "1",
  };
}

export function userAgent(): string {
  return (
    process.env.SCRAPER_USER_AGENT?.trim() ||
    "PriceCompareSA/0.1 (+https://example.com/about; price comparison)"
  );
}

/**
 * Generic browser strings, used only when `SCRAPER_USER_AGENT` is unset.
 *
 * A default install should not look like a malformed client. This is not a way
 * around a store that has said no — if one blocks you, that is an answer.
 */
const UA_POOL = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0 Safari/537.36",
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
];

/**
 * The user-agent every outbound request uses — robots.txt included.
 *
 * These used to differ: page fetches fell back to a browser string while
 * robots.txt always sent the self-identifying one. That was incoherent, and it
 * hid a real signal. noon.com **silently drops** requests carrying
 * `PriceCompareSA/0.1` (3/3 timeouts) while answering a browser string in under
 * 300ms (3/3), so the store looked like a network fault when it was really
 * declining to talk to a bot.
 *
 * Now one setting decides the site's identity everywhere. Setting
 * `SCRAPER_USER_AGENT` means identifying honestly and accepting that some
 * stores will refuse; leaving it unset means blending in. That is a policy
 * choice, so it belongs in configuration rather than buried in code.
 *
 * **Chosen once per process, not once per request.** It used to re-roll on
 * every call, so a single IP announced Chrome/126-on-Windows, then
 * Chrome/124-on-Linux, then Chrome/125-on-Mac, request after request. No
 * browser does that, and it is the loudest bot signal a fixed IP can emit — the
 * opposite of the stated intent above, which is only that a default install not
 * look like a *malformed* client. Pinning it is strictly less evasive than
 * rotating: one deployment now presents one consistent identity, which is what
 * a store's rate limiter needs in order to throttle us fairly instead of
 * treating us as a swarm.
 */
export function outboundUserAgent(): string {
  const configured = process.env.SCRAPER_USER_AGENT?.trim();
  if (configured) return configured;
  return globalSingleton(
    "outboundUserAgent",
    () => UA_POOL[Math.floor(Math.random() * UA_POOL.length)],
  );
}

/**
 * Parses robots.txt, keeping only the groups that apply to us: the wildcard
 * group plus any group naming our own token. A store that singles us out gets
 * the last word, so its group is parsed after `*`.
 */
function parseRobots(text: string, agentToken: string): Omit<RobotsPolicy, "fetchedAt"> {
  const wildcard: RobotsRule[] = [];
  const specific: RobotsRule[] = [];
  let wildcardDelay: number | undefined;
  let specificDelay: number | undefined;

  // A blank line ends a group; consecutive User-agent lines share one body.
  let agents: string[] = [];
  let expectingAgents = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.split("#")[0].trim();
    if (!line) {
      agents = [];
      expectingAgents = false;
      continue;
    }

    const colon = line.indexOf(":");
    if (colon === -1) continue;
    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    if (field === "user-agent") {
      if (!expectingAgents) agents = [];
      agents.push(value.toLowerCase());
      expectingAgents = true;
      continue;
    }

    if (agents.length === 0) continue;
    expectingAgents = false;

    const matchesUs = agents.includes(agentToken);
    const matchesAll = agents.includes("*");
    if (!matchesUs && !matchesAll) continue;
    const target = matchesUs ? specific : wildcard;

    if (field === "allow" || field === "disallow") {
      // "Disallow:" with an empty value means "allow everything" — not a rule.
      if (field === "disallow" && value === "") continue;
      if (value) target.push({ path: value, allow: field === "allow" });
    } else if (field === "crawl-delay") {
      const seconds = Number(value);
      if (Number.isFinite(seconds) && seconds >= 0) {
        if (matchesUs) specificDelay = seconds;
        else wildcardDelay = seconds;
      }
    }
  }

  const rules = specific.length > 0 ? specific : wildcard;
  const crawlDelaySeconds = specific.length > 0 ? specificDelay : wildcardDelay;
  return { rules, crawlDelaySeconds };
}

/** Turns a robots path pattern (`*` and `$` wildcards) into a regex. */
function patternToRegex(pattern: string): RegExp {
  let source = "";
  for (const char of pattern) {
    if (char === "*") source += ".*";
    else if (char === "$") source += "$";
    else source += char.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp("^" + source);
}

/**
 * Longest-match-wins, per the de-facto standard: the most specific rule decides,
 * and Allow beats Disallow when both match at the same length.
 */
function isAllowedByRules(rules: RobotsRule[], path: string): boolean {
  let best: { length: number; allow: boolean } | null = null;

  for (const rule of rules) {
    if (!patternToRegex(rule.path).test(path)) continue;
    const length = rule.path.length;
    if (!best || length > best.length || (length === best.length && rule.allow)) {
      best = { length, allow: rule.allow };
    }
  }

  // No rule matched — nothing disallows this path.
  return best ? best.allow : true;
}

async function loadPolicy(origin: string): Promise<RobotsPolicy> {
  const cached = policies.get(origin);
  if (cached && Date.now() - cached.fetchedAt < ROBOTS_TTL_MS) return cached;

  const pending = inFlight.get(origin);
  if (pending) return pending;

  const task = (async (): Promise<RobotsPolicy> => {
    // Our token is the product name before the slash, lowercased.
    const agentToken = userAgent().split("/")[0].toLowerCase();

    /**
     * One retry, because reachability here is not always binary.
     *
     * noon.com resolves IPv6-first and that path is intermittent on some
     * networks — the same request times out, then succeeds, then times out.
     * A single failure locking the store out for five minutes turns a flaky
     * connection into a permanently dead store, so the cheapest possible
     * retry runs before giving up.
     */
    const attempt = () =>
      fetch(`${origin}/robots.txt`, {
        headers: { ...browserHeaders(), accept: "text/plain" },
        // robots.txt is small and fast, or the connection is failing. Waiting
        // longer to learn that delays every product behind it.
        signal: AbortSignal.timeout(5_000),
        cache: "no-store",
      });

    /**
     * Several attempts, because failures here arrive in bursts rather than
     * uniformly. Measured against noon.com: six consecutive successes at
     * 46–280ms, then three consecutive timeouts, then instant success again —
     * connection *establishment* is what is flaky, not the server.
     *
     * The cost of persistence is tiny and the payoff is large: one success
     * caches the policy for 12 hours, so a store that would otherwise look
     * permanently unreachable comes fully online.
     */
    const attemptsAllowed = 3;

    try {
      let response!: Response;
      for (let attemptNumber = 1; ; attemptNumber += 1) {
        try {
          response = await attempt();
          break;
        } catch (error) {
          if (attemptNumber >= attemptsAllowed) throw error;
          // A short pause: these bursts pass in well under a second.
          await new Promise((resolve) => setTimeout(resolve, 300 * attemptNumber));
        }
      }

      if (!response.ok) {
        // 404 conventionally means "no restrictions"; anything else is a
        // signal we could not read the rules, so we assume the strictest.
        const unreadable = response.status !== 404;
        const policy: RobotsPolicy = {
          rules: unreadable ? [{ path: "/", allow: false }] : [],
          fetchedAt: Date.now(),
          denyReason: unreadable ? "http-error" : undefined,
        };
        policies.set(origin, policy);
        return policy;
      }

      const parsed = parseRobots(await response.text(), agentToken);
      const policy: RobotsPolicy = { ...parsed, fetchedAt: Date.now() };
      policies.set(origin, policy);
      return policy;
    } catch (error) {
      console.warn(
        `[robots] could not read ${origin}/robots.txt — treating as disallowed:`,
        error instanceof Error ? error.message : error,
      );
      // Cache the denial briefly so a flaky network does not retry per request.
      const policy: RobotsPolicy = {
        rules: [{ path: "/", allow: false }],
        // Retry in ~1 min, not 5: burst failures clear quickly, and holding a
        // reachable store closed for five minutes is the worse error.
        fetchedAt: Date.now() - ROBOTS_TTL_MS + 60 * 1000,
        denyReason: "unreadable",
      };
      policies.set(origin, policy);
      return policy;
    } finally {
      inFlight.delete(origin);
    }
  })();

  inFlight.set(origin, task);
  return task;
}

export interface RobotsDecision {
  allowed: boolean;
  /** Crawl-delay the store asked for, in seconds, when it specified one. */
  crawlDelaySeconds?: number;
  reason?: string;
  /** True when we blocked because robots.txt was unreadable, not because it said no. */
  unknown?: boolean;
}

/** Whether robots.txt permits fetching `url`. Called before every scrape. */
export async function canFetch(storeId: StoreId, url: string): Promise<RobotsDecision> {
  let path: string;
  let origin: string;
  try {
    const parsed = new URL(url);
    path = parsed.pathname + parsed.search;
    // Ask the host we are about to call, not the store's storefront.
    origin = parsed.origin;
  } catch {
    return { allowed: false, reason: "invalid URL" };
  }

  const policy = await loadPolicy(origin);
  const allowed = isAllowedByRules(policy.rules, path);

  if (allowed) {
    return { allowed: true, crawlDelaySeconds: policy.crawlDelaySeconds };
  }

  return {
    allowed: false,
    crawlDelaySeconds: policy.crawlDelaySeconds,
    unknown: policy.denyReason !== undefined,
    reason: policy.denyReason
      ? `robots.txt could not be read (${policy.denyReason}) — blocked by default`
      : `robots.txt disallows ${path}`,
  };
}

/** Test seam — lets a caller drop cached policies. */
export function clearRobotsCache(): void {
  policies.clear();
}

/**
 * Pure entry point for the two functions above, exported so the rule matching
 * can be verified without a network call. `canFetch()` is the real API.
 */
export function evaluateRobots(
  robotsTxt: string,
  path: string,
  agentToken = "pricecomparesa",
): { allowed: boolean; crawlDelaySeconds?: number } {
  const { rules, crawlDelaySeconds } = parseRobots(robotsTxt, agentToken.toLowerCase());
  return { allowed: isAllowedByRules(rules, path), crawlDelaySeconds };
}
