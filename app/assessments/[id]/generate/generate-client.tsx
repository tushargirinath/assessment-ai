"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  Sparkles,
  Database,
  AlertCircle,
  RefreshCw,
  CheckCircle2,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Stepper, SETUP_STEPS, GENERAL_SETUP_STEPS } from "@/components/ui/stepper";
import { getDifficultyLabel, formatQuestionCount } from "@/lib/labels";

interface GenerateClientProps {
  assessment: {
    id: string;
    flow: string;
    areaName: string;
    jobTitleName?: string | null;
    difficulty: string;
    requestedCount: number;
    previewEnabled: boolean;
    status: string;
  };
}

export function GenerateClient({ assessment }: GenerateClientProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Live generation breakdown & progress state
  const [databaseCount, setDatabaseCount] = useState<number | null>(null);
  const [aiCount, setAiCount] = useState<number | null>(null);
  const [currentCount, setCurrentCount] = useState<number>(0);
  const [statusText, setStatusText] = useState<string>(
    "Checking question library and synthesizing requirements..."
  );
  const [isCompleted, setIsCompleted] = useState<boolean>(false);

  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const isGeneral = assessment.flow === "GENERAL";

  const totalRequested = assessment.requestedCount || 10;
  const progressPercent = Math.min(
    100,
    Math.round((currentCount / Math.max(1, totalRequested)) * 100)
  );

  const runGeneration = useCallback(async () => {
    setLoading(true);
    setError(null);
    setIsCompleted(false);
    if (timerRef.current) clearInterval(timerRef.current);

    let dbExtracted = 0;
    let aiNeeded = totalRequested;

    // 1. Query database library availability first for instant breakdown
    try {
      const availRes = await fetch(`/api/assessments/${assessment.id}/availability`);
      if (availRes.ok) {
        const availData = await availRes.json();
        dbExtracted =
          availData.libraryCount ??
          Math.min(availData.availableLibraryCount ?? 0, totalRequested);
        aiNeeded = Math.max(0, totalRequested - dbExtracted);

        setDatabaseCount(dbExtracted);
        setAiCount(aiNeeded);
        setCurrentCount(dbExtracted);

        if (aiNeeded > 0) {
          setStatusText(
            dbExtracted > 0
              ? `Extracted ${dbExtracted} questions from database. Generating ${aiNeeded} using AI...`
              : `Generating ${aiNeeded} questions using parallel AI models...`
          );
        } else {
          setStatusText(`Extracted all ${dbExtracted} questions from database library.`);
        }
      }
    } catch {
      // Continue to generate call even if availability probe fails
    }

    // 2. Start dynamic counter increments while parallel AI generation is in flight
    if (aiNeeded > 0) {
      const targetInterim = Math.max(dbExtracted, totalRequested - 1);
      timerRef.current = setInterval(() => {
        setCurrentCount((prev) => {
          if (prev < targetInterim) {
            const next = prev + 1;
            setStatusText(`Generated ${next} of ${totalRequested} questions...`);
            return next;
          }
          return prev;
        });
      }, 700);
    }

    // 3. Dispatch generation request (with cold-start notice if Render takes > 8s)
    const slowTimer =
      aiNeeded > 0
        ? setTimeout(() => {
            setStatusText("Preparing the question generator, this can take up to a minute...");
          }, 8000)
        : null;

    try {
      const res = await fetch(`/api/assessments/${assessment.id}/generate`, {
        method: "POST",
      });
      if (slowTimer) clearTimeout(slowTimer);

      const data = await res.json();

      if (!res.ok) {
        if (res.status === 502 || res.status === 503 || res.status === 504) {
          throw new Error(
            "Preparing the question generator, this can take up to a minute. Please try again."
          );
        }
        throw new Error(data.error || "Failed to generate assessment questions");
      }

      if (timerRef.current) clearInterval(timerRef.current);

      if (data.libraryCount !== undefined && data.aiCount !== undefined) {
        setDatabaseCount(data.libraryCount);
        setAiCount(data.aiCount);
      }
      setCurrentCount(totalRequested);
      setIsCompleted(true);

      const isAllLibrary = (data.aiCount === 0) || (aiNeeded === 0);
      setStatusText(
        isAllLibrary
          ? `All ${totalRequested} questions retrieved from database library! Opening assessment...`
          : `All ${totalRequested} questions assembled successfully! Preparing assessment...`
      );

      // Instant transition if 100% library questions (zero delay), or smooth transition if AI generated
      const delayMs = isAllLibrary ? 100 : 400;
      setTimeout(async () => {
        if (assessment.previewEnabled || data.previewEnabled) {
          router.replace(`/assessments/${assessment.id}/preview`);
        } else {
          await fetch(`/api/assessments/${assessment.id}/start`, {
            method: "POST",
          });
          router.replace(`/assessments/${assessment.id}/take`);
        }
      }, delayMs);
    } catch (err: any) {
      if (timerRef.current) clearInterval(timerRef.current);
      setError(err.message || "An unexpected error occurred during generation");
      setLoading(false);
    }
  }, [assessment.id, assessment.previewEnabled, router, totalRequested]);

  useEffect(() => {
    runGeneration();
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [runGeneration]);

  return (
    <div className="space-y-6">
      {/* Step Indicator */}
      <div className="border-b border-slate-200 pb-4">
        <Stepper
          steps={isGeneral ? GENERAL_SETUP_STEPS : SETUP_STEPS}
          currentStepIndex={isGeneral ? 2 : 5}
        />
      </div>

      <div className="max-w-2xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <Link
            href="/assessments"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to assessments
          </Link>
        </div>

        <Card className="rounded-xl border border-slate-200 bg-white shadow-none">
          <CardHeader className="text-center pb-2">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-blue-50 border border-blue-100 text-blue-600 mb-3">
              {isCompleted ? (
                <CheckCircle2 className="h-6 w-6 text-blue-600" />
              ) : (
                <Sparkles className="h-6 w-6 text-blue-600 animate-pulse" />
              )}
            </div>
            <CardTitle className="text-xl font-semibold text-slate-900">
              {isCompleted
                ? "Assessment ready"
                : loading
                ? "Assembling your assessment"
                : "Assessment generation"}
            </CardTitle>
            <CardDescription className="text-xs text-slate-500 mt-1">
              {assessment.jobTitleName || assessment.areaName} • {formatQuestionCount(totalRequested)} •{" "}
              {getDifficultyLabel(assessment.difficulty)}
            </CardDescription>
          </CardHeader>

          <CardContent className="pt-6 space-y-6">
            {loading && (
              <div className="space-y-6">
                {/* Extraction Breakdown: Database vs AI */}
                <div className="grid grid-cols-2 gap-3 text-left">
                  <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                    <div className="flex items-center gap-2 text-slate-600 mb-1">
                      <Database className="h-4 w-4 text-slate-500" />
                      <span className="text-xs font-medium text-slate-600">Database library</span>
                    </div>
                    <p className="text-base font-semibold text-slate-900">
                      {databaseCount !== null ? `${databaseCount} questions` : "Checking..."}
                    </p>
                    <p className="text-[11px] text-slate-500 mt-0.5">Extracted from vetted question bank</p>
                  </div>

                  <div className="rounded-xl border border-blue-100 bg-blue-50/40 p-3.5">
                    <div className="flex items-center gap-2 text-blue-700 mb-1">
                      <Sparkles className="h-4 w-4 text-blue-600" />
                      <span className="text-xs font-medium text-blue-700">AI generation</span>
                    </div>
                    <p className="text-base font-semibold text-blue-900">
                      {aiCount !== null ? `${aiCount} questions` : "Synthesizing..."}
                    </p>
                    <p className="text-[11px] text-blue-600/80 mt-0.5">Synthesizing with fast free models</p>
                  </div>
                </div>

                {/* Progress bar and Question Counter */}
                <div className="space-y-2 pt-2">
                  <div className="flex items-center justify-between text-xs font-medium text-slate-700">
                    <span>
                      Generated <strong className="text-blue-600 font-semibold">{currentCount}</strong> of{" "}
                      <strong>{totalRequested}</strong> questions
                    </span>
                    <span className="text-slate-500 font-medium">{progressPercent}%</span>
                  </div>

                  {/* Line of loading */}
                  <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden border border-slate-200/60">
                    <div
                      className="bg-blue-600 h-full rounded-full transition-all duration-300 ease-out relative"
                      style={{ width: `${Math.max(4, progressPercent)}%` }}
                    >
                      <div className="absolute inset-0 bg-white/20 animate-pulse" />
                    </div>
                  </div>

                  <p className="text-xs text-slate-500 text-center pt-1 animate-pulse">
                    {statusText}
                  </p>
                </div>
              </div>
            )}

            {error && (
              <div className="space-y-4 text-left">
                <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
                  <AlertCircle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
                  <div className="flex-1">
                    <p className="font-semibold">Generation paused</p>
                    <p className="mt-1 text-xs text-red-700 leading-relaxed">{error}</p>
                  </div>
                </div>

                <div className="flex justify-center pt-2 gap-3">
                  {error.includes("no longer available") ? (
                    <Link href="/assessments/new">
                      <Button
                        variant="secondary"
                        className="h-10 px-5 rounded-lg text-xs font-medium border-slate-200"
                      >
                        Choose another role
                      </Button>
                    </Link>
                  ) : error.includes("daily free AI quota") ? (
                    <Link href="/assessments">
                      <Button
                        variant="secondary"
                        className="h-10 px-5 rounded-lg text-xs font-medium border-slate-200"
                      >
                        Back to assessments
                      </Button>
                    </Link>
                  ) : (
                    <Button
                      onClick={runGeneration}
                      className="h-10 px-5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white shadow-none"
                    >
                      <RefreshCw className="h-3.5 w-3.5 mr-2" />
                      Retry generation
                    </Button>
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
