"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertOctagon,
  AlertTriangle,
  Archive,
  CheckCircle2,
  Copy,
  Globe,
  GlobeLock,
  Play,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { useToast } from "@/components/admin/Toast";
import type { AdminPermissionsSummary } from "@/lib/admin/permissions";
import type {
  AdminCodingVerifyResultDTO,
  AdminQuestionAuditEntryDTO,
  AdminQuestionDetailDTO,
  AdminQuestionImpactDTO,
  AdminQuestionLinkJobTitleDTO,
  AdminQuestionLinkSkillDTO,
  AdminQuestionReadinessDTO,
  CodingLanguage,
  QuestionDifficulty,
} from "@/lib/admin/dto/questions";

export interface CodingQuestionEditorProps {
  mode: "create" | "edit";
  initialQuestion?: AdminQuestionDetailDTO;
  initialReadiness?: AdminQuestionReadinessDTO;
  initialAudit?: AdminQuestionAuditEntryDTO[];
  initialBudget?: {
    usedToday: number;
    dailyLimit: number;
    remainingToday: number;
    resetAt: string;
  } | null;
  filterOptions: {
    skills: AdminQuestionLinkSkillDTO[];
    jobTitles: AdminQuestionLinkJobTitleDTO[];
  };
  permissions: AdminPermissionsSummary;
  currentUserId: string;
}

interface EditableTestCase {
  name: string;
  input: string;
  expectedOutput: string;
  visibility: "PUBLIC" | "HIDDEN";
}

function emptyTestCases(): EditableTestCase[] {
  return [
    { name: "Public 1", input: "[1, 2]", expectedOutput: "3", visibility: "PUBLIC" },
    { name: "Public 2", input: "[0, 0]", expectedOutput: "0", visibility: "PUBLIC" },
    { name: "Hidden 1", input: "[-1, 5]", expectedOutput: "4", visibility: "HIDDEN" },
    { name: "Hidden 2", input: "[100, 200]", expectedOutput: "300", visibility: "HIDDEN" },
  ];
}

