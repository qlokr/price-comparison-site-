import { NextResponse, type NextRequest } from "next/server";

import { searchProducts } from "@/lib/data-source";
import { isCategory } from "@/lib/products";

/**
 * JSON search endpoint:
 * `/api/search?q=ايفون 16&limit=10&category=smartphones&brands=Apple&min=2000&max=6000`
 *
 * The pages fetch data directly on the server, so this route exists for client
 * widgets, a future mobile app, and manual testing. It mirrors the same cached
 * `searchProducts()` call, so it cannot drift from what the pages show.
 */

const MAX_LIMIT = 50;

function parseInteger(value: string | null, fallback: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return Math.min(Math.floor(parsed), max);
}

function parseOptionalNumber(value: string | null): number | undefined {
  if (value === null || value === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const query = (params.get("q") ?? "").trim();
  const category = params.get("category") ?? "";

  if (!query && !category) {
    return NextResponse.json(
      { error: "يجب تحديد كلمة البحث 'q' أو الفئة 'category'" },
      { status: 400 },
    );
  }
  if (query.length > 120) {
    return NextResponse.json({ error: "كلمة البحث طويلة جداً (الحد 120 حرفاً)" }, { status: 400 });
  }

  try {
    const brands = (params.get("brands") ?? "")
      .split(",")
      .map((brand) => brand.trim())
      .filter(Boolean);

    const result = await searchProducts({
      query,
      category: isCategory(category) ? category : undefined,
      brands: brands.length > 0 ? brands : undefined,
      minPrice: parseOptionalNumber(params.get("min")),
      maxPrice: parseOptionalNumber(params.get("max")),
      limit: parseInteger(params.get("limit"), 24, MAX_LIMIT) || 24,
      offset: parseInteger(params.get("offset"), 0, 5000),
    });

    return NextResponse.json(result, {
      headers: {
        // Matches the server-side cache TTL so both layers expire together.
        "Cache-Control": `public, max-age=0, s-maxage=${process.env.SEARCH_CACHE_TTL_SECONDS ?? 300}, stale-while-revalidate=60`,
      },
    });
  } catch (error) {
    console.error("[api/search] failed", error);
    return NextResponse.json({ error: "تعذّر جلب الأسعار" }, { status: 500 });
  }
}
