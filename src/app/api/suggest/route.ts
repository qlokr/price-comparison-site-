import { NextResponse, type NextRequest } from "next/server";

import { getSuggestions } from "@/lib/data-source";

/** Typeahead source for `SearchBar`: `/api/suggest?q=iph`. */
export async function GET(request: NextRequest) {
  const query = (request.nextUrl.searchParams.get("q") ?? "").trim();

  if (query.length < 2) {
    return NextResponse.json({ suggestions: [] });
  }

  try {
    const suggestions = await getSuggestions(query.slice(0, 120), 6);
    return NextResponse.json(
      { suggestions },
      { headers: { "Cache-Control": "public, max-age=60, s-maxage=300" } },
    );
  } catch (error) {
    console.error("[api/suggest] failed", error);
    // Suggestions are a nicety — degrade quietly rather than surfacing an error.
    return NextResponse.json({ suggestions: [] });
  }
}
