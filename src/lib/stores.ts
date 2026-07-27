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
    color: "#e62e04",
    onColor: "#ffffff",
  },
};

/** Fixed display order — every comparison renders these four, always. */
export const STORE_IDS: StoreId[] = ["amazon", "jarir", "noon", "aliexpress"];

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
