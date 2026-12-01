"use client";

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen flex items-center justify-center bg-white px-4 font-sans text-slate-900">
        <div className="max-w-md w-full border border-slate-200 rounded-xl p-8 text-center space-y-4 bg-white">
          <div className="mx-auto w-12 h-12 rounded-full bg-blue-50 flex items-center justify-center text-blue-600 font-semibold text-lg">
            !
          </div>
          <h1 className="text-xl font-semibold text-slate-900">Service unavailable</h1>
          <p className="text-sm text-slate-600">
            An unexpected error occurred. Please refresh the page or try again in a moment.
          </p>
          <div className="pt-2 flex justify-center gap-3">
            <button
              type="button"
              onClick={() => reset()}
              className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition-colors"
            >
              Try again
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
