"use client";

import Link from "next/link";
import { useEffect } from "react";

export default function ResultsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("[results] render failed", error);
  }, [error]);

  return (
    <div className="mx-auto w-full max-w-2xl px-4 py-16 text-center">
      <div className="rounded-3xl border surface px-6 py-12">
        <h1 className="text-lg font-bold">تعذّر عرض النتائج</h1>
        <p className="mx-auto mt-2 max-w-sm text-sm text-muted">
          حدث خطأ غير متوقع أثناء جلب الأسعار. جرّب مرة أخرى، وإن تكرر الخطأ عد إلى الصفحة
          الرئيسية.
        </p>

        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={reset}
            className="rounded-xl bg-brand-700 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-brand-800"
          >
            إعادة المحاولة
          </button>
          <Link
            href="/"
            className="rounded-xl border px-5 py-2.5 text-sm font-semibold transition hover:border-brand-400 hover:text-brand-600"
          >
            الصفحة الرئيسية
          </Link>
        </div>
      </div>
    </div>
  );
}
