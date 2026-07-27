/**
 * Explains empty price cells.
 *
 * This used to warn that prices were seeded ("أسعار تجريبية"). There are no
 * seeded prices any more — a price is shown only when a store actually returned
 * one, and otherwise the cell is empty. The notice now explains that emptiness,
 * because a shopper seeing four blank cards deserves to know it means "not
 * fetched", not "broken".
 */
export function MockDataNotice() {
  return (
    <div className="flex gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/[0.08] p-4 text-sm">
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400"
        aria-hidden
      >
        <path d="M12 9v4M12 17h.01" strokeLinecap="round" />
        <path d="M10.3 3.9 2.4 17.3A1.9 1.9 0 0 0 4 20h16a1.9 1.9 0 0 0 1.6-2.7L13.7 3.9a1.9 1.9 0 0 0-3.4 0Z" />
      </svg>
      <p>
        <strong className="font-bold text-amber-700 dark:text-amber-300">
          لا نعرض أسعاراً تقديرية.
        </strong>{" "}
        يظهر السعر فقط عندما نجلبه فعلياً من المتجر. الخانة الفارغة تعني أن السعر لم يُجلب بعد —
        اضغط «اعرض الأسعار المباشرة» للمنتج، أو افتح المتجر لمشاهدة السعر الفعلي.
      </p>
    </div>
  );
}
