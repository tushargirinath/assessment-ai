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
  Eye,
  Globe,
  GlobeLock,
  Plus,
  RotateCcw,
  Save,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { useToast } from "@/components/admin/Toast";
import type { AdminPermissionsSummary } from "@/lib/admin/permissions";
import type {
  AdminQuestionAuditEntryDTO,
  AdminQuestionDetailDTO,
  AdminQuestionImpactDTO,
  AdminQuestionLinkAreaDTO,
  AdminQuestionLinkJobTitleDTO,
  AdminQuestionLinkSkillDTO,
  AdminQuestionReadinessDTO,
  QuestionDifficulty,
} from "@/lib/admin/dto/questions";
import {
  hasCaseOnlyOptionDuplicates,
  isTrapOptionText,
} from "@/lib/admin/validations/questions";

export interface McqQuestionEditorProps {
  mode: "create" | "edit";
  initialQuestion?: AdminQuestionDetailDTO;
  initialReadiness?: AdminQuestionReadinessDTO;
  initialAudit?: AdminQuestionAuditEntryDTO[];
  filterOptions: {
    skills: AdminQuestionLinkSkillDTO[];
    areas: AdminQuestionLinkAreaDTO[];
    jobTitles: AdminQuestionLinkJobTitleDTO[];
  };
  permissions: AdminPermissionsSummary;
  currentUserId: string;
}

const OPTION_KEYS: Array<"A" | "B" | "C" | "D"> = ["A", "B", "C", "D"];

