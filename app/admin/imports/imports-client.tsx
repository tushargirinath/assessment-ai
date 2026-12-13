"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  RotateCcw,
  Upload,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/admin/PageHeader";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { useToast } from "@/components/admin/Toast";
import type {
  CatalogMappingChoice,
  ImportCommitResultDTO,
  ImportJobDetailDTO,
  ImportJobListItemDTO,
  ImportKind,
  ImportRowStatus,
  ImportUndoResultDTO,
  ImportValidationSummaryDTO,
  SkillMappingChoice,
  UnresolvedTagItemDTO,
} from "@/lib/admin/dto/imports";
import { IMPORT_COLUMN_SPECS } from "@/lib/admin/imports/columns";

export interface ImportsClientProps {
  initialKind: ImportKind;
  initialJobTitleId?: string;
  jobTitles: Array<{ id: string; name: string }>;
  allSkills: Array<{ id: string; name: string }>;
  allAreas: Array<{ id: string; name: string }>;
  initialAiBudget: {
    usedToday: number;
    dailyLimit: number;
    remainingToday: number;
    resetAt: string;
  };
  initialHistory: ImportJobListItemDTO[];
  currentUserId: string;
  canEditAny: boolean;
}

const KIND_LABELS: Record<ImportKind, string> = {
  MCQ: "MCQ questions",
  CODING: "Coding questions",
  QUESTIONS: "Questions (MCQ and coding in one sheet)",
  JOB_DESCRIPTION: "Job descriptions",
};

