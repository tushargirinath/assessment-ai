"use client";

import { useState, useEffect, useRef, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Play,
  CheckCircle2,
  XCircle,
  AlertCircle,
  AlertTriangle,
  Loader2,
  RotateCcw,
  Send,
  Terminal,
  Code2,
  FileText,
  ChevronLeft,
  ChevronRight,
  ShieldCheck,
  Star,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { MonacoWrapper } from "@/components/coding/monaco-wrapper";
import { resolveInitialCode } from "@/lib/coding-stub";
import { AssessmentTimer } from "@/components/assessment/assessment-timer";
import {
  CodingQuestionTakeDTO,
  CodingRunResponseDTO,
  CodingSubmitResponseDTO,
} from "@/lib/dto/question.dto";

interface CodingTakeClientProps {
  assessmentId: string;
  flow: string;
  difficulty: string;
  questions: CodingQuestionTakeDTO[];
  initialAnswers: Record<string, string>;
  initialMarkedForReview?: Record<string, boolean>;
  deadlineAt?: string | null;
  serverNow?: string | null;
}

export function CodingTakeClient({
  assessmentId,
  flow,
  difficulty,
  questions,
  initialAnswers,
  initialMarkedForReview = {},
  deadlineAt,
  serverNow,
}: CodingTakeClientProps) {
  const router = useRouter();
  const [, startTransition] = useTransition();

  const [currentIndex, setCurrentIndex] = useState(0);
  const currentQ = questions[currentIndex];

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
    for (const qid of Object.keys(initialMarkedForReview || {})) set.add(qid);
    return set;
  });

  const [runnerReady, setRunnerReady] = useState<boolean | null>(null);
  const [runnerMessage, setRunnerMessage] = useState<string | null>(null);
  const [checkingRunner, setCheckingRunner] = useState(false);

  // Check code runner health on mount
  const checkRunnerHealth = async () => {
    setCheckingRunner(true);
    try {
      const res = await fetch("/api/runner/health");
      const data = await res.json();
      if (data.ready) {
        setRunnerReady(true);
        setRunnerMessage(null);
      } else {
        setRunnerReady(false);
        setRunnerMessage(data.reason || "Code execution sandbox is currently unavailable.");
      }
    } catch {
      setRunnerReady(false);
      setRunnerMessage("Could not connect to code runner service.");
    } finally {
      setCheckingRunner(false);
    }
  };

  useEffect(() => {
    checkRunnerHealth();
  }, []);

  const toggleMarkForReview = async () => {
    const currentVal = !!markedMap[currentQ.id];
    const nextVal = !currentVal;
    setMarkedMap((prev) => ({ ...prev, [currentQ.id]: nextVal }));

    try {
      await fetch(`/api/assessments/${assessmentId}/questions/${currentQ.id}/review`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ marked: nextVal }),
      });
    } catch (err) {
      console.error("Failed to update mark for review:", err);
    }
  };

  // Code state per question (restores initial saved draft, challenge starter, or generated stub)
  const [codeMap, setCodeMap] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const q of questions) {
      initial[q.id] = resolveInitialCode(q, initialAnswers[q.id] || q.savedCode);
    }
    return initial;
  });

  // Submission results per question: { [qid]: { passedCount, failedCount, total, isCorrect } }
  const [submissionMap, setSubmissionMap] = useState<Record<string, CodingSubmitResponseDTO>>(() => {
    const map: Record<string, CodingSubmitResponseDTO> = {};
    for (const q of questions) {
      if (q.submissionResult) {
        map[q.id] = q.submissionResult;
      }
    }
    return map;
  });

  // Execution state (Run public tests)
  const [running, setRunning] = useState(false);
  const [submittingCurrent, setSubmittingCurrent] = useState(false);
  const [finishingAssessment, setFinishingAssessment] = useState(false);
  const [showFinishModal, setShowFinishModal] = useState(false);

  // Autosave status
  const [saveStatus, setSaveStatus] = useState<"SAVED" | "SAVING" | "UNSAVED">("SAVED");
  const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Active console tab: "TESTS" | "OUTPUT"
  const [activeConsoleTab, setActiveConsoleTab] = useState<"TESTS" | "OUTPUT">("TESTS");
  const [runResults, setRunResults] = useState<CodingRunResponseDTO["results"] | null>(null);
  const [consoleOutput, setConsoleOutput] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const currentCode = codeMap[currentQ?.id] ?? "";

  // Autosave effect (Amendment 3: restore draft, autosave debounce)
  const handleCodeChange = (newCode: string) => {
    setCodeMap((prev) => ({ ...prev, [currentQ.id]: newCode }));
    setSaveStatus("UNSAVED");

    if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);

    saveTimeoutRef.current = setTimeout(async () => {
      setSaveStatus("SAVING");
      try {
        const res = await fetch(`/api/assessments/${assessmentId}/code`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ questionId: currentQ.id, code: newCode }),
        });
        if (res.ok) {
          setSaveStatus("SAVED");
        } else {
          setSaveStatus("UNSAVED");
        }
      } catch {
        setSaveStatus("UNSAVED");
      }
    }, 1500);
  };

  // Reset to starter code (or language-correct stub if challenge starter was blank)
  const handleResetStarter = () => {
    if (confirm("Reset editor to starter code? Any unsaved edits will be lost.")) {
      const defaultStub = resolveInitialCode(currentQ, null);
      handleCodeChange(defaultStub);
    }
  };

  // Run Code (Public tests only)
  const handleRunCode = async () => {
    setRunning(true);
    setErrorMessage(null);
    setActiveConsoleTab("TESTS");

    try {
      const res = await fetch(`/api/assessments/${assessmentId}/coding/${currentQ.id}/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: currentCode }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Execution failed (Status ${res.status})`);
      }

      setRunResults(data.results || []);
      if (data.runnerError) {
        setConsoleOutput(data.runnerError);
      } else {
        setConsoleOutput(`Executed ${data.results?.length || 0} public tests in ${data.overallRuntimeMs}ms`);
      }
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to execute tests");
      setActiveConsoleTab("OUTPUT");
      setConsoleOutput(err.message || "Unknown execution error");
    } finally {
      setRunning(false);
    }
  };

  // Submit Code (Runs ALL tests, saves answer)
  const handleSubmitCode = async () => {
    setSubmittingCurrent(true);
    setErrorMessage(null);

    try {
      const res = await fetch(`/api/assessments/${assessmentId}/coding/${currentQ.id}/submit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: currentCode }),
      });

      const data: CodingSubmitResponseDTO & { error?: string } = await res.json();
      if (!res.ok) {
        throw new Error(data.error || `Evaluation failed (Status ${res.status})`);
      }

      setSubmissionMap((prev) => ({
        ...prev,
        [currentQ.id]: {
          passedCount: data.passedCount,
          failedCount: data.failedCount,
          total: data.total,
          isCorrect: data.isCorrect,
        },
      }));
      setSaveStatus("SAVED");
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to submit challenge solution");
    } finally {
      setSubmittingCurrent(false);
    }
  };

  // Finish assessment
  const handleFinalSubmit = async () => {
    setFinishingAssessment(true);
    try {
      const res = await fetch(`/api/assessments/${assessmentId}/submit`, {
        method: "POST",
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to finish assessment");
      }

      startTransition(() => {
        router.push(`/assessments/${assessmentId}/result`);
      });
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to complete assessment");
      setFinishingAssessment(false);
      setShowFinishModal(false);
    }
  };

  const currentSubmission = submissionMap[currentQ?.id];

  return (
    <div className="flex flex-col h-[calc(100vh-5rem)] min-h-[700px] -mt-6 -mx-4 sm:-mx-6 lg:-mx-8">
      {/* Top Bar Navigation */}
      <header className="flex items-center justify-between px-6 py-2.5 bg-white border-b border-border shadow-sm shrink-0">
        <div className="flex items-center gap-4">
          <Link
            href="/assessments"
            className="text-xs font-semibold text-text-muted hover:text-text flex items-center gap-1"
          >
            <ChevronLeft className="h-4 w-4" />
            Assessments
          </Link>
          <span className="text-border">|</span>
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 px-2.5 py-0.5 rounded">
              Coding Assessment
            </span>
          </div>

          {/* Real-time Deadline Countdown Timer */}
          {deadlineAt && (
            <AssessmentTimer
              deadlineAt={deadlineAt}
              serverNow={serverNow}
              onExpire={() => handleFinalSubmit()}
            />
          )}
        </div>

        {/* Question Switcher Pills with Question Navigator status colors */}
        <div className="flex items-center gap-1.5">
          {questions.map((q, idx) => {
            const isSelected = idx === currentIndex;
            const sub = submissionMap[q.id];
            const isAnswered = Boolean(sub?.isCorrect || sub);
            const isMarked = Boolean(markedMap[q.id]);
            const isVisited = visitedSet.has(q.id);

            let chipClasses = "bg-white border-border text-slate-700 hover:bg-slate-50";
            let dotColor = "bg-slate-300";

            if (isAnswered && !isMarked) {
              chipClasses = "bg-emerald-50 border-emerald-300 text-emerald-900";
              dotColor = "bg-emerald-500";
            } else if (isMarked && !isAnswered) {
              chipClasses = "bg-amber-50 border-amber-300 text-amber-900";
              dotColor = "bg-amber-500";
            } else if (isMarked && isAnswered) {
              chipClasses = "bg-amber-50 border-amber-400 text-amber-900";
              dotColor = "bg-emerald-500";
            } else if (isVisited) {
              chipClasses = "bg-white border-slate-300 text-slate-800";
              dotColor = "bg-slate-400";
            }

            if (isSelected) {
              chipClasses += " ring-2 ring-blue-600 font-semibold";
            }

            return (
              <button
                key={q.id}
                type="button"
                onClick={() => {
                  setCurrentIndex(idx);
                  setVisitedSet((prev) => new Set([...prev, q.id]));
                  setRunResults(null);
                  setErrorMessage(null);
                }}
                className={`flex items-center gap-1.5 px-3 py-1 text-xs rounded-full border transition-all ${chipClasses}`}
                title={isMarked ? "Marked for review" : isAnswered ? "Solution submitted" : "Unanswered"}
              >
                <span className={`h-2 w-2 rounded-full ${dotColor}`} />
                <span>Q{idx + 1}</span>
                {isMarked && <Star className="h-2.5 w-2.5 fill-amber-500 text-amber-500 shrink-0" />}
              </button>
            );
          })}
        </div>

        {/* Finish Assessment Action */}
        <div className="flex items-center gap-3">
          <div className="text-xs text-text-muted flex items-center gap-1">
            {saveStatus === "SAVING" && (
              <>
                <Loader2 className="h-3 w-3 animate-spin text-blue-600" />
                <span>Saving...</span>
              </>
            )}
            {saveStatus === "SAVED" && (
              <>
                <CheckCircle2 className="h-3.5 w-3.5 text-blue-600" />
                <span>Saved</span>
              </>
            )}
            {saveStatus === "UNSAVED" && <span className="text-slate-500">Unsaved changes</span>}
          </div>

          <Button
            size="sm"
            onClick={() => setShowFinishModal(true)}
            className="bg-blue-600 hover:bg-blue-700 text-white font-medium text-xs"
          >
            <ShieldCheck className="h-4 w-4 mr-1.5" />
            Finish Assessment
          </Button>
        </div>
      </header>

      {/* Runner Health Warning Banner (with Retry button) */}
      {runnerReady === false && (
        <div className="bg-amber-50 border-b border-amber-200 px-6 py-2 flex items-center justify-between text-xs text-amber-900 shrink-0">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
            <span>Sandbox code runner: {runnerMessage || "Runner service unavailable"}</span>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={checkRunnerHealth}
            disabled={checkingRunner}
            className="h-6 text-[11px] px-2.5 bg-white hover:bg-amber-100 border-amber-300 text-amber-900"
          >
            {checkingRunner ? (
              <>
                <Loader2 className="h-3 w-3 mr-1 animate-spin" />
                Checking...
              </>
            ) : (
              "Retry Runner"
            )}
          </Button>
        </div>
      )}

      {/* Error Banner */}
      {errorMessage && (
        <div className="bg-red-50 border-b border-red-200 px-6 py-2.5 flex items-center justify-between text-xs text-red-800 shrink-0">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-red-600 shrink-0" />
            <span>{errorMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            className="text-red-700 hover:text-red-900 font-bold"
          >
            ✕
          </button>
        </div>
      )}

      {/* Split-Screen Main Content */}
      <div className="flex flex-1 overflow-hidden">
        {/* LEFT PANE: Problem Statement & Public Test Cases */}
        <div className="w-1/2 border-r border-border bg-surface flex flex-col overflow-y-auto p-6 space-y-6">
          {/* Header */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-blue-700 uppercase tracking-wider">
                Challenge {currentIndex + 1} of {questions.length}
              </span>
              <div className="flex items-center gap-2">
                <span className="rounded bg-blue-50 border border-blue-200 px-2 py-0.5 text-xs font-medium text-blue-700">
                  {currentQ.skillName}
                </span>
                <span className="rounded bg-white border border-border px-2 py-0.5 text-xs font-medium text-slate-600">
                  {currentQ.difficulty}
                </span>

                {/* Mark for review toggle */}
                <button
                  type="button"
                  onClick={toggleMarkForReview}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-medium border transition-all ${
                    markedMap[currentQ.id]
                      ? "bg-amber-50 border-amber-300 text-amber-900"
                      : "bg-white border-border text-slate-600 hover:bg-slate-50"
                  }`}
                  title={markedMap[currentQ.id] ? "Marked for review" : "Mark question for review"}
                >
                  <Star
                    className={`h-3 w-3 ${
                      markedMap[currentQ.id] ? "fill-amber-500 text-amber-500" : "text-slate-400"
                    }`}
                  />
                  <span>{markedMap[currentQ.id] ? "Marked" : "Review"}</span>
                </button>
              </div>
            </div>

            <h1 className="text-xl font-bold text-text">{currentQ.title}</h1>
          </div>

          {/* Submission Status Pill */}
          {currentSubmission && (
            <div
              className={`rounded-card border p-3 flex items-center justify-between text-xs ${
                currentSubmission.isCorrect
                  ? "border-blue-200 bg-blue-50 text-blue-900"
                  : "border-slate-200 bg-slate-50 text-slate-800"
              }`}
            >
              <div className="flex items-center gap-2">
                {currentSubmission.isCorrect ? (
                  <CheckCircle2 className="h-4 w-4 text-blue-600" />
                ) : (
                  <AlertCircle className="h-4 w-4 text-slate-500" />
                )}
                <span className="font-medium">
                  {currentSubmission.isCorrect ? "Solution Accepted" : "Tests Incomplete"}
                </span>
              </div>
              <span className="font-mono font-medium">
                {currentSubmission.passedCount} / {currentSubmission.total} Tests Passed
              </span>
            </div>
          )}

          {/* Problem Statement */}
          <div className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted flex items-center gap-1.5">
              <FileText className="h-3.5 w-3.5 text-brand-600" />
              Problem Statement
            </h3>
            <div className="text-sm text-text leading-relaxed whitespace-pre-wrap font-sans bg-white border border-border rounded-lg p-4 shadow-sm">
              {currentQ.problemStatement}
            </div>
          </div>

          {/* Constraints */}
          {currentQ.constraints && (
            <div className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted">
                Constraints
              </h3>
              <div className="text-xs text-text-muted bg-white border border-border rounded-lg p-3 font-mono">
                {currentQ.constraints}
              </div>
            </div>
          )}

          {/* Public Test Case Examples */}
          <div className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-text-muted">
              Example Test Cases (Public)
            </h3>
            <div className="space-y-2.5">
              {currentQ.publicTestCases.map((tc, idx) => (
                <div
                  key={idx}
                  className="rounded-lg border border-border bg-white p-3 shadow-sm space-y-2 text-xs"
                >
                  <span className="font-semibold text-brand-800">Example {idx + 1}: {tc.name}</span>
                  <div className="grid grid-cols-2 gap-2 font-mono">
                    <div className="bg-surface rounded p-2 border border-border">
                      <span className="text-[10px] uppercase text-text-muted block font-sans font-semibold">
                        Input
                      </span>
                      <pre className="text-xs text-text overflow-x-auto whitespace-pre-wrap">
                        {JSON.stringify(tc.input)}
                      </pre>
                    </div>
                    <div className="bg-surface rounded p-2 border border-border">
                      <span className="text-[10px] uppercase text-text-muted block font-sans font-semibold">
                        Expected Output
                      </span>
                      <pre className="text-xs text-text overflow-x-auto whitespace-pre-wrap">
                        {JSON.stringify(tc.expectedOutput)}
                      </pre>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* RIGHT PANE: Code Editor & Execution Console */}
        <div className="w-1/2 flex flex-col bg-white">
          {/* Editor Header */}
          <div className="flex items-center justify-between px-4 py-2 border-b border-border bg-surface shrink-0">
            <div className="flex items-center gap-2">
              <Code2 className="h-4 w-4 text-blue-600" />
              <span className="text-xs font-mono font-medium text-slate-700 uppercase">
                {currentQ.language} Solution Editor
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleResetStarter}
                className="text-xs text-text-muted hover:text-text flex items-center gap-1 px-2 py-1 rounded hover:bg-white transition-all"
                title="Reset to starter template"
              >
                <RotateCcw className="h-3 w-3" />
                Reset Starter
              </button>
            </div>
          </div>

          {/* Monaco Editor Component with explicit container geometry */}
          <div className="flex-1 min-h-[420px] h-full flex flex-col p-2 bg-slate-900">
            <MonacoWrapper
              language={currentQ.language}
              value={currentCode}
              onChange={handleCodeChange}
              height="100%"
            />
          </div>

          {/* Action Button Bar */}
          <div className="flex items-center justify-between px-4 py-2.5 border-t border-b border-border bg-surface shrink-0">
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={handleRunCode}
                disabled={running || submittingCurrent}
                className="text-xs font-semibold"
              >
                {running ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                    Running Tests...
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 mr-1.5 fill-current" />
                    Run Code (Public Tests)
                  </>
                )}
              </Button>

              <Button
                size="sm"
                onClick={handleSubmitCode}
                disabled={running || submittingCurrent}
                className="bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium"
              >
                {submittingCurrent ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                    Evaluating All Tests...
                  </>
                ) : (
                  <>
                    <Send className="h-3.5 w-3.5 mr-1.5" />
                    Submit Solution
                  </>
                )}
              </Button>
            </div>

            {/* Next / Previous Challenge navigation */}
            <div className="flex items-center gap-1.5">
              <Button
                variant="secondary"
                size="sm"
                disabled={currentIndex === 0}
                onClick={() => {
                  setCurrentIndex((prev) => prev - 1);
                  setRunResults(null);
                }}
                className="h-8 px-2 text-xs"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={currentIndex === questions.length - 1}
                onClick={() => {
                  setCurrentIndex((prev) => prev + 1);
                  setRunResults(null);
                }}
                className="h-8 px-2 text-xs"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {/* Bottom Console Panel */}
          <div className="h-48 border-t border-border bg-slate-950 text-slate-100 flex flex-col shrink-0">
            {/* Console Tab Header */}
            <div className="flex items-center justify-between px-4 py-1.5 bg-slate-900 border-b border-slate-800 text-xs">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setActiveConsoleTab("TESTS")}
                  className={`font-semibold pb-0.5 border-b-2 transition-all ${
                    activeConsoleTab === "TESTS"
                      ? "border-brand-500 text-white"
                      : "border-transparent text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Test Results {runResults ? `(${runResults.filter((r) => r.passed).length}/${runResults.length})` : ""}
                </button>
                <button
                  type="button"
                  onClick={() => setActiveConsoleTab("OUTPUT")}
                  className={`font-semibold pb-0.5 border-b-2 transition-all ${
                    activeConsoleTab === "OUTPUT"
                      ? "border-brand-500 text-white"
                      : "border-transparent text-slate-400 hover:text-slate-200"
                  }`}
                >
                  Console Output
                </button>
              </div>

              <div className="flex items-center gap-2 text-[11px] text-slate-400">
                <Terminal className="h-3 w-3" />
                <span>Sandbox Output</span>
              </div>
            </div>

            {/* Console Body */}
            <div className="flex-1 overflow-y-auto p-3 font-mono text-xs">
              {activeConsoleTab === "TESTS" && (
                <div>
                  {!runResults && !running && (
                    <div className="text-slate-500 italic py-6 text-center">
                      Click &ldquo;Run Code&rdquo; to test your function against public test cases.
                    </div>
                  )}

                  {running && (
                    <div className="flex items-center justify-center py-6 text-slate-400 gap-2">
                      <Loader2 className="h-4 w-4 animate-spin text-brand-400" />
                      <span>Executing in isolated container sandbox...</span>
                    </div>
                  )}

                  {runResults && (
                    <div className="space-y-2">
                      {runResults.map((r, i) => (
                        <div
                          key={i}
                          className={`rounded border p-2 text-xs flex items-start justify-between gap-4 ${
                            r.passed
                              ? "border-emerald-800/60 bg-emerald-950/30 text-emerald-300"
                              : "border-red-800/60 bg-red-950/30 text-red-300"
                          }`}
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-2 font-semibold">
                              {r.passed ? (
                                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                              ) : (
                                <XCircle className="h-3.5 w-3.5 text-red-400 shrink-0" />
                              )}
                              <span>{r.name}</span>
                            </div>
                            <div className="text-[11px] text-slate-300">
                              Input: <span className="text-white">{JSON.stringify(r.input)}</span> |
                              Expected: <span className="text-white">{JSON.stringify(r.expectedOutput)}</span> |
                              Actual: <span className={r.passed ? "text-emerald-300" : "text-red-300"}>{JSON.stringify(r.actual)}</span>
                            </div>
                            {r.error && (
                              <div className="text-red-400 text-[11px] font-sans mt-1">
                                Error: {r.error}
                              </div>
                            )}
                          </div>
                          <span className="text-[10px] text-slate-400 font-sans shrink-0">
                            {r.runtimeMs}ms
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {activeConsoleTab === "OUTPUT" && (
                <div className="text-slate-300 whitespace-pre-wrap leading-relaxed">
                  {consoleOutput || <span className="text-slate-500 italic">No stdout or stderr messages.</span>}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Finish Assessment Confirmation Modal */}
      {showFinishModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <Card className="max-w-md w-full shadow-2xl">
            <CardHeader>
              <CardTitle className="text-lg">Finish Coding Assessment?</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm text-text">
              <p>
                Are you ready to submit your coding solutions for final scoring?
              </p>
              <div className="rounded border border-border bg-surface p-3 space-y-1 text-xs">
                <p>
                  Challenges Attempted:{" "}
                  <span className="font-bold">
                    {Object.keys(submissionMap).length} of {questions.length}
                  </span>
                </p>
                <p>
                  Passed Completely:{" "}
                  <span className="font-bold text-emerald-600">
                    {Object.values(submissionMap).filter((s) => s.isCorrect).length}
                  </span>
                </p>
              </div>
              <p className="text-xs text-text-muted">
                Once submitted, this assessment will be completed and your score will be computed.
              </p>
              <div className="flex items-center justify-end gap-3 pt-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={finishingAssessment}
                  onClick={() => setShowFinishModal(false)}
                >
                  Continue Coding
                </Button>
                <Button
                  size="sm"
                  onClick={handleFinalSubmit}
                  disabled={finishingAssessment}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-semibold"
                >
                  {finishingAssessment ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                      Submitting...
                    </>
                  ) : (
                    "Confirm & Finish"
                  )}
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
