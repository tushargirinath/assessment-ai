"use client";

import { useEffect, useState } from "react";
import { Sparkles, BarChart3, CheckCircle2, Loader2 } from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";

const EVALUATION_STEPS = [
  "Evaluating responses and calculating score breakdown...",
  "Analyzing skill proficiencies and competency benchmarks...",
  "Synthesizing strengths and prioritized focus areas...",
  "Compiling comprehensive executive report card...",
];

export default function ResultLoading() {
  const [currentStep, setCurrentStep] = useState(0);

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentStep((prev) => (prev < EVALUATION_STEPS.length - 1 ? prev + 1 : prev));
    }, 2800);
    return () => clearInterval(timer);
  }, []);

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

      <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-12 flex items-center justify-center">
        <Card className="w-full max-w-lg border border-slate-200 rounded-xl bg-white shadow-none overflow-hidden text-center">
          <CardHeader className="pb-2">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 border border-blue-100 text-blue-600 mb-3">
              <Sparkles className="h-6 w-6 text-blue-600 animate-pulse" />
            </div>
            <CardTitle className="text-xl font-semibold text-slate-900">
              Generating your evaluation report
            </CardTitle>
            <CardDescription className="text-xs text-slate-500 mt-1">
              Scoring responses and compiling comprehensive performance insights
            </CardDescription>
          </CardHeader>

          <CardContent className="pt-6 space-y-6 text-left">
            {/* Step checklist animation */}
            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
              {EVALUATION_STEPS.map((step, idx) => {
                const isDone = idx < currentStep;
                const isCurrent = idx === currentStep;
                return (
                  <div
                    key={step}
                    className={`flex items-center gap-3 text-xs transition-opacity duration-300 ${
                      isDone
                        ? "text-slate-800 font-medium"
                        : isCurrent
                        ? "text-blue-700 font-semibold"
                        : "text-slate-400 opacity-60"
                    }`}
                  >
                    {isDone ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                    ) : isCurrent ? (
                      <Loader2 className="h-4 w-4 text-blue-600 animate-spin shrink-0" />
                    ) : (
                      <div className="h-4 w-4 rounded-full border border-slate-300 shrink-0" />
                    )}
                    <span>{step}</span>
                  </div>
                );
              })}
            </div>

            {/* Line of loading */}
            <div className="space-y-2">
              <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden border border-slate-200/60">
                <div
                  className="bg-blue-600 h-full rounded-full transition-all duration-700 ease-out relative"
                  style={{
                    width: `${Math.min(95, ((currentStep + 1) / EVALUATION_STEPS.length) * 100)}%`,
                  }}
                >
                  <div className="absolute inset-0 bg-white/25 animate-pulse" />
                </div>
              </div>
              <p className="text-[11px] text-slate-500 text-center">
                Synthesizing executive report. Your results will display automatically.
              </p>
            </div>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}