export function ImportsClient({
  initialKind,
  initialJobTitleId,
  jobTitles,
  allSkills,
  allAreas,
  initialAiBudget,
  initialHistory,
  currentUserId,
  canEditAny,
}: ImportsClientProps) {
  const router = useRouter();
  const { toast } = useToast();

  const [kind, setKind] = React.useState<ImportKind>(initialKind);
  const [defaultJobTitleId, setDefaultJobTitleId] = React.useState(
    initialJobTitleId ?? ""
  );
  const [file, setFile] = React.useState<File | null>(null);
  const [dragActive, setDragActive] = React.useState(false);

  const [skipDuplicates, setSkipDuplicates] = React.useState(true);
  const [createMissingSkills, setCreateMissingSkills] = React.useState(false);
  const [useAiForUnmatched, setUseAiForUnmatched] = React.useState(false);
  const [shuffleOptions, setShuffleOptions] = React.useState(false);

  const [skillMappings, setSkillMappings] = React.useState<
    Record<string, SkillMappingChoice>
  >({});
  const [areaMappings, setAreaMappings] = React.useState<
    Record<string, CatalogMappingChoice>
  >({});
  const [jobTitleMappings, setJobTitleMappings] = React.useState<
    Record<string, CatalogMappingChoice>
  >({});

  const [validating, setValidating] = React.useState(false);
  const [validation, setValidation] =
    React.useState<ImportValidationSummaryDTO | null>(null);
  const [rowFilter, setRowFilter] = React.useState<"ALL" | ImportRowStatus>(
    "ALL"
  );

  const [confirmCommitOpen, setConfirmCommitOpen] = React.useState(false);
  const [requiresImportAgain, setRequiresImportAgain] = React.useState(false);
  const [committing, setCommitting] = React.useState(false);
  const [commitResult, setCommitResult] =
    React.useState<ImportCommitResultDTO | null>(null);

  const [history, setHistory] = React.useState<ImportJobListItemDTO[]>(
    initialHistory
  );
  const [undoTargetId, setUndoTargetId] = React.useState<string | null>(null);
  const [undoing, setUndoing] = React.useState(false);
  const [deleteTargetId, setDeleteTargetId] = React.useState<string | null>(
    null
  );
  const [deleting, setDeleting] = React.useState(false);
  const [undoResult, setUndoResult] =
    React.useState<ImportUndoResultDTO | null>(null);
  const [detailJob, setDetailJob] = React.useState<ImportJobDetailDTO | null>(
    null
  );

  async function refreshHistory() {
    const res = await fetch("/api/admin/imports");
    if (res.ok) {
      const json = await res.json();
      setHistory(json.items ?? []);
    }
  }

  function buildOptionsJson(overrides?: {
    skillMappings?: Record<string, SkillMappingChoice>;
    areaMappings?: Record<string, CatalogMappingChoice>;
    jobTitleMappings?: Record<string, CatalogMappingChoice>;
  }) {
    return JSON.stringify({
      skipDuplicates,
      createMissingSkills,
      useAiForUnmatched: kind === "JOB_DESCRIPTION" ? useAiForUnmatched : false,
      defaultJobTitleId: defaultJobTitleId || undefined,
      shuffleOptions,
      skillMappings: overrides?.skillMappings ?? skillMappings,
      areaMappings: overrides?.areaMappings ?? areaMappings,
      jobTitleMappings: overrides?.jobTitleMappings ?? jobTitleMappings,
    });
  }

  async function runValidate(overrides?: {
    skillMappings?: Record<string, SkillMappingChoice>;
    areaMappings?: Record<string, CatalogMappingChoice>;
    jobTitleMappings?: Record<string, CatalogMappingChoice>;
  }) {
    if (!file) {
      toast({ title: "Select a .csv or .xlsx file first", variant: "error" });
      return;
    }
    setValidating(true);
    setCommitResult(null);
    setUndoResult(null);
    setRequiresImportAgain(false);
    try {
      const fd = new FormData();
      fd.append("kind", kind);
      fd.append("file", file);
      fd.append("options", buildOptionsJson(overrides));
      if (overrides && validation?.jobId) {
        fd.append("revalidationJobId", validation.jobId);
      }

      const res = await fetch("/api/admin/imports/validate", {
        method: "POST",
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) {
        toast({
          title: "Validation failed",
          description: json.error || "Could not validate file.",
          variant: "error",
        });
        return;
      }
      setValidation(json);
      if (!overrides) {
        toast({
          title:
            json.missingRequiredColumns?.length > 0
              ? "Missing required columns"
              : "Validation complete",
          description:
            json.missingRequiredColumns?.length > 0
              ? "No rows were checked."
              : `${json.validRows} valid row(s), ${json.errorRows} error(s).`,
          variant:
            json.missingRequiredColumns?.length > 0 || json.errorRows > 0
              ? "info"
              : "success",
        });
      }
    } catch {
      toast({ title: "Network error during validation", variant: "error" });
    } finally {
      setValidating(false);
    }
  }

  async function handleCommit(importAgain = false) {
    if (!validation || !file) return;
    setCommitting(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("options", buildOptionsJson());
      if (importAgain) fd.append("importAgain", "true");

      const res = await fetch(`/api/admin/imports/${validation.jobId}/commit`, {
        method: "POST",
        body: fd,
      });
      const json = await res.json();
      if (res.status === 409 && json.requiresImportAgain) {
        setRequiresImportAgain(true);
        toast({
          title: "File already imported",
          description: "Confirm 'Import again' to create another batch.",
          variant: "info",
        });
        return;
      }
      if (!res.ok) {
        toast({
          title: "Import failed",
          description: json.error || "No rows were created.",
          variant: "error",
        });
        return;
      }
      setConfirmCommitOpen(false);
      setRequiresImportAgain(false);
      setCommitResult(json);
      toast({
        title: "Import complete",
        description: `Created ${json.createdCount} draft(s).`,
        variant: "success",
      });
      await refreshHistory();
      router.refresh();
    } catch {
      toast({ title: "Network error during commit", variant: "error" });
    } finally {
      setCommitting(false);
    }
  }

  async function handleUndo() {
    if (!undoTargetId) return;
    setUndoing(true);
    try {
      const res = await fetch(`/api/admin/imports/${undoTargetId}/undo`, {
        method: "POST",
      });
      const json = await res.json();
      if (!res.ok) {
        toast({
          title: "Undo failed",
          description: json.error || "Could not undo import.",
          variant: "error",
        });
        return;
      }
      setUndoResult(json);
      setUndoTargetId(null);
      toast({
        title: "Import undone",
        description: `Deleted ${json.deletedRowsCount} draft row(s) and ${json.deletedSkillsCount} draft skill(s).`,
        variant: "success",
      });
      await refreshHistory();
      router.refresh();
    } catch {
      toast({ title: "Network error during undo", variant: "error" });
    } finally {
      setUndoing(false);
    }
  }

  async function openJobDetail(jobId: string) {
    const res = await fetch(`/api/admin/imports/${jobId}`);
    if (res.ok) {
      const json = await res.json();
      setDetailJob(json.job);
    }
  }

  async function handleDeleteJob() {
    if (!deleteTargetId) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/admin/imports/${deleteTargetId}`, {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) {
        toast({
          title: "Delete failed",
          description: json.error || "Could not delete import job.",
          variant: "error",
        });
        return;
      }
      if (detailJob?.id === deleteTargetId) setDetailJob(null);
      setDeleteTargetId(null);
      toast({ title: "Import job deleted", variant: "success" });
      await refreshHistory();
      router.refresh();
    } catch {
      toast({ title: "Network error during delete", variant: "error" });
    } finally {
      setDeleting(false);
    }
  }

  const filteredRows =
    validation?.rows.filter((r) =>
      rowFilter === "ALL" ? true : r.status === rowFilter
    ) ?? [];

  const specs = IMPORT_COLUMN_SPECS[kind];
  const hasFileLevelError = Boolean(
    validation && validation.missingRequiredColumns.length > 0
  );
  const unresolvedCount =
    (validation?.unresolvedNames?.skills.length ?? 0) +
    (validation?.unresolvedNames?.areas.length ?? 0) +
    (validation?.unresolvedNames?.jobTitles.length ?? 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bulk import"
        description="Validate, preview, and import MCQ questions, coding questions, or job descriptions as drafts."
      />

      {/* Step 1: Choose kind & download templates */}
      <div className="rounded-card border border-border bg-white p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-slate-900">
            1. Choose what to import
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={`/api/admin/imports/templates/${kind}?format=csv`}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" />
              CSV template
            </a>
            <a
              href={`/api/admin/imports/templates/${kind}?format=xlsx`}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Excel template (.xlsx)
            </a>
            <a
              href={`/api/admin/imports/templates/QUESTIONS?format=xlsx&variant=team`}
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Team format (.xlsx)
            </a>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
          {(["MCQ", "CODING", "QUESTIONS", "JOB_DESCRIPTION"] as ImportKind[]).map(
            (k) => (
              <button
                key={k}
                type="button"
                onClick={() => {
                  setKind(k);
                  setValidation(null);
                  setCommitResult(null);
                  setSkillMappings({});
                  setAreaMappings({});
                  setJobTitleMappings({});
                }}
                className={`rounded-md border p-4 text-left transition ${
                  kind === k
                    ? "border-blue-600 bg-blue-50/60"
                    : "border-border hover:bg-slate-50"
                }`}
              >
                <div className="text-sm font-semibold text-slate-900">
                  {KIND_LABELS[k]}
                </div>
                <div className="mt-1 text-xs text-slate-600">
                  {k === "CODING"
                    ? "Up to 200 rows"
                    : k === "QUESTIONS"
                      ? "Up to 500 rows (max 200 coding)"
                      : "Up to 500 rows"}
                </div>
              </button>
            )
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 pt-2">
          <div>
            <label className="text-xs font-medium text-slate-700">
              Default job title (optional; used when job_title / job_titles cell is blank)
            </label>
            <select
              value={defaultJobTitleId}
              onChange={(e) => setDefaultJobTitleId(e.target.value)}
              className="mt-1 w-full rounded-md border border-border bg-white px-3 py-2 text-sm"
            >
              <option value="">None</option>
              {jobTitles.map((jt) => (
                <option key={jt.id} value={jt.id}>
                  {jt.name}
                </option>
              ))}
            </select>
          </div>
          <div className="rounded-md bg-slate-50 p-3 text-xs text-slate-600">
            <strong>Required columns:</strong>{" "}
            {specs
              .filter((s) => s.required)
              .map((s) => s.teamHeader ?? s.key)
              .join(", ")}
            . Every imported row starts as Draft.
          </div>
        </div>
      </div>

      {/* Step 2: Upload & Options */}
      <div className="rounded-card border border-border bg-white p-6 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">
          2. Upload file and validate
        </h2>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const dropped = e.dataTransfer.files?.[0];
            if (dropped) {
              setFile(dropped);
              setValidation(null);
            }
          }}
          className={`flex flex-col items-center justify-center rounded-md border-2 border-dashed p-6 text-center transition ${
            dragActive
              ? "border-blue-600 bg-blue-50"
              : "border-slate-300 bg-slate-50/50"
          }`}
        >
          <Upload className="h-6 w-6 text-slate-400" />
          <p className="mt-2 text-sm text-slate-700">
            Drag and drop a <code>.csv</code> or <code>.xlsx</code> file (max 2 MB)
          </p>
          <label className="mt-3 cursor-pointer rounded-md border border-border bg-white px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50">
            Choose file
            <input
              type="file"
              accept=".csv,.xlsx"
              className="hidden"
              onChange={(e) => {
                const chosen = e.target.files?.[0] ?? null;
                setFile(chosen);
                setValidation(null);
                setSkillMappings({});
                setAreaMappings({});
                setJobTitleMappings({});
              }}
            />
          </label>
          {file && (
            <p className="mt-2 text-xs font-medium text-slate-800">
              Selected: {file.name} ({Math.max(1, Math.round(file.size / 1024))} KB)
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-6 text-sm text-slate-700">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={skipDuplicates}
              onChange={(e) => setSkipDuplicates(e.target.checked)}
            />
            <span>Skip duplicates</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={createMissingSkills}
              onChange={(e) => setCreateMissingSkills(e.target.checked)}
            />
            <span>Create missing skills as drafts</span>
          </label>
          {(kind === "MCQ" || kind === "QUESTIONS") && (
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={shuffleOptions}
                onChange={(e) => setShuffleOptions(e.target.checked)}
              />
              <span>Shuffle option order (at commit)</span>
            </label>
          )}
          {kind === "JOB_DESCRIPTION" && (
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={useAiForUnmatched}
                onChange={(e) => setUseAiForUnmatched(e.target.checked)}
              />
              <span>
                Also use AI for rows without matches (max 25 rows;{" "}
                {initialAiBudget.remainingToday}/{initialAiBudget.dailyLimit} admin AI left)
              </span>
            </label>
          )}
        </div>

        <div className="flex justify-end">
          <Button onClick={() => runValidate()} disabled={!file || validating}>
            {validating ? "Validating..." : "Validate"}
          </Button>
        </div>
      </div>

      {/* Step 3: File-level error OR Preview & Commit */}
      {validation && !commitResult && hasFileLevelError && (
        <div className="rounded-card border border-red-200 bg-red-50 p-6 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-red-900">
              No rows were checked
            </h2>
            <Button size="sm" variant="secondary" disabled>
              <Download className="mr-1.5 h-3.5 w-3.5" />
              Download error report
            </Button>
          </div>
          <p className="text-sm text-red-800">
            Missing required columns:{" "}
            <strong>{validation.missingRequiredColumns.join(", ")}</strong>
          </p>
          <div className="text-xs text-red-800 space-y-1">
            <div>
              <strong>Columns found in file:</strong>{" "}
              {validation.foundColumns?.join(", ") || "None"}
            </div>
            <div>
              <strong>Required columns for {KIND_LABELS[kind]}:</strong>{" "}
              {validation.requiredColumns?.join(", ")}
            </div>
            {validation.suggestedTemplate === "team" && (
              <div className="pt-1 font-medium">
                Your headers look like the Team format (Kind, Question, OptionA..D, SkillTags). Try switching to{" "}
                <button
                  type="button"
                  onClick={() => {
                    setKind("QUESTIONS");
                    setValidation(null);
                  }}
                  className="underline text-blue-700"
                >
                  Questions (MCQ and coding in one sheet)
                </button>{" "}
                or download the Team format template above.
              </div>
            )}
          </div>
        </div>
      )}

      {validation && !commitResult && !hasFileLevelError && (
        <div className="rounded-card border border-border bg-white p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-slate-900">
              3. Validation preview
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href={`/api/admin/imports/${validation.jobId}/errors.csv`}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5" />
                Download error report
              </a>
              <Button
                disabled={validation.validRows === 0 || committing}
                onClick={() => setConfirmCommitOpen(true)}
              >
                Import {validation.validRows} rows as drafts
              </Button>
            </div>
          </div>

          {validation.unknownColumns.length > 0 && (
            <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
              Unknown columns ignored: {validation.unknownColumns.join(", ")}
            </div>
          )}

          {validation.answerBalance && (
            <div
              className={`rounded-md border p-4 text-xs space-y-2 ${
                validation.answerBalance.warnings.length > 0
                  ? "border-amber-200 bg-amber-50 text-amber-900"
                  : "border-slate-200 bg-slate-50 text-slate-700"
              }`}
            >
              <div className="font-semibold">
                MCQ answer distribution ({validation.answerBalance.mcqCount} rows):{" "}
                A: {Math.round(validation.answerBalance.shares.A * 100)}% ·{" "}
                B: {Math.round(validation.answerBalance.shares.B * 100)}% ·{" "}
                C: {Math.round(validation.answerBalance.shares.C * 100)}% ·{" "}
                D: {Math.round(validation.answerBalance.shares.D * 100)}%
              </div>
              {validation.answerBalance.warnings.map((w, i) => (
                <div key={i}>{w}</div>
              ))}
              {validation.answerBalance.recommendShuffle && !shuffleOptions && (
                <label className="flex items-center gap-2 font-medium cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={shuffleOptions}
                    onChange={(e) => setShuffleOptions(e.target.checked)}
                  />
                  <span>
                    Recommended: Shuffle option order on commit so correct letters A–D are balanced (option order in the preview will change when imported).
                  </span>
                </label>
              )}
              {shuffleOptions && (
                <div className="text-blue-800 font-medium">
                  Option order A–D will be cryptographically shuffled at commit time while keeping the correct answer text intact.
                </div>
              )}
            </div>
          )}

          {/* Resolve names panel */}
          {unresolvedCount > 0 && (
            <div className="rounded-md border border-blue-200 bg-blue-50/40 p-4 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Resolve unknown names ({unresolvedCount})
              </h3>
              <p className="text-xs text-slate-600">
                Choose how to handle unknown tags for this import. Preview updates immediately.
              </p>

              {(
                [
                  {
                    label: "Skills",
                    items: validation.unresolvedNames?.skills ?? [],
                    allItems: allSkills,
                    allowCreate: true,
                    kindKey: "skills" as const,
                  },
                  {
                    label: "Areas",
                    items: validation.unresolvedNames?.areas ?? [],
                    allItems: allAreas,
                    allowCreate: false,
                    kindKey: "areas" as const,
                  },
                  {
                    label: "Job titles",
                    items: validation.unresolvedNames?.jobTitles ?? [],
                    allItems: jobTitles,
                    allowCreate: false,
                    kindKey: "jobTitles" as const,
                  },
                ] as const
              ).map(
                (group) =>
                  group.items.length > 0 && (
                    <div key={group.kindKey} className="space-y-2">
                      <div className="text-xs font-semibold text-slate-700">
                        {group.label}
                      </div>
                      {group.items.map((item: UnresolvedTagItemDTO) => {
                        const applyChoice = (val: string) => {
                          if (!val) return;
                          if (group.kindKey === "skills") {
                            const next = { ...skillMappings };
                            if (val === "__CREATE__") {
                              next[item.rawName] = { action: "CREATE" };
                            } else if (val === "__IGNORE__") {
                              next[item.rawName] = { action: "IGNORE" };
                            } else {
                              next[item.rawName] = {
                                action: "MAP",
                                targetId: val,
                              };
                            }
                            setSkillMappings(next);
                            void runValidate({ skillMappings: next });
                          } else if (group.kindKey === "areas") {
                            const next = { ...areaMappings };
                            next[item.rawName] =
                              val === "__IGNORE__"
                                ? { action: "IGNORE" }
                                : { action: "MAP", targetId: val };
                            setAreaMappings(next);
                            void runValidate({ areaMappings: next });
                          } else {
                            const next = { ...jobTitleMappings };
                            next[item.rawName] =
                              val === "__IGNORE__"
                                ? { action: "IGNORE" }
                                : { action: "MAP", targetId: val };
                            setJobTitleMappings(next);
                            void runValidate({ jobTitleMappings: next });
                          }
                        };
                        const topMatch = item.suggestions[0];
                        return (
                          <div
                            key={item.rawName}
                            className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-white p-2.5 text-xs"
                          >
                            <div>
                              <strong>{item.rawName}</strong>{" "}
                              <span className="text-slate-500">
                                ({item.rowCount} row(s))
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              {topMatch && (
                                <Button
                                  type="button"
                                  size="sm"
                                  disabled={validating}
                                  onClick={() => applyChoice(topMatch.id)}
                                >
                                  Map to {topMatch.name}
                                </Button>
                              )}
                              {group.allowCreate && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  disabled={validating}
                                  onClick={() => applyChoice("__CREATE__")}
                                >
                                  Create draft skill
                                </Button>
                              )}
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                disabled={validating}
                                onClick={() => applyChoice("__IGNORE__")}
                              >
                                Ignore tag
                              </Button>
                              <select
                                aria-label={`Resolve ${item.rawName}`}
                                defaultValue=""
                                disabled={validating}
                                onChange={(e) => applyChoice(e.target.value)}
                                className="rounded border border-border bg-white px-2 py-1 text-xs"
                              >
                                <option value="">More options...</option>
                                {item.suggestions.length > 0 && (
                                  <optgroup label="Closest matches">
                                    {item.suggestions.map((s) => (
                                      <option key={s.id} value={s.id}>
                                        Map to: {s.name} ({Math.round(s.score * 100)}%)
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                                <optgroup label="All existing">
                                  {group.allItems.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      Map to: {c.name}
                                    </option>
                                  ))}
                                </optgroup>
                                {group.allowCreate && (
                                  <option value="__CREATE__">
                                    Create as draft skill
                                  </option>
                                )}
                                <option value="__IGNORE__">Ignore this tag</option>
                              </select>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-6 text-xs">
            <div className="rounded border border-border p-3">
              <div className="text-slate-500">Total rows</div>
              <div className="text-lg font-semibold">{validation.totalRows}</div>
            </div>
            <div className="rounded border border-border p-3">
              <div className="text-slate-500">Valid</div>
              <div className="text-lg font-semibold text-emerald-700">
                {validation.validRows}
              </div>
            </div>
            <div className="rounded border border-border p-3">
              <div className="text-slate-500">Warnings</div>
              <div className="text-lg font-semibold text-amber-700">
                {validation.warningRows}
              </div>
            </div>
            <div className="rounded border border-border p-3">
              <div className="text-slate-500">Errors</div>
              <div className="text-lg font-semibold text-red-700">
                {validation.errorRows}
              </div>
            </div>
            <div className="rounded border border-border p-3">
              <div className="text-slate-500">Skipped dups</div>
              <div className="text-lg font-semibold">
                {validation.skippedDuplicates}
              </div>
            </div>
            <div className="rounded border border-border p-3">
              <div className="text-slate-500">New skills</div>
              <div className="text-lg font-semibold text-blue-700">
                {validation.skillsToCreate.length}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            {(["ALL", "ERROR", "WARNING", "VALID", "SKIPPED"] as const).map(
              (f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setRowFilter(f)}
                  className={`rounded-full px-3 py-1 font-medium ${
                    rowFilter === f
                      ? "bg-blue-600 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                  }`}
                >
                  {f}
                </button>
              )
            )}
          </div>

          <div className="overflow-x-auto rounded border border-border">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-3 py-2">Row</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Preview</th>
                  <th className="px-3 py-2">Skills</th>
                  <th className="px-3 py-2">Messages</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredRows.map((r) => (
                  <tr key={r.rowNumber}>
                    <td className="px-3 py-2 font-mono">{r.rowNumber}</td>
                    <td className="px-3 py-2">
                      <span className="inline-flex items-center gap-1 font-medium">
                        {r.status === "ERROR" ? (
                          <XCircle className="h-3.5 w-3.5 text-red-600" />
                        ) : r.status === "WARNING" ? (
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                        ) : (
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                        )}
                        {r.status}
                      </span>
                    </td>
                    <td className="px-3 py-2 max-w-xs break-words">
                      {Object.values(r.preview).filter(Boolean).join(" · ")}
                    </td>
                    <td className="px-3 py-2">
                      {r.resolvedSkills.join(", ") || "—"}
                    </td>
                    <td className="px-3 py-2 space-y-1">
                      {r.errors.map((e, i) => (
                        <div key={i} className="text-red-700">
                          {e}
                        </div>
                      ))}
                      {r.warnings.map((w, i) => (
                        <div key={i} className="text-amber-700">
                          {w}
                        </div>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Result screen */}
      {commitResult && (
        <div className="rounded-card border border-emerald-200 bg-emerald-50/50 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold text-emerald-900">
              Import committed
            </h2>
            <div className="flex items-center gap-2">
              <Link href={commitResult.filterUrl}>
                <Button size="sm">View imported items</Button>
              </Link>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setUndoTargetId(commitResult.jobId)}
              >
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                Undo this import
              </Button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-6 text-xs">
            <div>Created: <strong>{commitResult.createdCount}</strong></div>
            <div>Skipped: <strong>{commitResult.skippedCount}</strong></div>
            <div>Changed since preview: <strong>{commitResult.changedSincePreviewCount}</strong></div>
            <div>Skills created: <strong>{commitResult.skillsCreatedCount}</strong></div>
            <div>AI matched JDs: <strong>{commitResult.aiMatchedRowsCount}</strong></div>
            <div>Options shuffled: <strong>{commitResult.shuffledOptions ? "Yes" : "No"}</strong></div>
          </div>
        </div>
      )}

      {undoResult && (
        <div className="rounded-card border border-border bg-white p-4 text-xs text-slate-700 space-y-1">
          <div>
            <strong>Undo complete:</strong> Deleted {undoResult.deletedRowsCount}{" "}
            row(s) and {undoResult.deletedSkillsCount} draft skill(s).
          </div>
          {undoResult.keptRows.length > 0 && (
            <div>
              Kept {undoResult.keptRows.length} row(s) that were published, edited, or referenced.
            </div>
          )}
        </div>
      )}

      {/* Import History */}
      <div className="rounded-card border border-border bg-white p-6 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">
          Import history
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-slate-50 text-slate-500">
              <tr>
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Kind</th>
                <th className="px-3 py-2">File</th>
                <th className="px-3 py-2">Rows</th>
                <th className="px-3 py-2">Created</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Admin</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-3 py-6 text-center text-slate-500">
                    No import jobs yet.
                  </td>
                </tr>
              ) : (
                history.map((h) => (
                  <tr key={h.id}>
                    <td className="px-3 py-2" suppressHydrationWarning>
                      {new Date(h.createdAt).toLocaleString()}
                    </td>
                    <td className="px-3 py-2">{h.kind}</td>
                    <td className="px-3 py-2">{h.fileName}</td>
                    <td className="px-3 py-2">{h.totalRows}</td>
                    <td className="px-3 py-2">{h.createdCount}</td>
                    <td className="px-3 py-2 font-medium">{h.status}</td>
                    <td className="px-3 py-2">{h.adminLabel}</td>
                    <td className="px-3 py-2 text-right space-x-2">
                      <button
                        type="button"
                        onClick={() => openJobDetail(h.id)}
                        className="text-blue-700 hover:underline"
                      >
                        Details
                      </button>
                      {h.status === "COMMITTED" &&
                        (canEditAny || h.adminUserId === currentUserId) && (
                          <button
                            type="button"
                            onClick={() => setUndoTargetId(h.id)}
                            className="text-red-600 hover:underline"
                          >
                            Undo
                          </button>
                        )}
                      {h.status !== "COMMITTED" &&
                        (canEditAny || h.adminUserId === currentUserId) && (
                          <button
                            type="button"
                            onClick={() => setDeleteTargetId(h.id)}
                            className="text-red-600 hover:underline"
                          >
                            Delete
                          </button>
                        )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {detailJob && (
        <div className="rounded-card border border-border bg-white p-5 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-slate-900">
              Job {detailJob.id} ({detailJob.fileName})
            </h3>
            <button
              type="button"
              onClick={() => setDetailJob(null)}
              className="text-slate-500 hover:text-slate-800"
            >
              Close
            </button>
          </div>
          <div>Status: {detailJob.status} · Created: {detailJob.createdCount}</div>
          {detailJob.summary?.errorMessage && (
            <div className="text-red-700">{detailJob.summary.errorMessage}</div>
          )}
        </div>
      )}

      <ConfirmDialog
        open={confirmCommitOpen}
        title={
          requiresImportAgain
            ? "Import this file again?"
            : `Import ${validation?.validRows ?? 0} rows as drafts?`
        }
        description={
          requiresImportAgain
            ? "This exact file was already imported earlier. Confirming will create a second draft batch."
            : "All imported items are saved as Draft with origin Imported. Nothing goes Live until reviewed and published."
        }
        confirmLabel={requiresImportAgain ? "Import again" : "Import as drafts"}
        loading={committing}
        onConfirm={() => handleCommit(requiresImportAgain)}
        onCancel={() => {
          setConfirmCommitOpen(false);
          setRequiresImportAgain(false);
        }}
      />

      <ConfirmDialog
        open={undoTargetId !== null}
        title="Undo this import?"
        description="Deletes imported items that are still Draft, unedited, and unreferenced. Published, edited, or referenced items are kept."
        confirmLabel="Undo import"
        destructive
        loading={undoing}
        onConfirm={handleUndo}
        onCancel={() => setUndoTargetId(null)}
      />

      <ConfirmDialog
        open={deleteTargetId !== null}
        title="Delete this import record?"
        description="Removes this non-committed import job from import history."
        confirmLabel="Delete"
        destructive
        loading={deleting}
        onConfirm={handleDeleteJob}
        onCancel={() => setDeleteTargetId(null)}
      />
    </div>
  );
}