export function McqQuestionEditor({
  mode,
  initialQuestion,
  initialReadiness,
  initialAudit = [],
  filterOptions,
  permissions,
  currentUserId,
}: McqQuestionEditorProps) {
  const router = useRouter();
  const { toast } = useToast();

  const [question, setQuestion] = React.useState<AdminQuestionDetailDTO | null>(
    initialQuestion ?? null
  );
  const [readiness, setReadiness] =
    React.useState<AdminQuestionReadinessDTO | null>(initialReadiness ?? null);
  const [auditEntries] =
    React.useState<AdminQuestionAuditEntryDTO[]>(initialAudit);

  const [questionText, setQuestionText] = React.useState(
    initialQuestion?.questionText ?? ""
  );
  const [difficulty, setDifficulty] = React.useState<QuestionDifficulty>(
    initialQuestion?.difficulty ?? "MEDIUM"
  );
  const [explanation, setExplanation] = React.useState(
    initialQuestion?.explanation ?? ""
  );
  const [options, setOptions] = React.useState<
    Array<{ optionKey: "A" | "B" | "C" | "D"; text: string; isCorrect: boolean }>
  >(() => {
    if (initialQuestion?.options && initialQuestion.options.length === 4) {
      return initialQuestion.options.map((o) => ({
        optionKey: o.optionKey,
        text: o.text,
        isCorrect: o.isCorrect,
      }));
    }
    return OPTION_KEYS.map((k, idx) => ({
      optionKey: k,
      text: "",
      isCorrect: idx === 0,
    }));
  });

  const [allSkills, setAllSkills] = React.useState(filterOptions.skills);
  const [skillIds, setSkillIds] = React.useState<string[]>(
    initialQuestion?.skills.map((s) => s.id) ?? []
  );
  const [areaIds, setAreaIds] = React.useState<string[]>(
    initialQuestion?.areas.map((a) => a.id) ?? []
  );
  const [jobTitleIds, setJobTitleIds] = React.useState<string[]>(
    initialQuestion?.jobTitles.map((j) => j.id) ?? []
  );

  const [skillSearch, setSkillSearch] = React.useState("");
  const [areaSearch, setAreaSearch] = React.useState("");
  const [jtSearch, setJtSearch] = React.useState("");

  const [inlineSkillName, setInlineSkillName] = React.useState("");
  const [creatingSkill, setCreatingSkill] = React.useState(false);

  const [saving, setSaving] = React.useState(false);
  const [fieldError, setFieldError] = React.useState<string | null>(null);
  const [showPreview, setShowPreview] = React.useState(true);

  const [confirmAction, setConfirmAction] = React.useState<
    "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE" | "DELETE" | null
  >(null);
  const [confirmReviewed, setConfirmReviewed] = React.useState(false);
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

  const hasTrap = options.some((o) => isTrapOptionText(o.text));
  const hasCaseOnlyDup = hasCaseOnlyOptionDuplicates(options);

  function toggleId(list: string[], id: string, max: number): string[] {
    if (list.includes(id)) return list.filter((x) => x !== id);
    if (list.length >= max) {
      toast({ variant: "error", title: `At most ${max} selections allowed.`,
      });
      return list;
    }
    return [...list, id];
  }

  async function handleCreateInlineSkill() {
    const trimmed = inlineSkillName.trim();
    if (!trimmed) return;
    setCreatingSkill(true);
    try {
      const res = await fetch("/api/admin/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({ variant: "error", title: data.error || "Failed to create skill" });
        return;
      }
      const created = data.skill;
      setAllSkills((prev) => [
        ...prev,
        {
          id: created.id,
          name: created.name,
          slug: created.slug,
          publishStatus: created.publishStatus,
          active: created.active,
        },
      ]);
      if (skillIds.length < 10) {
        setSkillIds((prev) => [...prev, created.id]);
      }
      setInlineSkillName("");
      toast({ variant: "success", title: `Draft skill "${created.name}" created and attached.`,
      });
    } catch {
      toast({ variant: "error", title: "Network error creating skill" });
    } finally {
      setCreatingSkill(false);
    }
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setFieldError(null);
    setSaving(true);

    try {
      const payload = {
        kind: "MCQ",
        questionText,
        difficulty,
        explanation: explanation.trim() ? explanation : null,
        options,
        skillIds,
        areaIds,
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
        setFieldError(data.error || "Failed to save question");
        toast({ variant: "error", title: data.error || "Failed to save question" });
        return;
      }

      if (mode === "create") {
        toast({ variant: "success", title: "Draft MCQ question created." });
        router.push(`/admin/questions/${data.question.id}`);
        return;
      }

      setQuestion(data.question);
      toast({ variant: "success", title: "Question saved." });
      const rdRes = await fetch(
        `/api/admin/questions/${data.question.id}/readiness?kind=MCQ`
      );
      if (rdRes.ok) {
        const rdData = await rdRes.json();
        setReadiness(rdData.readiness);
      }
      router.refresh();
    } catch {
      setFieldError("Network error while saving question");
    } finally {
      setSaving(false);
    }
  }

  async function openStatusConfirm(
    action: "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE" | "DELETE"
  ) {
    setConfirmAction(action);
    setConfirmReviewed(false);
    if (
      question &&
      (action === "UNPUBLISH" || action === "ARCHIVE" || action === "DELETE")
    ) {
      try {
        const res = await fetch(
          `/api/admin/questions/${question.id}/impact?kind=MCQ`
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
          `/api/admin/questions/${question.id}?kind=MCQ`,
          { method: "DELETE" }
        );
        const data = await res.json();
        if (!res.ok) {
          toast({ variant: "error", title: data.error || "Delete failed" });
          return;
        }
        toast({ variant: "success", title: "Question deleted." });
        router.push("/admin/questions");
        return;
      }

      const res = await fetch(`/api/admin/questions/${question.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "MCQ",
          action: confirmAction,
          expectedUpdatedAt: question.updatedAt,
          confirmReviewed:
            confirmAction === "PUBLISH" && question.origin === "AI"
              ? confirmReviewed
              : undefined,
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
        `/api/admin/questions/${question.id}/duplicate?kind=MCQ`,
        { method: "POST" }
      );
      const data = await res.json();
      if (!res.ok) {
        toast({ variant: "error", title: data.error || "Duplicate failed" });
        return;
      }
      toast({ variant: "success", title: "Duplicated as draft." });
      router.push(`/admin/questions/${data.question.id}`);
    } catch {
      toast({ variant: "error", title: "Network error" });
    }
  }

  const filteredSkills = allSkills.filter((s) =>
    s.name.toLowerCase().includes(skillSearch.trim().toLowerCase())
  );
  const filteredAreas = filterOptions.areas.filter((a) =>
    a.name.toLowerCase().includes(areaSearch.trim().toLowerCase())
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
            <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
              {question.originLabel}
            </span>
            <span className="text-xs text-slate-500">
              Used in {question.assessmentsUsedCount} assessment(s)
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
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
              question.userHistoryCount === 0 &&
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
                    : "text-slate-700"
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
          {readiness.nearDuplicateCapped && (
            <p className="text-xs text-slate-500">
              Near-duplicate check compared against the most recent 300 questions
              sharing a skill.
            </p>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <form
          onSubmit={handleSave}
          className="lg:col-span-2 space-y-5 rounded-card border border-border bg-white p-6"
        >
          {fieldError && (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {fieldError}
            </div>
          )}

          {question?.publishStatus === "LIVE" && (
            <div className="rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-800">
              Editing a Live question does not alter existing assessment snapshots
              or historical results.
            </div>
          )}

          <div>
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium text-slate-800">
                Question text
              </label>
              <span className="text-xs text-slate-500">
                {questionText.length}/1000
              </span>
            </div>
            <textarea
              value={questionText}
              onChange={(e) => setQuestionText(e.target.value)}
              disabled={isReadOnly}
              rows={4}
              maxLength={1000}
              placeholder="Enter the question stem (plain text; angle brackets like <div> are preserved safely)..."
              className="mt-1.5 w-full rounded-md border border-border px-3 py-2 text-sm focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="text-sm font-medium text-slate-800">
                Difficulty
              </label>
              <select
                value={difficulty}
                onChange={(e) =>
                  setDifficulty(e.target.value as QuestionDifficulty)
                }
                disabled={isReadOnly}
                className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2 text-sm focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
              >
                <option value="EASY">Easy</option>
                <option value="MEDIUM">Medium</option>
                <option value="HARD">Hard</option>
              </select>
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium text-slate-800">
                Options (select the 1 correct answer)
              </label>
              {hasTrap && (
                <span className="text-xs text-slate-700">
                  Warning: positional phrasing (&quot;All/None of the above&quot;)
                </span>
              )}
              {hasCaseOnlyDup && (
                <span className="text-xs text-slate-700">
                  Warning: two or more options differ only by letter case
                </span>
              )}
            </div>
            {options.map((opt, idx) => (
              <div
                key={opt.optionKey}
                className="flex items-center gap-3 rounded-md border border-border p-2.5"
              >
                <input
                  type="radio"
                  name="correctOption"
                  checked={opt.isCorrect}
                  disabled={isReadOnly}
                  onChange={() =>
                    setOptions((prev) =>
                      prev.map((o, i) => ({ ...o, isCorrect: i === idx }))
                    )
                  }
                  aria-label={`Mark option ${opt.optionKey} as correct`}
                />
                <span className="w-6 text-xs font-semibold text-slate-600">
                  {opt.optionKey}
                </span>
                <input
                  type="text"
                  value={opt.text}
                  disabled={isReadOnly}
                  maxLength={300}
                  onChange={(e) =>
                    setOptions((prev) =>
                      prev.map((o, i) =>
                        i === idx ? { ...o, text: e.target.value } : o
                      )
                    )
                  }
                  placeholder={`Option ${opt.optionKey} text (1-300 chars)`}
                  className="flex-1 rounded border border-border px-2.5 py-1.5 text-sm focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
                />
              </div>
            ))}
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium text-slate-800">
                Explanation (optional)
              </label>
              <span className="text-xs text-slate-500">
                {explanation.length}/1000
              </span>
            </div>
            <textarea
              value={explanation}
              onChange={(e) => setExplanation(e.target.value)}
              disabled={isReadOnly}
              rows={3}
              maxLength={1000}
              placeholder="Explain why the correct answer is right..."
              className="mt-1.5 w-full rounded-md border border-border px-3 py-2 text-sm focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
            />
          </div>

          {/* Skills picker */}
          <div className="space-y-2 rounded-md border border-border p-4">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-800">
                Skills ({skillIds.length}/10, at least 1 required)
              </span>
            </div>
            <input
              type="text"
              value={skillSearch}
              onChange={(e) => setSkillSearch(e.target.value)}
              placeholder="Filter skills..."
              className="w-full rounded border border-border px-2.5 py-1.5 text-xs"
            />
            <div className="max-h-40 overflow-y-auto space-y-1 pt-1">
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
                  {s.publishStatus === "DRAFT" && (
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                      Draft
                    </span>
                  )}
                </label>
              ))}
            </div>
            {permissions.create && !isReadOnly && (
              <div className="flex items-center gap-2 pt-2 border-t border-border">
                <input
                  type="text"
                  value={inlineSkillName}
                  onChange={(e) => setInlineSkillName(e.target.value)}
                  placeholder="New draft skill name..."
                  className="flex-1 rounded border border-border px-2.5 py-1 text-xs"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={creatingSkill || !inlineSkillName.trim()}
                  onClick={handleCreateInlineSkill}
                >
                  <Plus className="mr-1 h-3 w-3" />
                  Create draft skill
                </Button>
              </div>
            )}
          </div>

          {/* Areas & Job titles */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2 rounded-md border border-border p-3">
              <span className="text-xs font-semibold text-slate-800">
                Areas ({areaIds.length}/5)
              </span>
              <input
                type="text"
                value={areaSearch}
                onChange={(e) => setAreaSearch(e.target.value)}
                placeholder="Filter areas..."
                className="w-full rounded border border-border px-2 py-1 text-xs"
              />
              <div className="max-h-32 overflow-y-auto space-y-1">
                {filteredAreas.map((a) => (
                  <label
                    key={a.id}
                    className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      disabled={isReadOnly}
                      checked={areaIds.includes(a.id)}
                      onChange={() => setAreaIds((p) => toggleId(p, a.id, 5))}
                    />
                    <span>{a.name}</span>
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
              <div className="max-h-32 overflow-y-auto space-y-1">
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
                    ? "Create draft MCQ"
                    : "Save changes"}
              </Button>
            </div>
          )}
        </form>

        {/* Right column: Live Escaped Preview & Metadata */}
        <div className="space-y-5">
          <div className="rounded-card border border-border bg-white p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <Eye className="h-4 w-4 text-blue-600" />
                Candidate preview (escaped)
              </h3>
              <button
                type="button"
                onClick={() => setShowPreview((p) => !p)}
                className="text-xs text-blue-600 hover:underline"
              >
                {showPreview ? "Hide" : "Show"}
              </button>
            </div>
            {showPreview && (
              <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-4">
                <p className="text-sm font-medium text-slate-900 whitespace-pre-wrap break-words">
                  {questionText || "Question preview will appear here..."}
                </p>
                <div className="space-y-2">
                  {options.map((opt) => (
                    <div
                      key={opt.optionKey}
                      className={`flex items-start gap-2 rounded border px-3 py-2 text-xs ${
                        opt.isCorrect
                          ? "border-blue-300 bg-blue-50 text-blue-900"
                          : "border-slate-200 bg-white text-slate-700"
                      }`}
                    >
                      <span className="font-semibold">{opt.optionKey}.</span>
                      <span className="break-words">
                        {opt.text || "(empty)"}
                      </span>
                      {opt.isCorrect && (
                        <CheckCircle2 className="ml-auto h-3.5 w-3.5 text-blue-600 shrink-0" />
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {mode === "edit" && question && (
            <div className="rounded-card border border-border bg-white p-5 space-y-2 text-xs text-slate-600">
              <h3 className="text-sm font-semibold text-slate-900">Metadata</h3>
              <div>Created by: {question.createdByLabel}</div>
              <div>Updated by: {question.updatedByLabel}</div>
              <div>
                Last updated:{" "}
                {question.updatedAt
                  ? new Date(question.updatedAt).toLocaleString()
                  : "Never"}
              </div>
            </div>
          )}

          {permissions.viewAudit && auditEntries.length > 0 && (
            <div className="rounded-card border border-border bg-white p-5 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Activity</h3>
                {initialQuestion?.id && (
                  <Link
                    href={`/admin/audit?entityType=QUESTION&entityId=${encodeURIComponent(initialQuestion.id)}`}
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
        </div>
      </div>

      <ConfirmDialog
        open={confirmAction !== null}
        title={
          confirmAction === "PUBLISH"
            ? "Publish MCQ question?"
            : confirmAction === "UNPUBLISH"
              ? "Send question back to Draft?"
              : confirmAction === "ARCHIVE"
                ? "Archive question?"
                : confirmAction === "RESTORE"
                  ? "Restore question to Draft?"
                  : "Delete question?"
        }
        description={
          confirmAction === "PUBLISH"
            ? "This makes the question eligible for candidate assessments."
            : confirmAction === "DELETE"
              ? "This permanently removes the never-published draft question."
              : "Existing assessment snapshots and results are never changed."
        }
        confirmLabel={confirmAction === "DELETE" ? "Delete" : "Confirm"}
        destructive={confirmAction === "ARCHIVE" || confirmAction === "DELETE"}
        loading={actionBusy}
        onConfirm={handleConfirmAction}
        onCancel={() => setConfirmAction(null)}
      >
        <div className="space-y-3 text-xs text-slate-700">
          {impact && (
            <div className="space-y-1.5 rounded bg-slate-50 p-3">
              <div>Assessments referencing this question: {impact.assessmentsCount}</div>
              <div>User question history rows: {impact.userHistoryCount}</div>
              {impact.areaPoolImpact.map((a) => (
                <div key={`${a.areaId}-${a.difficulty}`}>
                  Area {a.areaName} ({a.difficulty}): {a.before} -&gt; {a.after} eligible
                </div>
              ))}
              {impact.skillPoolImpact.map((s) => (
                <div key={s.skillId}>
                  Skill {s.skillName}: {s.before} -&gt; {s.after} Live
                </div>
              ))}
            </div>
          )}

          {confirmAction === "PUBLISH" && question?.origin === "AI" && (
            <label className="flex items-start gap-2 rounded border border-blue-200 bg-surface p-2.5 text-slate-800">
              <input
                type="checkbox"
                checked={confirmReviewed}
                onChange={(e) => setConfirmReviewed(e.target.checked)}
              />
              <span>
                I have reviewed this AI-assisted question&apos;s wording, options,
                and answer key.
              </span>
            </label>
          )}
        </div>
      </ConfirmDialog>
    </div>
  );
}
