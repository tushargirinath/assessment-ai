"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  FileSpreadsheet,
  Rocket,
  RotateCcw,
  Trash2,
  Upload,
} from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { InlineAlert } from "@/components/admin/InlineAlert";
import { SideDrawer } from "@/components/admin/SideDrawer";
import { useToast } from "@/components/admin/Toast";
import { Button } from "@/components/ui/button";
import type {
  ImportJobListItemDTO,
  ImportPublishPreviewDTO,
  ImportUndoResultDTO,
} from "@/lib/admin/dto/imports";
import type { SaveAsMode, ShuffleMode } from "@/lib/admin/imports/quick";
import type {
  QuickImportMappingNote,
  QuickImportResultDTO,
  SpotCheckQuestionDTO,
} from "@/lib/admin/services/quickImport";

const REMEMBERED_CATEGORY_KEY = "assessment-ai:quick-import-category-id";

interface ImportsClientProps {
  initialJobTitleId?: string;
  jobTitles: Array<{ id: string; name: string }>;
  categories: Array<{ id: string; name: string; kind: string }>;
  initialHistory: ImportJobListItemDTO[];
  currentUserId: string;
  canEditAny: boolean;
  canPublish: boolean;
}

function formatUtcTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().replace("T", " ").slice(0, 16)} UTC`;
}

function downloadBase64Xlsx(base64: string, fileName: string) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const blob = new Blob([bytes], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function ImportsClient({
  initialJobTitleId,
  jobTitles,
  categories,
  initialHistory,
  currentUserId,
  canEditAny,
  canPublish,
}: ImportsClientProps) {
  const { toast } = useToast();
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  const [saveAsMode, setSaveAsMode] = React.useState<SaveAsMode>(
    canPublish ? "FOLLOW_FILE" : "ALWAYS_DRAFT"
  );
  const [advancedOpen, setAdvancedOpen] = React.useState(Boolean(initialJobTitleId));
  const [defaultJobTitleId, setDefaultJobTitleId] = React.useState(
    initialJobTitleId ?? ""
  );
  const [skipDuplicates, setSkipDuplicates] = React.useState(true);
  const [shuffleMode, setShuffleMode] = React.useState<ShuffleMode>("AUTO");
  const [linkSkillsToJobTitles, setLinkSkillsToJobTitles] = React.useState(true);
  const [forcePublishNewJobTitles, setForcePublishNewJobTitles] =
    React.useState(false);

  const [moreTemplatesOpen, setMoreTemplatesOpen] = React.useState(false);
  const [dragActive, setDragActive] = React.useState(false);
  const [pendingFile, setPendingFile] = React.useState<File | null>(null);
  const [importing, setImporting] = React.useState(false);
  const [progressLabel, setProgressLabel] = React.useState<string>("");
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const [result, setResult] = React.useState<QuickImportResultDTO | null>(null);
  const [duplicateInfo, setDuplicateInfo] =
    React.useState<QuickImportResultDTO | null>(null);

  const [categoryPrompt, setCategoryPrompt] = React.useState<{
    file: File;
    areaNames: string[];
    options: Array<{ id: string; name: string; kind: string }>;
  } | null>(null);
  const [chosenCategoryId, setChosenCategoryId] = React.useState("");
  const [rememberCategory, setRememberCategory] = React.useState(true);

  const [spotCheckOpen, setSpotCheckOpen] = React.useState(false);
  const [spotCheckItems, setSpotCheckItems] = React.useState<
    SpotCheckQuestionDTO[]
  >([]);
  const [spotCheckLoading, setSpotCheckLoading] = React.useState(false);

  const [history, setHistory] =
    React.useState<ImportJobListItemDTO[]>(initialHistory);
  const [undoTargetId, setUndoTargetId] = React.useState<string | null>(null);
  const [undoing, setUndoing] = React.useState(false);
  const [undoResult, setUndoResult] =
    React.useState<ImportUndoResultDTO | null>(null);
  const [deleteTargetId, setDeleteTargetId] = React.useState<string | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  const [publishJobId, setPublishJobId] = React.useState<string | null>(null);
  const [publishPreview, setPublishPreview] =
    React.useState<ImportPublishPreviewDTO | null>(null);
  const [publishForceText, setPublishForceText] = React.useState("");
  const [publishing, setPublishing] = React.useState(false);

  async function refreshHistory() {
    try {
      const res = await fetch("/api/admin/imports");
      if (res.ok) {
        const json = await res.json();
        setHistory(json.items ?? []);
      }
    } catch {
      // ignore transient error
    }
  }

  async function runQuickImport(
    file: File,
    overrides?: { defaultCategoryId?: string; importAgain?: boolean }
  ) {
    setPendingFile(file);
    setErrorMessage(null);
    setDuplicateInfo(null);
    setUndoResult(null);
    setImporting(true);
    setProgressLabel("Reading file...");

    let rememberedCat: string | undefined;
    if (!overrides?.defaultCategoryId && typeof window !== "undefined") {
      const saved = window.localStorage.getItem(REMEMBERED_CATEGORY_KEY);
      if (saved && categories.some((c) => c.id === saved)) {
        rememberedCat = saved;
      }
    }

    const t1 = window.setTimeout(() => setProgressLabel("Matching names..."), 350);
    const t2 = window.setTimeout(() => setProgressLabel("Importing..."), 900);

    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append(
        "options",
        JSON.stringify({
          saveAsMode: canPublish ? saveAsMode : "ALWAYS_DRAFT",
          defaultJobTitleId: defaultJobTitleId || undefined,
          defaultCategoryId: overrides?.defaultCategoryId ?? rememberedCat,
          skipDuplicates,
          shuffleMode,
          linkSkillsToJobTitles,
          forcePublishNewJobTitles,
          importAgain: overrides?.importAgain ?? false,
        })
      );

      const res = await fetch("/api/admin/imports/quick", {
        method: "POST",
        body: fd,
      });
      const json = (await res.json()) as QuickImportResultDTO & { error?: string };
      if (!res.ok) {
        setErrorMessage(
          json.error ||
            "Could not read that file. Download the sample Excel to check the format."
        );
        return;
      }

      if (json.status === "NEEDS_CATEGORY") {
        setCategoryPrompt({
          file,
          areaNames: json.areaNamesNeedingCategory ?? [],
          options: json.categories ?? categories,
        });
        setChosenCategoryId(
          (json.categories ?? categories)[0]?.id ?? ""
        );
        return;
      }

      if (json.status === "DUPLICATE_FILE") {
        setDuplicateInfo(json);
        return;
      }

      setCategoryPrompt(null);
      setResult(json);
      toast({ title: "Import complete" });
      void refreshHistory();
    } catch {
      setErrorMessage("Network error while importing. Please try again.");
    } finally {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      setImporting(false);
      setProgressLabel("");
    }
  }

  async function openSpotCheck(jobId: string) {
    setSpotCheckOpen(true);
    setSpotCheckLoading(true);
    setSpotCheckItems([]);
    try {
      const res = await fetch(`/api/admin/imports/${jobId}/spot-check`);
      if (res.ok) {
        const json = await res.json();
        setSpotCheckItems(json.items ?? []);
      } else {
        toast({ title: "Could not load spot-check questions", variant: "error" });
      }
    } catch {
      toast({ title: "Network error loading spot-check", variant: "error" });
    } finally {
      setSpotCheckLoading(false);
    }
  }

  async function openPublishDialog(jobId: string) {
    if (!canPublish) return;
    setPublishJobId(jobId);
    setPublishPreview(null);
    setPublishForceText("");
    try {
      const res = await fetch(`/api/admin/imports/${jobId}/publish`);
      const json = await res.json();
      if (!res.ok) {
        toast({
          title: "Cannot publish import",
          description: json.error || "Could not load publish preview.",
          variant: "error",
        });
        setPublishJobId(null);
        return;
      }
      setPublishPreview(json as ImportPublishPreviewDTO);
    } catch {
      toast({ title: "Network error loading publish preview", variant: "error" });
      setPublishJobId(null);
    }
  }

  async function confirmPublish() {
    if (!publishJobId || !publishPreview) return;
    setPublishing(true);
    try {
      const res = await fetch(`/api/admin/imports/${publishJobId}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          confirmForce: publishPreview.requiresForceConfirm
            ? publishForceText.trim() === "PUBLISH ANYWAY"
            : false,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast({
          title: "Publish failed",
          description: json.error || "Could not publish items.",
          variant: "error",
        });
        return;
      }
      toast({ title: `Published ${json.publishedCount} item(s) live` });
      setPublishJobId(null);
      if (result && result.jobId === publishJobId) {
        setResult((prev) =>
          prev
            ? {
                ...prev,
                liveCount: (prev.liveCount ?? 0) + (prev.draftCount ?? 0),
                draftCount: 0,
              }
            : prev
        );
      }
      void refreshHistory();
    } catch {
      toast({ title: "Network error publishing import", variant: "error" });
    } finally {
      setPublishing(false);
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
      setUndoResult(json as ImportUndoResultDTO);
      setUndoTargetId(null);
      toast({ title: "Import undone" });
      void refreshHistory();
    } catch {
      toast({ title: "Network error during undo", variant: "error" });
    } finally {
      setUndoing(false);
    }
  }

  async function handleDeleteJob() {
    if (!deleteTargetId) return;
    setDeleting(true);
    try {
      const res = await fetch(`/api/admin/imports/${deleteTargetId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        toast({ title: "Could not delete import record", variant: "error" });
        return;
      }
      setDeleteTargetId(null);
      toast({ title: "Import record deleted" });
      void refreshHistory();
    } catch {
      toast({ title: "Network error deleting record", variant: "error" });
    } finally {
      setDeleting(false);
    }
  }

  const allMappingGroups: Array<{ label: string; items: QuickImportMappingNote[] }> = result?.matchedOrCreated
    ? [
        { label: "Skills", items: result.matchedOrCreated.skills },
        { label: "Job titles", items: result.matchedOrCreated.jobTitles },
        { label: "Areas", items: result.matchedOrCreated.areas },
        { label: "Categories", items: result.matchedOrCreated.categories },
      ].filter((g) => g.items.length > 0)
    : [];

  return (
    <div className="space-y-6 font-sans">
      <PageHeader
        breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Import" }]}
        title="Import"
        description="Upload an Excel or CSV sheet. Everything is matched, created, and saved automatically in one step."
      />

      {/* Main One-Click Import Card */}
      {!result ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            const file = e.dataTransfer.files?.[0];
            if (file && !importing) void runQuickImport(file);
          }}
          className={`rounded-card border bg-white p-8 shadow-xs transition-colors space-y-6 ${
            dragActive ? "border-blue-600 bg-blue-50/40" : "border-border"
          }`}
        >
          <div className="flex flex-col items-center text-center space-y-3 py-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-full border border-blue-100 bg-blue-50 text-blue-600">
              <FileSpreadsheet className="h-6 w-6" aria-hidden="true" />
            </div>
            <p className="max-w-lg text-sm text-slate-700">
              Drop your spreadsheet here, or choose a file to automatically match or create skills, job titles, and areas and import questions.
            </p>

            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.csv"
              className="sr-only"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) void runQuickImport(file);
              }}
            />

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <Button
                type="button"
                disabled={importing}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload className="mr-1.5 h-4 w-4" aria-hidden="true" />
                {importing ? progressLabel || "Importing..." : "Upload Excel / CSV"}
              </Button>

              <button
                type="button"
                onClick={() =>
                  window.location.assign(
                    "/api/admin/imports/templates/QUESTIONS?format=xlsx&variant=team"
                  )
                }
                className="inline-flex h-10 items-center gap-1.5 rounded-input border border-border bg-white px-4 text-sm font-medium text-blue-600 hover:bg-blue-50 transition-colors"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Download sample Excel
              </button>

              <select
                aria-label="Save as"
                value={canPublish ? saveAsMode : "ALWAYS_DRAFT"}
                disabled={!canPublish || importing}
                onChange={(e) => setSaveAsMode(e.target.value as SaveAsMode)}
                className="h-10 rounded-input border border-border bg-white px-3 text-sm text-slate-900 disabled:opacity-60"
              >
                <option value="FOLLOW_FILE">Follow the Status column in the file</option>
                <option value="ALWAYS_DRAFT">Always save as draft</option>
                <option value="ALWAYS_LIVE" disabled={!canPublish}>
                  Always make live
                </option>
              </select>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setMoreTemplatesOpen((v) => !v)}
                  className="inline-flex h-10 items-center gap-1 rounded-input border border-border bg-white px-3 text-xs font-medium text-slate-700 hover:bg-surface"
                >
                  More templates
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                {moreTemplatesOpen && (
                  <div className="absolute right-0 z-20 mt-1 w-52 rounded-input border border-border bg-white py-1 text-left text-xs shadow-lg">
                    <button
                      type="button"
                      className="block w-full px-3 py-2 text-left text-slate-700 hover:bg-surface"
                      onClick={() => {
                        setMoreTemplatesOpen(false);
                        window.location.assign(
                          "/api/admin/imports/templates/QUESTIONS?format=csv&variant=team"
                        );
                      }}
                    >
                      Team format (CSV)
                    </button>
                    <button
                      type="button"
                      className="block w-full px-3 py-2 text-left text-slate-700 hover:bg-surface"
                      onClick={() => {
                        setMoreTemplatesOpen(false);
                        window.location.assign(
                          "/api/admin/imports/templates/MCQ?format=xlsx"
                        );
                      }}
                    >
                      Underscore MCQ (Excel)
                    </button>
                    <button
                      type="button"
                      className="block w-full px-3 py-2 text-left text-slate-700 hover:bg-surface"
                      onClick={() => {
                        setMoreTemplatesOpen(false);
                        window.location.assign(
                          "/api/admin/imports/templates/JOB_DESCRIPTION?format=xlsx"
                        );
                      }}
                    >
                      Job descriptions (Excel)
                    </button>
                  </div>
                )}
              </div>
            </div>

            {!canPublish && (
              <p className="text-xs text-slate-600">
                Add-only admins save all imports as drafts. A full admin can publish them later.
              </p>
            )}
          </div>

          {errorMessage && (
            <InlineAlert variant="error" title="Could not import this file">
              <span>{errorMessage}</span>{" "}
              <button
                type="button"
                onClick={() =>
                  window.location.assign(
                    "/api/admin/imports/templates/QUESTIONS?format=xlsx&variant=team"
                  )
                }
                className="font-medium underline"
              >
                Download sample Excel
              </button>
            </InlineAlert>
          )}

          {duplicateInfo && (
            <InlineAlert variant="info" title="File already imported">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <span>
                  {duplicateInfo.message}{" "}
                  {duplicateInfo.previousJobId && (
                    <Link
                      href={`/admin/questions?importJobId=${encodeURIComponent(
                        duplicateInfo.previousJobId
                      )}`}
                      className="font-medium text-blue-600 underline"
                    >
                      View earlier import
                    </Link>
                  )}
                </span>
                <Button
                  type="button"
                  size="sm"
                  disabled={importing}
                  onClick={() => {
                    if (pendingFile) {
                      void runQuickImport(pendingFile, { importAgain: true });
                    }
                  }}
                >
                  Import it again anyway
                </Button>
              </div>
            </InlineAlert>
          )}

          {/* Collapsed Advanced Options */}
          <div className="border-t border-border pt-4">
            <button
              type="button"
              aria-expanded={advancedOpen}
              onClick={() => setAdvancedOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-slate-900"
            >
              {advancedOpen ? (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              Advanced options
            </button>

            {advancedOpen && (
              <div className="mt-4 grid grid-cols-1 gap-4 rounded-input border border-border bg-surface p-4 text-xs md:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">
                    Default job title (for rows with a blank job title)
                  </label>
                  <select
                    value={defaultJobTitleId}
                    onChange={(e) => setDefaultJobTitleId(e.target.value)}
                    className="h-9 w-full rounded-input border border-border bg-white px-2.5 text-xs text-slate-900"
                  >
                    <option value="">None</option>
                    {jobTitles.map((jt) => (
                      <option key={jt.id} value={jt.id}>
                        {jt.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block font-medium text-slate-700">
                    Shuffle answer order (A–D)
                  </label>
                  <select
                    value={shuffleMode}
                    onChange={(e) => setShuffleMode(e.target.value as ShuffleMode)}
                    className="h-9 w-full rounded-input border border-border bg-white px-2.5 text-xs text-slate-900"
                  >
                    <option value="AUTO">Automatic when answers are skewed</option>
                    <option value="ON">Always shuffle</option>
                    <option value="OFF">Keep file order</option>
                  </select>
                </div>

                <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={skipDuplicates}
                    onChange={(e) => setSkipDuplicates(e.target.checked)}
                  />
                  Skip duplicates already in the library
                </label>

                <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={linkSkillsToJobTitles}
                    onChange={(e) => setLinkSkillsToJobTitles(e.target.checked)}
                  />
                  Link skills to job titles (always on for newly created job titles)
                </label>

                {canPublish && (
                  <label className="flex items-center gap-2 text-slate-700 cursor-pointer md:col-span-2">
                    <input
                      type="checkbox"
                      checked={forcePublishNewJobTitles}
                      onChange={(e) =>
                        setForcePublishNewJobTitles(e.target.checked)
                      }
                    />
                    Make new job titles live even if coverage is low
                  </label>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Plain Result Screen */
        <div className="rounded-card border border-border bg-white p-6 space-y-6">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-lg font-semibold text-slate-900">
                <CheckCircle2 className="h-5 w-5 text-blue-600" aria-hidden="true" />
                <span>
                  {result.importedCount ?? 0}{" "}
                  {result.kind === "JOB_DESCRIPTION" ? "job description(s)" : "questions"} imported:{" "}
                  {result.liveCount ?? 0} live
                  {(result.draftCount ?? 0) > 0 ? `, ${result.draftCount} draft` : ""}
                </span>
              </div>
              <p className="text-xs text-slate-600">
                {result.fileName}
                {(result.skippedCount ?? 0) > 0
                  ? ` · ${result.skippedCount} skipped`
                  : ""}
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setResult(null);
                setPendingFile(null);
                setErrorMessage(null);
              }}
            >
              Import another file
            </Button>
          </div>

          {(result.qualityGateReasons?.length ?? 0) > 0 && (
            <InlineAlert variant="warning" title="Saved as drafts for review">
              {result.qualityGateReasons?.map((r, i) => (
                <p key={i}>{r}</p>
              ))}
            </InlineAlert>
          )}

          {/* Compact counts */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 text-xs">
            <div className="rounded-input border border-border bg-surface p-3">
              <div className="text-slate-600">Live</div>
              <div className="mt-1 text-xl font-semibold text-slate-900 tabular-nums">
                {result.liveCount ?? 0}
              </div>
            </div>
            <div className="rounded-input border border-border bg-surface p-3">
              <div className="text-slate-600">Draft</div>
              <div className="mt-1 text-xl font-semibold text-slate-900 tabular-nums">
                {result.draftCount ?? 0}
              </div>
            </div>
            <div className="rounded-input border border-border bg-surface p-3">
              <div className="text-slate-600">Skipped</div>
              <div className="mt-1 text-xl font-semibold text-slate-900 tabular-nums">
                {result.skippedCount ?? 0}
              </div>
            </div>
            <div className="rounded-input border border-border bg-surface p-3">
              <div className="text-slate-600">Auto-fixed</div>
              <div className="mt-1 text-xl font-semibold text-slate-900 tabular-nums">
                {result.autoFixedCount ?? 0}
              </div>
            </div>
          </div>

          {/* Matched or created */}
          {allMappingGroups.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-sm font-semibold text-slate-900">
                Matched or created
              </h2>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2 text-xs">
                {allMappingGroups.map((group) => (
                  <div
                    key={group.label}
                    className="rounded-input border border-border bg-surface/60 p-3 space-y-1.5"
                  >
                    <div className="font-semibold text-slate-800">{group.label}</div>
                    {group.items.map((m, idx) => (
                      <div key={idx} className="text-slate-700">
                        {m.action === "USED_EXISTING" && `Used existing "${m.to}"`}
                        {m.action === "MAPPED" && `Mapped "${m.from}" to "${m.to}"`}
                        {m.action === "USED_JOB_TITLE_AREA" &&
                          `Used the job title's area "${m.to}" (instead of "${m.from}")`}
                        {m.action === "RESTORED" && `Restored archived "${m.to}" as draft`}
                        {m.action === "CREATED_DRAFT" && `Created "${m.to}" as draft`}
                        {m.action === "CREATED_LIVE" && `Created "${m.to}" (live)`}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Please review */}
          {(result.pleaseReview?.length ?? 0) > 0 && (
            <div className="space-y-2">
              <h2 className="text-sm font-semibold text-slate-900">Please review</h2>
              <ul className="space-y-1.5 text-xs">
                {result.pleaseReview?.map((item, idx) => (
                  <li
                    key={idx}
                    className="flex items-start gap-2 rounded-input border border-blue-200 bg-blue-50/50 p-2.5 text-slate-800"
                  >
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600" />
                    <span>
                      <strong>
                        {item.entityKind} &ldquo;{item.name}&rdquo;:
                      </strong>{" "}
                      {item.reason}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Notes */}
          {(result.notes?.length ?? 0) > 0 && (
            <div className="space-y-1.5 text-xs text-slate-700">
              <h2 className="text-sm font-semibold text-slate-900">Notes</h2>
              <ul className="list-disc pl-5 space-y-1">
                {result.notes?.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Action buttons */}
          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
            {result.filterUrl && (
              <Link
                href={result.filterUrl}
                className="inline-flex h-10 items-center rounded-input bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700"
              >
                View questions
              </Link>
            )}
            {result.jobId && result.kind === "QUESTIONS" && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => void openSpotCheck(result.jobId!)}
              >
                <Eye className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Spot-check 5 random questions
              </Button>
            )}
            {result.jobId && canPublish && (result.draftCount ?? 0) > 0 && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => void openPublishDialog(result.jobId!)}
              >
                <Rocket className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Publish this import
              </Button>
            )}
            {result.skippedXlsxBase64 && (
              <Button
                type="button"
                variant="secondary"
                onClick={() =>
                  downloadBase64Xlsx(
                    result.skippedXlsxBase64!,
                    `skipped-${result.jobId ?? "import"}.xlsx`
                  )
                }
              >
                <Download className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Download skipped rows
              </Button>
            )}
            {result.jobId && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => setUndoTargetId(result.jobId!)}
              >
                <RotateCcw className="mr-1.5 h-4 w-4" aria-hidden="true" />
                Undo import
              </Button>
            )}
          </div>
        </div>
      )}

      {undoResult && (
        <InlineAlert variant="info" title="Undo complete">
          Deleted {undoResult.deletedRowsCount} row(s),{" "}
          {undoResult.deletedSkillsCount} skill(s),{" "}
          {undoResult.deletedJobTitlesCount ?? 0} job title(s),{" "}
          {undoResult.deletedAreasCount ?? 0} area(s), and{" "}
          {undoResult.deletedCategoriesCount ?? 0} category(ies).
          {undoResult.keptRows.length > 0 &&
            ` Kept ${undoResult.keptRows.length} row(s) as drafts because they were edited or referenced.`}
        </InlineAlert>
      )}

      {/* Recent imports table */}
      <section className="rounded-card border border-border bg-white p-6 space-y-4">
        <h2 className="text-base font-semibold text-slate-900">Recent imports</h2>
        <div className="overflow-x-auto rounded-input border border-border">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-border bg-surface text-slate-600">
              <tr>
                <th className="px-3 py-2.5 font-medium">Date</th>
                <th className="px-3 py-2.5 font-medium">File</th>
                <th className="px-3 py-2.5 font-medium">Questions</th>
                <th className="px-3 py-2.5 font-medium">Status</th>
                <th className="px-3 py-2.5 font-medium">Who</th>
                <th className="px-3 py-2.5 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border tabular-nums">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                    No imports yet.
                  </td>
                </tr>
              ) : (
                history.map((h) => {
                  const canManage =
                    canEditAny || h.adminUserId === currentUserId;
                  return (
                    <tr key={h.id} className="hover:bg-surface/60">
                      <td className="px-3 py-2.5 text-slate-700">
                        {formatUtcTimestamp(h.createdAt)}
                      </td>
                      <td className="px-3 py-2.5 font-medium text-slate-900">
                        {h.fileName}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700">{h.createdCount}</td>
                      <td className="px-3 py-2.5 text-slate-700">{h.status}</td>
                      <td className="px-3 py-2.5 text-slate-600">{h.adminLabel}</td>
                      <td className="px-3 py-2.5 text-right space-x-2.5">
                        {h.status === "COMMITTED" && (
                          <a
                            href={`/api/admin/imports/${h.id}/reasons.csv`}
                            className="text-blue-600 hover:underline"
                          >
                            Download reasons
                          </a>
                        )}
                        {h.status === "COMMITTED" && canPublish && (
                          <button
                            type="button"
                            onClick={() => void openPublishDialog(h.id)}
                            className="text-blue-600 hover:underline"
                          >
                            Publish
                          </button>
                        )}
                        {h.status === "COMMITTED" && canManage && (
                          <button
                            type="button"
                            onClick={() => setUndoTargetId(h.id)}
                            className="text-blue-600 hover:underline"
                          >
                            Undo
                          </button>
                        )}
                        {h.status !== "COMMITTED" && canManage && (
                          <button
                            type="button"
                            onClick={() => setDeleteTargetId(h.id)}
                            className="inline-flex items-center gap-0.5 text-red-600 hover:underline"
                          >
                            <Trash2 className="h-3 w-3" aria-hidden="true" />
                            Delete
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Missing category prompt dialog */}
      {categoryPrompt && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Choose category for new area"
        >
          <div className="w-full max-w-md rounded-card border border-border bg-white p-6 shadow-xl space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              Choose a category
            </h3>
            <p className="text-xs text-slate-600">
              This file creates new area(s):{" "}
              <span className="font-medium text-slate-900">
                {categoryPrompt.areaNames.join(", ")}
              </span>
              . Pick the category they belong under.
            </p>
            <select
              value={chosenCategoryId}
              onChange={(e) => setChosenCategoryId(e.target.value)}
              className="h-10 w-full rounded-input border border-border bg-white px-3 text-sm"
            >
              {categoryPrompt.options.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={rememberCategory}
                onChange={(e) => setRememberCategory(e.target.checked)}
              />
              Remember on this browser
            </label>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setCategoryPrompt(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                disabled={!chosenCategoryId}
                onClick={() => {
                  if (rememberCategory && typeof window !== "undefined") {
                    window.localStorage.setItem(
                      REMEMBERED_CATEGORY_KEY,
                      chosenCategoryId
                    );
                  }
                  const file = categoryPrompt.file;
                  setCategoryPrompt(null);
                  void runQuickImport(file, { defaultCategoryId: chosenCategoryId });
                }}
              >
                Continue import
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Spot-check drawer */}
      <SideDrawer
        open={spotCheckOpen}
        title="Spot-check 5 random questions"
        subtitle="Verify wording, options, and correct answers from this import."
        onClose={() => setSpotCheckOpen(false)}
      >
        {spotCheckLoading ? (
          <p className="text-xs text-slate-500">Loading questions...</p>
        ) : spotCheckItems.length === 0 ? (
          <p className="text-xs text-slate-500">No questions found for this import.</p>
        ) : (
          <div className="space-y-4">
            {spotCheckItems.map((item, idx) => (
              <div
                key={item.id}
                className="rounded-input border border-border bg-surface p-3.5 space-y-2 text-xs"
              >
                <div className="flex items-center justify-between text-slate-500">
                  <span>
                    #{idx + 1} · {item.kind} · {item.difficulty}
                  </span>
                  <span className="font-medium text-blue-700">
                    {item.publishStatus === "LIVE" ? "Live" : "Draft"}
                  </span>
                </div>
                <div className="font-medium text-slate-900">{item.text}</div>
                {item.options && (
                  <ul className="space-y-1">
                    {item.options.map((o) => (
                      <li
                        key={o.optionKey}
                        className={`rounded px-2 py-1 ${
                          o.isCorrect
                            ? "border border-blue-200 bg-blue-50 font-medium text-blue-800"
                            : "text-slate-700"
                        }`}
                      >
                        {o.optionKey}. {o.text}
                        {o.isCorrect ? " (correct)" : ""}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        )}
      </SideDrawer>

      {/* Undo confirmation */}
      <ConfirmDialog
        open={undoTargetId !== null}
        title="Undo this import?"
        description="This reverses the import safely."
        whatChanges="Any live items created by this import are taken offline (back to Draft), then unused and unedited items are removed."
        whatDoesNotChange="Items that were already used in assessments, answer history, or edited by another admin stay as Draft."
        howToUndo="After undoing, you can upload the same file again if needed."
        confirmLabel="Undo import"
        loading={undoing}
        onConfirm={() => void handleUndo()}
        onCancel={() => setUndoTargetId(null)}
      />

      {/* Delete confirmation */}
      <ConfirmDialog
        open={deleteTargetId !== null}
        title="Delete import record?"
        description="Removes this non-committed record from Recent imports."
        confirmLabel="Delete"
        loading={deleting}
        onConfirm={() => void handleDeleteJob()}
        onCancel={() => setDeleteTargetId(null)}
      />

      {/* Publish confirmation */}
      {publishJobId && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Publish this import"
        >
          <div className="w-full max-w-lg rounded-card border border-border bg-white p-6 shadow-xl space-y-4">
            <h3 className="text-base font-semibold text-slate-900">
              Publish this import
            </h3>
            {!publishPreview ? (
              <p className="text-xs text-slate-600">Checking readiness...</p>
            ) : publishPreview.blockedReason ? (
              <div className="space-y-3">
                <p className="text-xs text-red-700">{publishPreview.blockedReason}</p>
                <div className="flex justify-end">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setPublishJobId(null)}
                  >
                    Close
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <p className="text-xs text-slate-700">
                  {publishPreview.entitiesToPublish.length} draft item(s) from this import will go Live.
                </p>
                {publishPreview.requiresForceConfirm && (
                  <div className="space-y-1.5 text-xs">
                    <label className="block font-medium text-slate-800">
                      One or more new job titles are Not ready. Type{" "}
                      <strong>PUBLISH ANYWAY</strong> to continue:
                    </label>
                    <input
                      type="text"
                      value={publishForceText}
                      onChange={(e) => setPublishForceText(e.target.value)}
                      placeholder="PUBLISH ANYWAY"
                      className="h-9 w-full rounded-input border border-border px-3 text-sm"
                    />
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setPublishJobId(null)}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    disabled={
                      publishing ||
                      (publishPreview.requiresForceConfirm &&
                        publishForceText.trim() !== "PUBLISH ANYWAY")
                    }
                    onClick={() => void confirmPublish()}
                  >
                    {publishing ? "Publishing..." : "Publish live"}
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
