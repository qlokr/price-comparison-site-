import "server-only";

import type { StoreId } from "./types";

/**
 * Affiliate click tracking.
 *
 * Right now clicks are appended to an in-memory ring buffer and (optionally)
 * the server log. That is enough to sanity-check the funnel in dev; for real
 * reporting, replace `recordClick` with an insert into your analytics table or
 * a call to your analytics provider. The call site (`/go/[store]`) never has to
 * change.
 */

export interface ClickEvent {
  storeId: StoreId;
  query: string;
  productId?: string;
  destination: string;
  referer?: string;
  at: number;
}

const RECENT_LIMIT = 200;
const recent: ClickEvent[] = [];

export function recordClick(event: ClickEvent): void {
  recent.push(event);
  if (recent.length > RECENT_LIMIT) recent.shift();

  if (process.env.AFFILIATE_CLICK_LOGGING === "1") {
    console.log(
      `[affiliate-click] store=${event.storeId} q="${event.query}" product=${
        event.productId ?? "-"
      } -> ${event.destination}`,
    );
  }
}

/** Most recent clicks, newest first — used by the dev-only stats endpoint. */
export function recentClicks(limit = 50): ClickEvent[] {
  return recent.slice(-limit).reverse();
}

export function clickTotals(): Record<string, number> {
  return recent.reduce<Record<string, number>>((totals, event) => {
    totals[event.storeId] = (totals[event.storeId] ?? 0) + 1;
    return totals;
  }, {});
}
