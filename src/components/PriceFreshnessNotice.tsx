import { freshnessWindowHours } from "@/lib/scrape/refreshJob";

/**
 * Tells shoppers how old the prices can be.
 *
 * Required by the same honesty standard as `MockDataNotice`: a comparison site
 * that implies live prices while serving figures up to six hours old is
 * misleading, and the store's own page is always the authority. Shown only when
 * live fetching is actually on — with scraping off, `MockDataNotice` is the
 * accurate message and this would contradict it.
 */
export function PriceFreshnessNotice() {
  const hours = freshnessWindowHours();

  return (
    <p className="text-xs text-muted">
      يتم تحديث الأسعار كل <span className="ltr-nums">{hours}</span> ساعات تقريباً. قد تختلف
      الأسعار والتوفر عن المتجر — السعر النهائي هو المعروض في صفحة المنتج لدى المتجر.
    </p>
  );
}
