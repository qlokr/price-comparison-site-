import { freshnessWindowHours } from "@/lib/scrape/refreshJob";

/**
 * Tells shoppers how old the prices can be.
 *
 * A comparison site that implies live prices while serving figures up to six
 * hours old is misleading, and the store's own page is always the authority.
 * Both facts are kept: the refresh window and the checkout caveat are accuracy
 * statements, not disclaimers of incompleteness, so the rewrite shortened the
 * sentence and removed neither. Shown only when live fetching is on.
 */
export function PriceFreshnessNotice() {
  const hours = freshnessWindowHours();

  return (
    <p className="text-xs text-muted">
      {/* «ساعة», not «ساعات»: an Arabic counted noun goes singular from 11 up,
          and the window is 12. The old copy read «12 ساعات تقريباً».

          The checkout caveat used to be repeated here and again under the price
          grid. It is stated once now, under the grid, next to the prices it is
          about — this line is only about age. */}
      تُحدَّث الأسعار كل <span className="ltr-nums">{hours}</span> ساعة.
    </p>
  );
}
