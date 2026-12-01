export default function GenerateLoading() {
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

      <main className="flex-1 mx-auto max-w-[1280px] w-full px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        <div className="border-b border-slate-200 pb-4">
          <div className="h-6 w-96 bg-slate-200/70 rounded-md animate-pulse" />
        </div>

        <div className="max-w-2xl mx-auto space-y-6 animate-pulse">
          <div className="h-4 w-32 bg-slate-200 rounded" />
          <div className="h-72 w-full bg-slate-100 rounded-xl border border-slate-200" />
        </div>
      </main>
    </div>
  );
}
