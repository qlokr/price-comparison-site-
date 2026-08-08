"use client";

import { useEffect, useState } from "react";

/**
 * What the shopper reads during the Gemini call.
 *
 * The parse runs on the server before `page.tsx` returns any markup, and
 * `NL_SEARCH_TIMEOUT_MS` allows it 12 seconds — so without a `loading.tsx` the
 * browser sits on the *previous* page for up to 12s with nothing at all
 * happening. One spinner for that long reads as a hang.
 *
 * The three stages describe work that is genuinely happening, in order, and the
 * timings are the observed shape of the call rather than decoration: a parse
 * returns in roughly 2–6s, and anything past 12s is the timeout about to fire.
 * A stage that lies about progress is worse than no stage.
 */
const STAGES: Array<{ at: number; text: string }> = [
  { at: 0, text: "نقرأ وصفك…" },
  { at: 2500, text: "نبحث عن أسماء المنتجات المطابقة…" },
  { at: 7000, text: "نتحقق من أن كل اسم يشير إلى منتج حقيقي…" },
  { at: 12000, text: "يستغرق هذا وقتاً أطول من المعتاد…" },
];

export function LoadingStages() {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(() => setElapsed(Date.now() - started), 500);
    return () => clearInterval(timer);
  }, []);

  const stage = STAGES.filter((s) => elapsed >= s.at).at(-1) ?? STAGES[0];
  const index = STAGES.indexOf(stage);

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="flex items-center gap-2 text-sm font-bold">
        <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-brand-500 border-t-transparent" />
        {stage.text}
      </div>
      {/* Three dots, not a percentage bar: the call gives no progress signal
          and a bar that fills on a timer is a fabricated one. */}
      <div className="flex gap-1.5" aria-hidden>
        {STAGES.slice(0, 3).map((s, i) => (
          <span
            key={s.at}
            className={`h-1.5 w-6 rounded-full transition-colors ${
              i <= index ? "bg-brand-500" : "bg-[var(--surface-muted)]"
            }`}
          />
        ))}
      </div>
    </div>
  );
}
