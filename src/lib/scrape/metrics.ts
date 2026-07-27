import "server-only";

import { globalSingleton } from "./globalStore";
import type { StoreId } from "../types";

/**
 * Rolling per-store latency, used to decide which store to ask first.
 *
 * With a bounded queue, order is not cosmetic: the first store to answer is the
 * first card the shopper sees, and the stores here differ by an order of
 * magnitude — Jarir's JSON API returns in ~340ms while a blocked store burns
 * its full 8s timeout. Asking the fast one first makes the page feel finished
 * long before it is.
 *
 * A rolling window rather than a lifetime average, because a store that was
 * slow this morning and fast now should be treated as fast now.
 */

/** Samples kept per store. Small on purpose: this should track, not remember. */
const WINDOW = 20;

const samples = globalSingleton("storeLatency", () => new Map<StoreId, number[]>());

export function recordLatency(storeId: StoreId, ms: number): void {
  if (!Number.isFinite(ms) || ms < 0) return;
  const series = samples.get(storeId) ?? [];
  series.push(ms);
  if (series.length > WINDOW) series.splice(0, series.length - WINDOW);
  samples.set(storeId, series);
}

/** Median latency, or null when the store has not answered yet. */
export function p50(storeId: StoreId): number | null {
  const series = samples.get(storeId);
  if (!series || series.length === 0) return null;
  const sorted = [...series].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Fastest first. Stores with no measurement yet go last — they still get
 * fetched, they just do not get to delay a store we know is quick.
 */
export function byLatency(stores: StoreId[]): StoreId[] {
  return [...stores].sort((a, b) => (p50(a) ?? Infinity) - (p50(b) ?? Infinity));
}

/** Test seam. */
export function resetLatency(): void {
  samples.clear();
}
