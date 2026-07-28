import type { Category, Product, Specs } from "../types";

/**
 * Constructors for the seeded catalogue. Every product file under
 * `src/lib/data/` uses these so the shape stays uniform across ~600 rows.
 */

/** A product someone shops for directly. */
export function device(
  id: string,
  name: string,
  nameAr: string,
  brand: string,
  category: Category,
  type: string,
  basePrice: number,
  specs: Specs,
  keywords: string[] = [],
  model?: string,
  baseModel = "",
): Product {
  return { id, name, nameAr, brand, category, type, family: "device", basePrice, specs, keywords, model, baseModel };
}

/**
 * Something bought *for* a device. `fits` records compatibility for display
 * only — it is never indexed for search, otherwise "iPhone 16" would match
 * every iPhone 16 case in the catalogue.
 */
export function accessory(
  id: string,
  name: string,
  nameAr: string,
  brand: string,
  type: string,
  basePrice: number,
  specs: Specs,
  keywords: string[] = [],
  fits: string[] = [],
  baseModel = "",
): Product {
  return {
    id,
    name,
    nameAr,
    brand,
    category: "accessories",
    type,
    family: "accessory",
    basePrice,
    specs,
    keywords,
    fits,
    baseModel,
  };
}
