"use client";

import { useState, useMemo, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, RefreshCw, Play, AlertCircle, Loader2, Check } from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { AssessmentQuestionPreviewDTO } from "@/lib/dto/question.dto";
import { getFlowLabel, getDifficultyLabel } from "@/lib/labels";

interface PreviewClientProps {
  assessment: {
    id: string;
    flow: string;
    jobTitleName?: string | null;
    areaName: string;
    difficulty: string;
    requestedCount: number;
  };
  initialQuestions: AssessmentQuestionPreviewDTO[];
}

export function PreviewClient({ assessment, initialQuestions }: PreviewClientProps) {
  const router = useRouter();
  const [questions, setQuestions] = useState<AssessmentQuestionPreviewDTO[]>(initialQuestions);
  const [replacingId, setReplacingId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filter state
  const [skillFilter, setSkillFilter] = useState<string>("ALL");
  const [sourceFilter, setSourceFilter] = useState<string>("ALL");

  useEffect(() => {
    router.prefetch(`/assessments/${assessment.id}/take`);
  }, [assessment.id, router]);

  // Derive unique skills from questions
  const availableSkills = useMemo(() => {
    const set = new Set<string>();
    questions.forEach((q) => {
      if (q.skillName) set.add(q.skillName);
    });
    return Array.from(set);
  }, [questions]);

  const filteredQuestions = useMemo(() => {
    return questions.filter((q) => {
      if (skillFilter !== "ALL" && q.skillName !== skillFilter) return false;
      if (sourceFilter !== "ALL") {
        const qSource = (q as any).source;
        if (sourceFilter === "LIBRARY" && qSource && qSource !== "LIBRARY") return false;
        if (sourceFilter === "AI" && qSource === "LIBRARY") return false;
      }
      return true;
    });
  }, [questions, skillFilter, sourceFilter]);

  const handleReplace = async (qid: string) => {
    setReplacingId(qid);
    setError(null);

    try {
      const res = await fetch(`/api/assessments/${assessment.id}/questions/${qid}/replace`, {
        method: "POST",
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to replace question");
      }

      setQuestions((prev) =>
        prev.map((q) => (q.id === qid ? data.question : q))
      );
    } catch (err: any) {
      setError(err.message || "Failed to replace question");
    } finally {
      setReplacingId(null);
    }
  };

  const handleStart = async () => {
    setStarting(true);
    setError(null);

    try {
      const res = await fetch(`/api/assessments/${assessment.id}/start`, {
        method: "POST",
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to start assessment");
      }

      router.push(`/assessments/${assessment.id}/take`);
    } catch (err: any) {
      setError(err.message || "Failed to start assessment");
      setStarting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <Link
          href="/assessments"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 mb-2"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to assessments
        </Link>
        <span className="text-xs font-semibold text-blue-600 block mb-1">
          Ready to review
        </span>
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
          Question preview
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Review questions before starting the test. You can swap or regenerate individual questions.
        </p>
      </div>

      {/* Header card with action */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium px-2 py-0.5 rounded-md bg-blue-50 text-blue-700">
                {getFlowLabel(assessment.flow)}
              </span>
              <span className="text-slate-300">•</span>
              <span className="text-xs text-slate-500">{assessment.areaName}</span>
              {assessment.jobTitleName && (
                <>
                  <span className="text-slate-300">•</span>
                  <span className="text-xs font-medium text-slate-700">{assessment.jobTitleName}</span>
                </>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Difficulty: <span className="font-medium text-slate-700">{getDifficultyLabel(assessment.difficulty)}</span>
            </p>
          </div>

          <div className="flex items-center gap-3">
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
              {questions.length} questions
            </span>
            <Button
              onClick={handleStart}
              disabled={starting}
              className="h-11 px-6 rounded-lg text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white min-w-36 shadow-none"
            >
              {starting ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Starting...
                </>
              ) : (
                <>
                  <Play className="h-4 w-4 mr-2 fill-current" />
                  Start test
                </>
              )}
            </Button>
          </div>
        </div>
      </div>

      {/* Filter bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500 mr-1">Filter by skill:</span>
          <button
            type="button"
            onClick={() => setSkillFilter("ALL")}
            className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
              skillFilter === "ALL"
                ? "bg-blue-50 text-blue-700 font-semibold"
                : "bg-slate-50 text-slate-600 hover:bg-slate-100"
            }`}
          >
            All skills
          </button>
          {availableSkills.map((sk) => (
            <button
              key={sk}
              type="button"
              onClick={() => setSkillFilter(sk)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                skillFilter === sk
                  ? "bg-blue-50 text-blue-700 font-semibold"
                  : "bg-slate-50 text-slate-600 hover:bg-slate-100"
              }`}
            >
              {sk}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-xs font-medium text-slate-500 mr-1">Source:</span>
          <button
            type="button"
            onClick={() => setSourceFilter("ALL")}
            className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
              sourceFilter === "ALL"
                ? "bg-blue-50 text-blue-700 font-semibold"
                : "bg-slate-50 text-slate-600 hover:bg-slate-100"
            }`}
          >
            All
          </button>
          <button
            type="button"
            onClick={() => setSourceFilter("LIBRARY")}
            className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
              sourceFilter === "LIBRARY"
                ? "bg-blue-50 text-blue-700 font-semibold"
                : "bg-slate-50 text-slate-600 hover:bg-slate-100"
            }`}
          >
            Library
          </button>
          <button
            type="button"
            onClick={() => setSourceFilter("AI")}
            className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
              sourceFilter === "AI"
                ? "bg-blue-50 text-blue-700 font-semibold"
                : "bg-slate-50 text-slate-600 hover:bg-slate-100"
            }`}
          >
            AI-generated
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <AlertCircle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-medium">Action error</p>
            <p className="mt-1 text-xs text-red-700">{error}</p>
          </div>
        </div>
      )}

      {/* Questions List */}
      <div className="space-y-4">
        {filteredQuestions.map((q, idx) => {
          const isReplacing = replacingId === q.id;

          return (
            <Card key={q.id} className="rounded-xl border border-slate-200 bg-white transition-all hover:shadow-sm">
              <CardHeader className="p-4 pb-3 border-b border-slate-100">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-50 text-xs font-semibold text-blue-700">
                      {idx + 1}
                    </span>
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                      {q.skillName}
                    </span>
                    <span className="rounded-md bg-slate-50 border border-slate-200 px-2 py-0.5 text-xs text-slate-500">
                      {getDifficultyLabel(q.difficulty)}
                    </span>
                    {(q as any).source && (
                      <span className="text-[11px] text-slate-400">
                        {(q as any).source === "LIBRARY" ? "Library" : "AI-generated"}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={isReplacing || starting}
                      onClick={() => handleReplace(q.id)}
                      className="h-8 px-3 rounded-lg text-xs font-medium text-slate-700 border-slate-200 hover:bg-slate-50"
                    >
                      {isReplacing ? (
                        <>
                          <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                          Swapping...
                        </>
                      ) : (
                        <>
                          <RefreshCw className="h-3 w-3 mr-1" />
                          Swap
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="p-4 space-y-3">
                {q.kind === "CODING" ? (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <h4 className="font-semibold text-base text-slate-900">{q.title}</h4>
                      <span className="rounded bg-blue-50 border border-blue-100 px-2 py-0.5 text-[11px] font-mono font-medium text-blue-700 uppercase">
                        {q.language}
                      </span>
                    </div>
                    {q.problemStatement && (
                      <p className="text-xs text-slate-600 leading-relaxed line-clamp-3">
                        {q.problemStatement}
                      </p>
                    )}
                  </div>
                ) : (
                  <>
                    <p className="text-[15px] font-medium text-slate-900 leading-relaxed whitespace-pre-wrap">
                      {q.text}
                    </p>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                      {q.options.map((opt) => (
                        <div
                          key={opt.key}
                          className="flex items-center gap-3 rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2 text-xs text-slate-800"
                        >
                          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-white border border-slate-200 font-semibold text-slate-700 shrink-0">
                            {opt.key}
                          </span>
                          <span>{opt.text}</span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* Bottom CTA */}
      <div className="flex items-center justify-between pt-4 border-t border-slate-200">
        <Link href="/assessments">
          <Button variant="secondary" className="h-11 px-5 rounded-lg text-sm font-medium border-slate-200 text-slate-700">
            Exit preview
          </Button>
        </Link>
        <Button
          onClick={handleStart}
          disabled={starting}
          className="h-11 px-6 rounded-lg text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white min-w-36 shadow-none"
        >
          {starting ? (
            <>
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              Starting...
            </>
          ) : (
            <>
              <Play className="h-4 w-4 mr-2 fill-current" />
              Start assessment
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
