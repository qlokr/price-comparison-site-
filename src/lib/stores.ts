import type { Store, StoreId } from "./types";

export const STORES: Record<StoreId, Store> = {
  amazon: {
    id: "amazon",
    name: "Amazon.sa",
    nameAr: "أمازون السعودية",
    domain: "https://www.amazon.sa",
    initials: "az",
    color: "#ff9900",
    onColor: "#1f2937",
  },
  jarir: {
    id: "jarir",
    name: "Jarir",
    nameAr: "مكتبة جرير",
    domain: "https://www.jarir.com",
    initials: "jr",
    color: "#e4002b",
    onColor: "#ffffff",
  },
  noon: {
    id: "noon",
    name: "noon",
    nameAr: "نون",
    domain: "https://www.noon.com",
    initials: "no",
    color: "#feee00",
    onColor: "#1f2937",
  },
  aliexpress: {
    id: "aliexpress",
    name: "AliExpress",
    nameAr: "علي إكسبريس",
    domain: "https://www.aliexpress.com",
    initials: "ae",
    /**
     * A shade darker than AliExpress's own #e62e04, so white clears AA.
     *
     * The chip carries 10px bold initials, which needs 4.5:1; the brand red
     * measured **4.41** and was the last contrast failure on the results page.
     * These chips are a stand-in for logos we have no rights to (see
     * CLAUDE.md), so the exact hue is ours to set — and a chip a shopper cannot
     * read is worse than one a brand guideline would quibble with.
     */
    color: "#d92904",
    onColor: "#ffffff",
  },
  extra: {
    id: "extra",
    name: "eXtra",
    nameAr: "إكسترا",
    domain: "https://www.extra.com",
    initials: "ex",
    // extra.com's own `<meta name="theme-color">`. White on it measures 6.05:1,
    // so the 10px bold initials clear AA without adjusting the hue.
    color: "#0065a4",
    onColor: "#ffffff",
  },
};

/** Fixed display order — every comparison renders all of these, always. */
export const STORE_IDS: StoreId[] = ["amazon", "jarir", "noon", "extra", "aliexpress"];

export const STORE_LIST: Store[] = STORE_IDS.map((id) => STORES[id]);

export function getStore(id: StoreId): Store {
  return STORES[id];
}

export function storeNameAr(id: StoreId): string {
  return STORES[id].nameAr;
}

export function isStoreId(value: string): value is StoreId {
  return value in STORES;
}
