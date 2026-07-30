/** Shown by the Suspense boundary on the results page while offers resolve. */
export function ResultsSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="space-y-5" aria-busy="true" aria-live="polite">
      <span className="sr-only">جاري البحث...</span>
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="overflow-hidden rounded-3xl border surface">
          <div className="flex flex-col gap-4 border-b p-5 sm:flex-row sm:items-center">
            <div className="skeleton h-20 w-20 shrink-0 rounded-2xl" />
            <div className="flex-1 space-y-2">
              <div className="skeleton h-3 w-24 rounded-full" />
              <div className="skeleton h-4 w-3/4 rounded-full" />
              <div className="skeleton h-3 w-1/2 rounded-full" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 p-5 lg:grid-cols-5">
            {Array.from({ length: 4 }).map((__, storeIndex) => (
              <div key={storeIndex} className="space-y-3 rounded-2xl border p-3.5">
                <div className="skeleton h-6 w-24 rounded-lg" />
                <div className="skeleton h-6 w-28 rounded-lg" />
                <div className="skeleton h-3 w-20 rounded-full" />
                <div className="skeleton h-9 w-full rounded-xl" />
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
