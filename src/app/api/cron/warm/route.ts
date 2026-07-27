import { NextResponse, type NextRequest } from "next/server";

import { runWarmCycle, warmQueryList } from "@/lib/scrape/refreshJob";

/**
 * Scheduled cache warm-up: `/api/cron/warm`.
 *
 * Wired to a Vercel Cron in `vercel.json` (every 6h). The queries come from
 * `WARM_QUERIES`; the work goes through `fetchPricesFromStores` exactly like a
 * user request, so the rate limiter, circuit breaker and robots gate all apply.
 *
 * **Authenticated, because it costs money and outbound traffic.** An open
 * endpoint that triggers dozens of store fetches is an abuse vector aimed at
 * our own IP reputation: anyone could call it in a loop and get us blocked.
 * Vercel Cron sends `Authorization: Bearer $CRON_SECRET`; without the secret
 * configured the route refuses to run rather than defaulting to open.
 */

export const dynamic = "force-dynamic";
/** Warming is paced by the rate limiter, so it needs the long end of the budget. */
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET?.trim();

  if (!secret) {
    console.error("[warm] CRON_SECRET is not set — refusing to run");
    return NextResponse.json(
      { error: "warm-up is not configured" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json(
      { error: "unauthorized" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    const summary = await runWarmCycle();
    return NextResponse.json(
      // `summary.queries` is a count; the list is what makes the log useful.
      { ok: true, ...summary, queryList: warmQueryList() },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    console.error("[warm] cycle threw", error);
    return NextResponse.json(
      { error: "warm-up failed" },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
