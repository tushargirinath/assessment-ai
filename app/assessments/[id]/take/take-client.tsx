"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  Loader2,
  HelpCircle,
  Send,
  Star,
  Sparkles,
} from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { McqQuestionPreviewDTO } from "@/lib/dto/question.dto";
import { AssessmentTimer } from "@/components/assessment/assessment-timer";
import { QuestionNavigator } from "@/components/assessment/question-navigator";

interface TakeClientProps {
  assessmentId: string;
  flow: string;
  difficulty: string;
  questions: McqQuestionPreviewDTO[];
  initialAnswers: Record<string, string>; // questionId -> selectedOptionKey
  initialMarkedForReview?: Record<string, boolean>;
  deadlineAt?: string | null;
  serverNow?: string | null;
}

export function TakeClient({
  assessmentId,
  flow,
  difficulty,
  questions,
  initialAnswers,
  initialMarkedForReview = {},
  deadlineAt,
  serverNow,
}: TakeClientProps) {
  const router = useRouter();
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>(initialAnswers);
  const [markedMap, setMarkedMap] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = { ...initialMarkedForReview };
    for (const q of questions) {
      if (q.markedForReview !== undefined) {
        initial[q.id] = q.markedForReview;
      }
    }
    return initial;
  });
  const [visitedSet, setVisitedSet] = useState<Set<string>>(() => {
    const set = new Set<string>();
    if (questions[0]) set.add(questions[0].id);
    for (const qid of Object.keys(initialAnswers)) set.add(qid);
    for (const qid of Object.keys(initialMarkedForReview)) set.add(qid);
    return set;
  });

  const [savingMap, setSavingMap] = useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showReview, setShowReview] = useState(false);

  const currentQuestion = questions[currentIndex];
  const totalQuestions = questions.length;
  const answeredCount = Object.keys(answers).length;
  const markedCount = Object.values(markedMap).filter(Boolean).length;
  const unansweredCount = totalQuestions - answeredCount;
  const progressPercent = totalQuestions > 0 ? Math.round((answeredCount / totalQuestions) * 100) : 0;

  const handleSelectOption = async (optionKey: string) => {
    if (!currentQuestion) return;

    setAnswers((prev) => ({
      ...prev,
      [currentQuestion.id]: optionKey,
    }));

    setSavingMap((prev) => ({ ...prev, [currentQuestion.id]: true }));
    try {
      await fetch(`/api/assessments/${assessmentId}/answers`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          assessmentQuestionId: currentQuestion.id,
          selectedOptionKey: optionKey,
        }),
      });
    } catch (err) {
      console.error("Autosave failed:", err);
    } finally {
      setSavingMap((prev) => ({ ...prev, [currentQuestion.id]: false }));
    }
  };

  const handleToggleMarkForReview = async () => {
    if (!currentQuestion) return;
    const newMarked = !markedMap[currentQuestion.id];

    // Optimistically update
    setMarkedMap((prev) => ({
      ...prev,
      [currentQuestion.id]: newMarked,
    }));

    try {
      await fetch(`/api/assessments/${assessmentId}/questions/${currentQuestion.id}/review`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ marked: newMarked }),
      });
    } catch (err) {
      console.error("Failed to update mark for review:", err);
    }
  };

  const handleSelectQuestionIndex = (index: number) => {
    setCurrentIndex(index);
    setShowReview(false);
    if (questions[index]) {
      setVisitedSet((prev) => new Set([...prev, questions[index].id]));
    }
  };

  const handleSubmit = async () => {
    setSubmitting(true);
    setError(null);

    try {
      const res = await fetch(`/api/assessments/${assessmentId}/submit`, {
        method: "POST",
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to submit assessment");
      }

      router.replace(`/assessments/${assessmentId}/result`);
    } catch (err: any) {
      setError(err.message || "Failed to submit assessment");
      setSubmitting(false);
    }
  };

  const handleTimerExpired = () => {
    console.warn("Assessment time limit expired. Auto-submitting...");
    handleSubmit();
  };

  return (
    <div className="space-y-6">
      {/* Sticky Header with Context, Timer, and Progress */}
      <div className="sticky top-0 z-30 rounded-xl border border-border bg-white/95 backdrop-blur p-4 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-600">
                <span>{flow.replace(/_/g, " ")}</span>
                <span className="text-slate-300">•</span>
                <span className="text-slate-600">{difficulty}</span>
              </div>
              <h1 className="text-lg font-bold text-slate-900 mt-0.5">
                {showReview ? "Review & Submit" : `Question ${currentIndex + 1} of ${totalQuestions}`}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* Server-enforced Timer */}
            <AssessmentTimer
              deadlineAt={deadlineAt}
              serverNow={serverNow}
              onExpire={handleTimerExpired}
            />

            <span className="hidden sm:inline-flex rounded-full bg-slate-50 border border-border px-3 py-1 text-xs font-medium text-slate-700">
              {answeredCount} of {totalQuestions} answered ({progressPercent}%)
            </span>

            <Button
              variant="secondary"
              size="sm"
              onClick={() => setShowReview(!showReview)}
              className="text-xs font-medium"
            >
              {showReview ? "Back to Questions" : "Review & Submit"}
            </Button>
          </div>
        </div>

        {/* Progress bar */}
        <div className="w-full bg-slate-100 rounded-full h-1.5 mt-3 overflow-hidden border border-slate-200">
          <div
            className="bg-blue-600 h-1.5 rounded-full transition-all duration-300"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      </div>

      {error && (
        <div className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <AlertCircle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-semibold">Submission Error</p>
            <p className="mt-1 text-xs text-red-700">{error}</p>
          </div>
        </div>
      )}

      {/* Main Layout: Question Area + Side-by-Side Navigator */}
      {showReview ? (
        /* Full Review & Submit Screen */
        <Card className="rounded-xl border border-slate-200 bg-white shadow-none">
          {submitting ? (
            <CardContent className="py-12 space-y-6 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 border border-blue-100 text-blue-600">
                <Sparkles className="h-7 w-7 text-blue-600 animate-pulse" />
              </div>
              <div className="space-y-1.5 max-w-md mx-auto">
                <h3 className="text-xl font-semibold text-slate-900">
                  Submitting your assessment
                </h3>
                <p className="text-xs text-slate-500">
                  Finalizing scores, analyzing skill proficiencies, and generating your comprehensive report...
                </p>
              </div>
              <div className="max-w-md mx-auto space-y-3 pt-2">
                <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden border border-slate-200/60">
                  <div className="bg-blue-600 h-full rounded-full w-4/5 transition-all duration-1000 ease-out relative">
                    <div className="absolute inset-0 bg-white/25 animate-pulse" />
                  </div>
                </div>
                <div className="flex items-center justify-center gap-2 text-xs text-blue-700 font-medium">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Compiling performance insights and feedback report...</span>
                </div>
              </div>
            </CardContent>
          ) : (
            <>
              <CardHeader>
                <CardTitle>Assessment Review</CardTitle>
                <CardDescription>
                  Review your answers before finalizing your submission. Click any question number to jump to it.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-6">
            {/* Status Summary Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900">
                <span className="text-xs font-medium">Answered</span>
                <p className="text-xl font-bold">{answeredCount}</p>
              </div>
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                <span className="text-xs font-medium">Marked for Review</span>
                <p className="text-xl font-bold">{markedCount}</p>
              </div>
              <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-slate-800">
                <span className="text-xs font-medium">Unanswered</span>
                <p className="text-xl font-bold">{unansweredCount}</p>
              </div>
              <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-blue-900">
                <span className="text-xs font-medium">Total Questions</span>
                <p className="text-xl font-bold">{totalQuestions}</p>
              </div>
            </div>

            {/* Warnings */}
            {unansweredCount > 0 && (
              <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  You have <strong>{unansweredCount} unanswered questions</strong>. Any unanswered questions will receive 0 points upon submission.
                </span>
              </div>
            )}

            {markedCount > 0 && (
              <div className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800">
                <Star className="h-4 w-4 text-amber-600 shrink-0 mt-0.5 fill-amber-500" />
                <span>
                  You have <strong>{markedCount} questions marked for review</strong>. Please verify your choices before submitting.
                </span>
              </div>
            )}

            {/* Question Matrix */}
            <div className="space-y-2">
              <span className="text-xs font-semibold text-slate-700 uppercase tracking-wider">All Questions</span>
              <div className="grid grid-cols-5 sm:grid-cols-10 gap-2">
                {questions.map((q, idx) => {
                  const isAns = Boolean(answers[q.id]);
                  const isMarked = Boolean(markedMap[q.id]);
                  const isVisited = visitedSet.has(q.id) || idx === currentIndex || isAns || isMarked;

                  let style = "bg-slate-100 text-slate-400 border-slate-200";
                  if (isMarked) {
                    style = "bg-amber-100 text-amber-900 border-amber-300";
                  } else if (isAns) {
                    style = "bg-emerald-100 text-emerald-900 border-emerald-300";
                  } else if (isVisited) {
                    style = "bg-white text-slate-700 border-slate-300";
                  }

                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => handleSelectQuestionIndex(idx)}
                      className={`relative flex h-11 w-full flex-col items-center justify-center rounded-lg border text-xs font-bold transition-all ${style} hover:opacity-90`}
                    >
                      <span>{idx + 1}</span>
                      {isMarked && isAns && (
                        <span className="absolute top-1 right-1 h-2 w-2 rounded-full bg-emerald-500 ring-1 ring-white" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between pt-4 border-t border-border">
              <Button variant="secondary" onClick={() => setShowReview(false)}>
                Back to Questions
              </Button>
              <Button
                onClick={handleSubmit}
                disabled={submitting}
                className="gap-2 bg-blue-600 hover:bg-blue-700 text-white"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Submitting...</span>
                  </>
                ) : (
                  <>
                    <span>Submit Assessment</span>
                    <Send className="h-4 w-4" />
                  </>
                )}
              </Button>
            </div>
          </CardContent>
        </>
      )}
    </Card>
      ) : (
        /* Side-by-Side Question and Navigator View */
        <div className="flex flex-col lg:flex-row gap-6 items-start">
          {/* Main Question Card on Left */}
          <div className="flex-1 w-full space-y-6">
            {currentQuestion ? (
              <Card>
                <CardHeader>
                  <div className="flex items-center justify-between gap-4 mb-1">
                    <div className="flex items-center gap-2">
                      <span className="rounded bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-xs font-semibold text-blue-700">
                        {currentQuestion.skillName}
                      </span>
                      <span className="text-xs text-slate-500">• {currentQuestion.difficulty}</span>
                    </div>

                    {/* Mark for review toggle */}
                    <button
                      type="button"
                      onClick={handleToggleMarkForReview}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
                        markedMap[currentQuestion.id]
                          ? "bg-amber-50 text-amber-800 border-amber-300"
                          : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <Star
                        className={`h-3.5 w-3.5 ${
                          markedMap[currentQuestion.id]
                            ? "fill-amber-500 text-amber-500"
                            : "text-slate-400"
                        }`}
                      />
                      <span>
                        {markedMap[currentQuestion.id] ? "Marked for review" : "Mark for review"}
                      </span>
                    </button>
                  </div>
                  <CardTitle className="text-lg leading-relaxed text-slate-900 mt-2">
                    {currentQuestion.text}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="space-y-2.5">
                    {currentQuestion.options.map((opt) => {
                      const isSelected = answers[currentQuestion.id] === opt.key;

                      return (
                        <div
                          key={opt.key}
                          onClick={() => handleSelectOption(opt.key)}
                          className={`flex items-start gap-3.5 p-4 rounded-xl border cursor-pointer transition-all ${
                            isSelected
                              ? "border-blue-600 bg-blue-50/70 text-blue-900 ring-1 ring-blue-600"
                              : "border-border bg-white text-slate-800 hover:bg-slate-50"
                          }`}
                        >
                          <div
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-xs font-bold transition-all ${
                              isSelected
                                ? "border-blue-600 bg-blue-600 text-white"
                                : "border-slate-300 bg-white text-slate-600"
                            }`}
                          >
                            {opt.key}
                          </div>
                          <span className="text-sm font-medium leading-relaxed pt-0.5">
                            {opt.text}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  {/* Question Bottom Navigation */}
                  <div className="flex items-center justify-between pt-6 border-t border-border mt-6">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => handleSelectQuestionIndex(currentIndex - 1)}
                      disabled={currentIndex === 0}
                      className="gap-1.5"
                    >
                      <ArrowLeft className="h-4 w-4" />
                      <span>Previous</span>
                    </Button>

                    <div className="flex items-center gap-2">
                      {savingMap[currentQuestion.id] && (
                        <span className="flex items-center gap-1 text-xs text-slate-400">
                          <Loader2 className="h-3 w-3 animate-spin text-blue-600" />
                          Saving...
                        </span>
                      )}

                      {currentIndex < totalQuestions - 1 ? (
                        <Button
                          size="sm"
                          onClick={() => handleSelectQuestionIndex(currentIndex + 1)}
                          className="gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
                        >
                          <span>Next</span>
                          <ArrowRight className="h-4 w-4" />
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          onClick={() => setShowReview(true)}
                          className="gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
                        >
                          <span>Review & Submit</span>
                          <Send className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            ) : (
              <div className="p-8 text-center bg-white rounded-xl border border-border">
                <HelpCircle className="h-8 w-8 text-slate-400 mx-auto mb-2" />
                <p className="text-sm text-slate-600">Question not available.</p>
              </div>
            )}
          </div>

          {/* Sticky Question Navigator on Right (~280px wide) */}
          <aside className="w-full lg:w-72 shrink-0 lg:sticky lg:top-24">
            <QuestionNavigator
              questions={questions.map((q, idx) => ({ id: q.id, sequence: q.sequence || idx + 1 }))}
              currentIndex={currentIndex}
              answers={answers}
              markedMap={markedMap}
              visitedSet={visitedSet}
              onSelectIndex={handleSelectQuestionIndex}
              onReviewSubmit={() => setShowReview(true)}
            />
          </aside>
        </div>
      )}
    </div>
  );
}
