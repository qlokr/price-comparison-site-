import type { StoreId } from "./types";

/**
 * Builds the in-app outbound link. Safe to import from client components —
 * it contains no affiliate secrets. `/go/[store]` resolves the real affiliate
 * URL on the server and redirects.
 */
export function buildGoHref(input: {
  storeId: StoreId;
  query: string;
  productId?: string;
}): string {
  const params = new URLSearchParams({ q: input.query });
  if (input.productId) params.set("p", input.productId);
  return `/go/${input.storeId}?${params.toString()}`;
}