export function CodingQuestionEditor({
  mode,
  initialQuestion,
  initialReadiness,
  initialAudit = [],
  initialBudget = null,
  filterOptions,
  permissions,
  currentUserId,
}: CodingQuestionEditorProps) {
  const router = useRouter();
  const { toast } = useToast();

  const [question, setQuestion] = React.useState<AdminQuestionDetailDTO | null>(
    initialQuestion ?? null
  );
  const [readiness, setReadiness] =
    React.useState<AdminQuestionReadinessDTO | null>(initialReadiness ?? null);
  const [auditEntries] =
    React.useState<AdminQuestionAuditEntryDTO[]>(initialAudit);
  const [budget, setBudget] = React.useState(initialBudget);

  const [title, setTitle] = React.useState(initialQuestion?.title ?? "");
  const [problemStatement, setProblemStatement] = React.useState(
    initialQuestion?.problemStatement ?? ""
  );
  const [difficulty, setDifficulty] = React.useState<QuestionDifficulty>(
    initialQuestion?.difficulty ?? "MEDIUM"
  );
  const [language, setLanguage] = React.useState<CodingLanguage>(
    initialQuestion?.language ?? "javascript"
  );
  const [functionName, setFunctionName] = React.useState(
    initialQuestion?.functionName ?? "solve"
  );
  const [starterCode, setStarterCode] = React.useState(
    initialQuestion?.starterCode ?? ""
  );
  const [constraints, setConstraints] = React.useState(
    initialQuestion?.constraints ?? ""
  );
  const [referenceSolution, setReferenceSolution] = React.useState(
    initialQuestion?.referenceSolution ?? ""
  );
  const [testCases, setTestCases] = React.useState<EditableTestCase[]>(() => {
    if (initialQuestion?.testCases && initialQuestion.testCases.length > 0) {
      return initialQuestion.testCases.map((tc) => ({
        name: tc.name ?? "",
        input: tc.input,
        expectedOutput: tc.expectedOutput,
        visibility: tc.visibility,
      }));
    }
    return emptyTestCases();
  });

  const [skillIds, setSkillIds] = React.useState<string[]>(
    initialQuestion?.skills.map((s) => s.id) ?? []
  );
  const [jobTitleIds, setJobTitleIds] = React.useState<string[]>(
    initialQuestion?.jobTitles.map((j) => j.id) ?? []
  );
  const [skillSearch, setSkillSearch] = React.useState("");
  const [jtSearch, setJtSearch] = React.useState("");

  const [saving, setSaving] = React.useState(false);
  const [verifying, setVerifying] = React.useState(false);
  const [verifyResult, setVerifyResult] =
    React.useState<AdminCodingVerifyResultDTO | null>(null);
  const [fieldError, setFieldError] = React.useState<string | null>(null);

  const [confirmAction, setConfirmAction] = React.useState<
    "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE" | "DELETE" | null
  >(null);
  const [impact, setImpact] = React.useState<AdminQuestionImpactDTO | null>(
    null
  );
  const [actionBusy, setActionBusy] = React.useState(false);

  const isReadOnly =
    mode === "edit" &&
    question !== null &&
    !(
      permissions.editAny ||
      (permissions.editOwnDraft &&
        question.publishStatus === "DRAFT" &&
        question.active &&
        question.createdBy === currentUserId)
    );

  function toggleId(list: string[], id: string, max: number): string[] {
    if (list.includes(id)) return list.filter((x) => x !== id);
    if (list.length >= max) {
      toast({ variant: "error", title: `At most ${max} selections allowed.` });
      return list;
    }
    return [...list, id];
  }

  async function saveQuestion(): Promise<AdminQuestionDetailDTO | null> {
    setFieldError(null);
    setSaving(true);
    try {
      const payload = {
        kind: "CODING",
        title,
        problemStatement,
        difficulty,
        language,
        functionName,
        starterCode: starterCode.trim() ? starterCode : null,
        constraints: constraints.trim() ? constraints : null,
        referenceSolution: referenceSolution.trim() ? referenceSolution : null,
        testCases: testCases.map((tc) => ({
          name: tc.name.trim() ? tc.name.trim() : null,
          input: tc.input,
          expectedOutput: tc.expectedOutput,
          visibility: tc.visibility,
        })),
        skillIds,
        jobTitleIds,
        ...(mode === "edit" && question
          ? { expectedUpdatedAt: question.updatedAt }
          : {}),
      };

      const res = await fetch(
        mode === "create"
          ? "/api/admin/questions"
          : `/api/admin/questions/${question?.id}`,
        {
          method: mode === "create" ? "POST" : "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        setFieldError(data.error || "Failed to save coding question");
        toast({ variant: "error", title: data.error || "Failed to save coding question",
        });
        return null;
      }

      if (mode === "create") {
        toast({ variant: "success", title: "Draft coding question created." });
        router.push(`/admin/questions/${data.question.id}?kind=CODING`);
        return data.question;
      }

      setQuestion(data.question);
      toast({ variant: "success", title: "Coding question saved." });
      const rdRes = await fetch(
        `/api/admin/questions/${data.question.id}/readiness?kind=CODING`
      );
      if (rdRes.ok) {
        const rdData = await rdRes.json();
        setReadiness(rdData.readiness);
      }
      router.refresh();
      return data.question;
    } catch {
      setFieldError("Network error while saving coding question");
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveSubmit(e: React.FormEvent) {
    e.preventDefault();
    await saveQuestion();
  }

  async function handleVerify() {
    if (!question) return;
    const saved = await saveQuestion();
    if (!saved) return;

    setVerifying(true);
    setVerifyResult(null);
    try {
      const res = await fetch(`/api/admin/questions/${saved.id}/verify`, {
        method: "POST",
      });
      const data = (await res.json()) as AdminCodingVerifyResultDTO & {
        error?: string;
      };
      if (data.codeRunBudget) {
        setBudget(data.codeRunBudget);
      }
      if (!res.ok && !data.runnerUnavailable) {
        toast({ variant: "error", title: data.error || "Verification failed" });
        return;
      }
      setVerifyResult(data);
      if (data.verified) {
        toast({ variant: "success", title: data.message });
        const detailRes = await fetch(
          `/api/admin/questions/${saved.id}?kind=CODING`
        );
        if (detailRes.ok) {
          const detailData = await detailRes.json();
          setQuestion(detailData.question);
          setReadiness(detailData.readiness);
          if (detailData.codeRunBudget) setBudget(detailData.codeRunBudget);
        }
      } else {
        toast({ variant: "error", title: data.message });
      }
    } catch {
      toast({ variant: "error", title: "Network error during verification" });
    } finally {
      setVerifying(false);
    }
  }

  async function openStatusConfirm(
    action: "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE" | "DELETE"
  ) {
    setConfirmAction(action);
    if (
      question &&
      (action === "UNPUBLISH" || action === "ARCHIVE" || action === "DELETE")
    ) {
      try {
        const res = await fetch(
          `/api/admin/questions/${question.id}/impact?kind=CODING`
        );
        if (res.ok) {
          const data = await res.json();
          setImpact(data.impact);
        }
      } catch {
        // non-blocking
      }
    }
  }

  async function handleConfirmAction() {
    if (!question || !confirmAction) return;
    setActionBusy(true);
    try {
      if (confirmAction === "DELETE") {
        const res = await fetch(
          `/api/admin/questions/${question.id}?kind=CODING`,
          { method: "DELETE" }
        );
        const data = await res.json();
        if (!res.ok) {
          toast({ variant: "error", title: data.error || "Delete failed" });
          return;
        }
        toast({ variant: "success", title: "Coding question deleted." });
        router.push("/admin/questions");
        return;
      }

      const res = await fetch(`/api/admin/questions/${question.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CODING",
          action: confirmAction,
          expectedUpdatedAt: question.updatedAt,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({ variant: "error", title: data.error || "Action failed" });
        return;
      }
      setQuestion(data.question);
      setConfirmAction(null);
      toast({ variant: "success", title: "Status updated." });
      router.refresh();
    } catch {
      toast({ variant: "error", title: "Network error" });
    } finally {
      setActionBusy(false);
    }
  }

  async function handleDuplicate() {
    if (!question) return;
    try {
      const res = await fetch(
        `/api/admin/questions/${question.id}/duplicate?kind=CODING`,
        { method: "POST" }
      );
      const data = await res.json();
      if (!res.ok) {
        toast({ variant: "error", title: data.error || "Duplicate failed" });
        return;
      }
      toast({ variant: "success", title: "Duplicated as draft." });
      router.push(`/admin/questions/${data.question.id}?kind=CODING`);
    } catch {
      toast({ variant: "error", title: "Network error" });
    }
  }

  const filteredSkills = filterOptions.skills.filter((s) =>
    s.name.toLowerCase().includes(skillSearch.trim().toLowerCase())
  );
  const filteredJobTitles = filterOptions.jobTitles.filter((j) =>
    j.name.toLowerCase().includes(jtSearch.trim().toLowerCase())
  );

  return (
    <div className="space-y-6">
      {mode === "edit" && question && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-white p-4">
          <div className="flex flex-wrap items-center gap-3">
            <StatusBadge
              publishStatus={question.publishStatus}
              active={question.active}
            />
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                question.verificationState === "VERIFIED"
                  ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                  : question.verificationState === "NEEDS_REVERIFICATION"
                    ? "bg-amber-50 text-amber-700 border border-amber-200"
                    : "bg-slate-100 text-slate-700 border border-slate-200"
              }`}
            >
              {question.verificationState === "VERIFIED"
                ? "Verified"
                : question.verificationState === "NEEDS_REVERIFICATION"
                  ? "Needs re-verification"
                  : "Not verified"}
            </span>
            {budget && (
              <span className="text-xs text-slate-500">
                Code runs remaining today: {budget.remainingToday}/
                {budget.dailyLimit}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isReadOnly && (
              <Button
                variant="secondary"
                size="sm"
                onClick={handleVerify}
                disabled={verifying || saving}
              >
                <Play className="mr-1.5 h-3.5 w-3.5" />
                {verifying ? "Verifying..." : "Save & Verify solution"}
              </Button>
            )}
            {permissions.create && (
              <Button variant="secondary" size="sm" onClick={handleDuplicate}>
                <Copy className="mr-1.5 h-3.5 w-3.5" />
                Duplicate as draft
              </Button>
            )}
            {permissions.publish &&
              question.active &&
              question.publishStatus === "DRAFT" && (
                <Button
                  size="sm"
                  onClick={() => openStatusConfirm("PUBLISH")}
                >
                  <Globe className="mr-1.5 h-3.5 w-3.5" />
                  Go Live
                </Button>
              )}
            {permissions.unpublish &&
              question.active &&
              question.publishStatus === "LIVE" && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => openStatusConfirm("UNPUBLISH")}
                >
                  <GlobeLock className="mr-1.5 h-3.5 w-3.5" />
                  Send to Draft
                </Button>
              )}
            {permissions.archive && question.active && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => openStatusConfirm("ARCHIVE")}
              >
                <Archive className="mr-1.5 h-3.5 w-3.5" />
                Archive
              </Button>
            )}
            {permissions.archive && !question.active && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => openStatusConfirm("RESTORE")}
              >
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                Restore to Draft
              </Button>
            )}
            {question.publishStatus === "DRAFT" &&
              !question.publishedAt &&
              question.assessmentsUsedCount === 0 &&
              (permissions.archive ||
                (permissions.editOwnDraft &&
                  question.createdBy === currentUserId)) && (
                <Button
                  variant="secondary"
                  size="sm"
                  className="text-red-600 hover:bg-red-50"
                  onClick={() => openStatusConfirm("DELETE")}
                >
                  <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                  Delete
                </Button>
              )}
          </div>
        </div>
      )}

      {verifyResult && (
        <div
          className={`rounded-card border p-4 space-y-2 ${
            verifyResult.verified
              ? "border-emerald-200 bg-emerald-50"
              : "border-red-200 bg-red-50"
          }`}
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            {verifyResult.verified ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-700" />
            ) : (
              <XCircle className="h-4 w-4 text-red-700" />
            )}
            <span>{verifyResult.message}</span>
          </div>
          {verifyResult.results.length > 0 && (
            <div className="space-y-1 text-xs">
              {verifyResult.results.map((r, i) => (
                <div
                  key={i}
                  className="flex items-center justify-between rounded bg-white/80 px-2.5 py-1.5"
                >
                  <span className="font-medium">
                    {r.name || `Test ${i + 1}`}
                  </span>
                  <span>
                    {r.passed
                      ? "PASS"
                      : `FAIL (expected ${JSON.stringify(r.expected)}, got ${JSON.stringify(
                          r.actual
                        )}${r.error ? ` - ${r.error}` : ""})`}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {readiness && readiness.issues.length > 0 && (
        <div className="rounded-card border border-border bg-white p-4 space-y-2">
          <h3 className="text-sm font-semibold text-slate-900">
            Publish readiness
          </h3>
          <ul className="space-y-1.5">
            {readiness.issues.map((issue, idx) => (
              <li
                key={`${issue.code}-${idx}`}
                className={`flex items-start gap-2 text-xs ${
                  issue.severity === "BLOCKER"
                    ? "text-red-700"
                    : "text-amber-700"
                }`}
              >
                {issue.severity === "BLOCKER" ? (
                  <AlertOctagon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                )}
                <span>
                  <strong>{issue.severity}:</strong> {issue.message}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <form
        onSubmit={handleSaveSubmit}
        className="space-y-5 rounded-card border border-border bg-white p-6"
      >
        {fieldError && (
          <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
            {fieldError}
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="text-sm font-medium text-slate-800">
              Title (3-120 chars)
            </label>
            <input
              type="text"
              value={title}
              disabled={isReadOnly}
              maxLength={120}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-border px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-sm font-medium text-slate-800">
                Difficulty
              </label>
              <select
                value={difficulty}
                disabled={isReadOnly}
                onChange={(e) =>
                  setDifficulty(e.target.value as QuestionDifficulty)
                }
                className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2 text-sm"
              >
                <option value="EASY">Easy</option>
                <option value="MEDIUM">Medium</option>
                <option value="HARD">Hard</option>
              </select>
            </div>
            <div>
              <label className="text-sm font-medium text-slate-800">
                Language
              </label>
              <select
                value={language}
                disabled={isReadOnly}
                onChange={(e) => setLanguage(e.target.value as CodingLanguage)}
                className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2 text-sm"
              >
                <option value="javascript">JavaScript</option>
                <option value="python">Python</option>
              </select>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="text-sm font-medium text-slate-800">
              Function name
            </label>
            <input
              type="text"
              value={functionName}
              disabled={isReadOnly}
              maxLength={60}
              onChange={(e) => setFunctionName(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-border px-3 py-2 font-mono text-sm"
            />
          </div>
          <div>
            <label className="text-sm font-medium text-slate-800">
              Constraints (optional, up to 500 chars)
            </label>
            <input
              type="text"
              value={constraints}
              disabled={isReadOnly}
              maxLength={500}
              onChange={(e) => setConstraints(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-border px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label className="text-sm font-medium text-slate-800">
              Problem statement (20-4000 chars)
            </label>
            <span className="text-xs text-slate-500">
              {problemStatement.length}/4000
            </span>
          </div>
          <textarea
            value={problemStatement}
            disabled={isReadOnly}
            rows={5}
            maxLength={4000}
            onChange={(e) => setProblemStatement(e.target.value)}
            className="mt-1.5 w-full rounded-md border border-border px-3 py-2 text-sm"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div>
            <label className="text-sm font-medium text-slate-800">
              Starter code (optional, up to 4000 chars)
            </label>
            <textarea
              value={starterCode}
              disabled={isReadOnly}
              rows={6}
              maxLength={4000}
              onChange={(e) => setStarterCode(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-border px-3 py-2 font-mono text-xs"
            />
          </div>
          <div>
            <label className="text-sm font-medium text-slate-800">
              Reference solution (admin-only, never exposed to candidates)
            </label>
            <textarea
              value={referenceSolution}
              disabled={isReadOnly}
              rows={6}
              maxLength={6000}
              onChange={(e) => setReferenceSolution(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-border px-3 py-2 font-mono text-xs"
            />
          </div>
        </div>

        {/* Test cases */}
        <div className="space-y-3 rounded-md border border-border p-4">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-800">
              Test cases ({testCases.length}/30; min 2 PUBLIC, 2 HIDDEN)
            </span>
            {!isReadOnly && testCases.length < 30 && (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() =>
                  setTestCases((prev) => [
                    ...prev,
                    {
                      name: `Test ${prev.length + 1}`,
                      input: "[]",
                      expectedOutput: "null",
                      visibility: "HIDDEN",
                    },
                  ])
                }
              >
                <Plus className="mr-1 h-3.5 w-3.5" />
                Add test case
              </Button>
            )}
          </div>

          <div className="space-y-2">
            {testCases.map((tc, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 gap-2 rounded border border-slate-200 p-2.5 sm:grid-cols-12 items-center"
              >
                <input
                  type="text"
                  value={tc.name}
                  disabled={isReadOnly}
                  maxLength={80}
                  placeholder="Name"
                  onChange={(e) =>
                    setTestCases((prev) =>
                      prev.map((x, i) =>
                        i === idx ? { ...x, name: e.target.value } : x
                      )
                    )
                  }
                  className="sm:col-span-2 rounded border border-border px-2 py-1 text-xs"
                />
                <input
                  type="text"
                  value={tc.input}
                  disabled={isReadOnly}
                  placeholder="JSON array input e.g. [1,2]"
                  onChange={(e) =>
                    setTestCases((prev) =>
                      prev.map((x, i) =>
                        i === idx ? { ...x, input: e.target.value } : x
                      )
                    )
                  }
                  className="sm:col-span-4 rounded border border-border px-2 py-1 font-mono text-xs"
                />
                <input
                  type="text"
                  value={tc.expectedOutput}
                  disabled={isReadOnly}
                  placeholder="JSON expected output"
                  onChange={(e) =>
                    setTestCases((prev) =>
                      prev.map((x, i) =>
                        i === idx
                          ? { ...x, expectedOutput: e.target.value }
                          : x
                      )
                    )
                  }
                  className="sm:col-span-3 rounded border border-border px-2 py-1 font-mono text-xs"
                />
                <select
                  value={tc.visibility}
                  disabled={isReadOnly}
                  onChange={(e) =>
                    setTestCases((prev) =>
                      prev.map((x, i) =>
                        i === idx
                          ? {
                              ...x,
                              visibility: e.target.value as
                                | "PUBLIC"
                                | "HIDDEN",
                            }
                          : x
                      )
                    )
                  }
                  className="sm:col-span-2 rounded border border-border bg-white px-2 py-1 text-xs"
                >
                  <option value="PUBLIC">PUBLIC</option>
                  <option value="HIDDEN">HIDDEN</option>
                </select>
                {!isReadOnly && testCases.length > 4 && (
                  <button
                    type="button"
                    onClick={() =>
                      setTestCases((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="sm:col-span-1 text-xs text-red-600 hover:underline"
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Skills & Job titles */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="space-y-2 rounded-md border border-border p-3">
            <span className="text-xs font-semibold text-slate-800">
              Skills ({skillIds.length}/10, min 1)
            </span>
            <input
              type="text"
              value={skillSearch}
              onChange={(e) => setSkillSearch(e.target.value)}
              placeholder="Filter skills..."
              className="w-full rounded border border-border px-2 py-1 text-xs"
            />
            <div className="max-h-36 overflow-y-auto space-y-1">
              {filteredSkills.slice(0, 60).map((s) => (
                <label
                  key={s.id}
                  className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    disabled={isReadOnly}
                    checked={skillIds.includes(s.id)}
                    onChange={() => setSkillIds((p) => toggleId(p, s.id, 10))}
                  />
                  <span>{s.name}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-2 rounded-md border border-border p-3">
            <span className="text-xs font-semibold text-slate-800">
              Job titles ({jobTitleIds.length}/10)
            </span>
            <input
              type="text"
              value={jtSearch}
              onChange={(e) => setJtSearch(e.target.value)}
              placeholder="Filter job titles..."
              className="w-full rounded border border-border px-2 py-1 text-xs"
            />
            <div className="max-h-36 overflow-y-auto space-y-1">
              {filteredJobTitles.slice(0, 60).map((j) => (
                <label
                  key={j.id}
                  className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    disabled={isReadOnly}
                    checked={jobTitleIds.includes(j.id)}
                    onChange={() =>
                      setJobTitleIds((p) => toggleId(p, j.id, 10))
                    }
                  />
                  <span>{j.name}</span>
                </label>
              ))}
            </div>
          </div>
        </div>

        {!isReadOnly && (
          <div className="flex items-center justify-end gap-3 pt-2">
            <Link href="/admin/questions">
              <Button type="button" variant="secondary">
                Back to library
              </Button>
            </Link>
            <Button type="submit" disabled={saving}>
              <Save className="mr-1.5 h-4 w-4" />
              {saving
                ? "Saving..."
                : mode === "create"
                  ? "Create draft coding question"
                  : "Save changes"}
            </Button>
          </div>
        )}
      </form>

      {permissions.viewAudit && auditEntries.length > 0 && (
        <div className="rounded-card border border-border bg-white p-5 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Activity</h3>
            {initialQuestion?.id && (
              <Link
                href={`/admin/audit?entityType=CODING_QUESTION&entityId=${encodeURIComponent(initialQuestion.id)}`}
                className="text-xs font-medium text-brand-600 hover:underline"
              >
                View in audit log
              </Link>
            )}
          </div>
          <ul className="space-y-2 max-h-60 overflow-y-auto text-xs">
            {auditEntries.map((entry) => (
              <li
                key={entry.id}
                className="border-b border-slate-100 pb-1.5 last:border-0"
              >
                <div className="font-medium text-slate-800">
                  {entry.action} — {entry.adminLabel}
                </div>
                <div className="text-slate-500">
                  {new Date(entry.createdAt).toLocaleString()}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <ConfirmDialog
        open={confirmAction !== null}
        title={
          confirmAction === "PUBLISH"
            ? "Publish coding question?"
            : confirmAction === "UNPUBLISH"
              ? "Send coding question to Draft?"
              : confirmAction === "ARCHIVE"
                ? "Archive coding question?"
                : confirmAction === "RESTORE"
                  ? "Restore coding question to Draft?"
                  : "Delete coding question?"
        }
        description={
          confirmAction === "PUBLISH"
            ? "This makes the coding question eligible for coding assessments."
            : "Existing assessment snapshots and results are never changed."
        }
        confirmLabel={confirmAction === "DELETE" ? "Delete" : "Confirm"}
        destructive={confirmAction === "ARCHIVE" || confirmAction === "DELETE"}
        loading={actionBusy}
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmAction(null)}
      >
        {impact && (
          <div className="space-y-1.5 rounded bg-slate-50 p-3 text-xs text-slate-700">
            <div>Assessments referencing this question: {impact.assessmentsCount}</div>
            {impact.skillPoolImpact.map((s) => (
              <div key={s.skillId}>
                Skill {s.skillName}: {s.before} -&gt; {s.after} Live
              </div>
            ))}
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
