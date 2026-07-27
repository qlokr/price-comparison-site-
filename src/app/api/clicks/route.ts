import { NextResponse } from "next/server";

import { clickTotals, recentClicks } from "@/lib/analytics";

/**
 * Dev-only affiliate click feed, so you can verify tracking works end to end.
 * Blocked in production: it would otherwise expose outbound traffic publicly.
 * Replace with a proper authenticated dashboard when you need real reporting.
 */
export async function GET() {
  if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Not available" }, { status: 404 });
  }

  return NextResponse.json(
    { totals: clickTotals(), recent: recentClicks(50) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
