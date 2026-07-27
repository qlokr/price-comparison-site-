import { NextResponse, type NextRequest } from "next/server";

/**
 * Back-compat redirect: the results page moved from `/search?q=…` to
 * `/results/[query]`. Anything still pointing at the old URL lands correctly.
 */
export function GET(request: NextRequest) {
  const query = (request.nextUrl.searchParams.get("q") ?? "").trim();
  const target = query ? `/results/${encodeURIComponent(query)}` : "/";
  return NextResponse.redirect(new URL(target, request.nextUrl.origin), 308);
}
