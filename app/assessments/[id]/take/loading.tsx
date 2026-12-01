export default function TakeLoading() {
  return (
    <div className="flex min-h-screen flex-col bg-background font-sans">
      <header className="sticky top-0 z-40 w-full border-b border-border bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1280px] items-center justify-between px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-600 text-sm font-bold text-white">
              A
            </div>
            <span className="font-semibold text-slate-900">Assessment AI</span>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6 animate-pulse">
        {/* Sticky Header Skeleton */}
        <div className="rounded-xl border border-slate-200 bg-white p-4 flex justify-between items-center">
          <div className="h-6 w-56 bg-slate-200 rounded" />
          <div className="h-8 w-24 bg-blue-50 border border-blue-100 rounded-lg" />
        </div>

        {/* Question + Navigator Skeleton */}
        <div className="flex flex-col lg:flex-row gap-6 items-start">
          <div className="flex-1 w-full space-y-6">
            <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
              <div className="h-4 w-28 bg-blue-100 rounded" />
              <div className="h-6 w-4/5 bg-slate-200 rounded" />
              <div className="space-y-3 pt-3">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-12 w-full rounded-lg border border-slate-200 bg-slate-50" />
                ))}
              </div>
            </div>
          </div>

          <div className="w-full lg:w-72 rounded-xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="h-4 w-32 bg-slate-200 rounded" />
            <div className="grid grid-cols-5 gap-2">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((i) => (
                <div key={i} className="h-9 rounded-lg bg-slate-100" />
              ))}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
