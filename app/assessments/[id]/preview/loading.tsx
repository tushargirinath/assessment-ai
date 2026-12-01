export default function PreviewLoading() {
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
        <div className="space-y-2">
          <div className="h-4 w-28 bg-blue-100 rounded" />
          <div className="h-8 w-64 bg-slate-200 rounded-lg" />
          <div className="h-4 w-96 bg-slate-100 rounded" />
        </div>

        {/* Action card skeleton */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 flex justify-between items-center">
          <div className="space-y-1">
            <div className="h-5 w-48 bg-slate-200 rounded" />
            <div className="h-4 w-72 bg-slate-100 rounded" />
          </div>
          <div className="h-11 w-40 bg-blue-100 rounded-lg" />
        </div>

        {/* Questions list skeleton */}
        <div className="space-y-4 pt-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
              <div className="flex justify-between">
                <div className="h-5 w-24 bg-slate-100 rounded" />
                <div className="h-5 w-16 bg-slate-100 rounded" />
              </div>
              <div className="h-5 w-3/4 bg-slate-200 rounded" />
              <div className="grid grid-cols-2 gap-3 pt-2">
                <div className="h-10 bg-slate-50 border border-slate-200 rounded-lg" />
                <div className="h-10 bg-slate-50 border border-slate-200 rounded-lg" />
                <div className="h-10 bg-slate-50 border border-slate-200 rounded-lg" />
                <div className="h-10 bg-slate-50 border border-slate-200 rounded-lg" />
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
