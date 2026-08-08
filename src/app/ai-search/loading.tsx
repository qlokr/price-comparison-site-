import { LoadingStages } from "./LoadingStages";

/**
 * Shown while `page.tsx` awaits the Gemini call.
 *
 * Next renders this the instant the navigation starts, which is the whole
 * point: `parseNaturalQuery` is a network round trip to a model with a 12s
 * budget, and the page is a server component, so before this file existed the
 * browser showed the *previous* page unchanged for the entire call. Nothing
 * indicated that a search was running.
 *
 * The skeleton is the shape the results take — three cards, five store cells
 * each — so the layout does not jump when they arrive.
 */
export default function AiSearchLoading() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:py-14">
      <h1 className="text-xl font-extrabold leading-tight sm:text-2xl">
        البحث بالذكاء الاصطناعي
      </h1>

      <div className="mt-10">
        <LoadingStages />
      </div>

      <div className="mt-10 space-y-5" aria-hidden>
        {[0, 1, 2].map((card) => (
          <div key={card} className="rounded-2xl border surface p-4">
            <div className="h-4 w-56 animate-pulse rounded bg-[var(--surface-muted)]" />
            <div className="mt-4 grid grid-cols-2 gap-2.5 lg:grid-cols-5">
              {[0, 1, 2, 3, 4].map((cell) => (
                <div
                  key={cell}
                  className="h-32 animate-pulse rounded-2xl border bg-[var(--surface-muted)]"
                />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
