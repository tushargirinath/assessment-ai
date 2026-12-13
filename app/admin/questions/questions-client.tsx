"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  Eye,
  Plus,
  Sparkles,
  X,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/admin/PageHeader";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { useToast } from "@/components/admin/Toast";
import type { AdminPermissionsSummary } from "@/lib/admin/permissions";
import type {
  AdminBulkStatusResult,
  AdminQuestionDetailDTO,
  AdminQuestionLinkAreaDTO,
  AdminQuestionLinkJobTitleDTO,
  AdminQuestionLinkSkillDTO,
  AdminQuestionListItemDTO,
  AdminQuestionListResult,
  QuestionKind,
} from "@/lib/admin/dto/questions";

export interface QuestionsClientProps {
  initialData: AdminQuestionListResult;
  filterOptions: {
    skills: AdminQuestionLinkSkillDTO[];
    areas: AdminQuestionLinkAreaDTO[];
    jobTitles: AdminQuestionLinkJobTitleDTO[];
  };
  initialFilters: {
    search?: string;
    kind?: string;
    difficulty?: string;
    status?: string;
    skillId?: string;
    jobTitleId?: string;
    areaId?: string;
    assessmentType?: string;
    origin?: string;
    mine?: boolean;
    needsReview?: boolean;
    noSkills?: boolean;
    includeArchived?: boolean;
    importJobId?: string;
  };
  permissions: AdminPermissionsSummary;
}

export function QuestionsClient({
  initialData,
  filterOptions,
  initialFilters,
  permissions,
}: QuestionsClientProps) {
  const router = useRouter();
  const { toast } = useToast();

  const [data, setData] = React.useState<AdminQuestionListResult>(initialData);
  const [loading, setLoading] = React.useState(false);

  const [search, setSearch] = React.useState(initialFilters.search ?? "");
  const [kind, setKind] = React.useState(initialFilters.kind ?? "");
  const [difficulty, setDifficulty] = React.useState(
    initialFilters.difficulty ?? ""
  );
  const [status, setStatus] = React.useState(initialFilters.status ?? "");
  const [skillId, setSkillId] = React.useState(initialFilters.skillId ?? "");
  const [jobTitleId, setJobTitleId] = React.useState(
    initialFilters.jobTitleId ?? ""
  );
  const [areaId, setAreaId] = React.useState(initialFilters.areaId ?? "");
  const [assessmentType, setAssessmentType] = React.useState(
    initialFilters.assessmentType ?? ""
  );
  const [origin, setOrigin] = React.useState(initialFilters.origin ?? "");
  const [mine, setMine] = React.useState(Boolean(initialFilters.mine));
  const [needsReview, setNeedsReview] = React.useState(
    Boolean(initialFilters.needsReview)
  );
  const [noSkills, setNoSkills] = React.useState(
    Boolean(initialFilters.noSkills)
  );
  const [includeArchived, setIncludeArchived] = React.useState(
    Boolean(initialFilters.includeArchived)
  );
  const [importJobId] = React.useState(initialFilters.importJobId ?? "");
  const [page, setPage] = React.useState(initialData.page);

  const [selected, setSelected] = React.useState<
    Array<{ id: string; kind: QuestionKind }>
  >([]);
  const [bulkAction, setBulkAction] = React.useState<
    "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | null
  >(null);
  const [bulkBusy, setBulkBusy] = React.useState(false);
  const [bulkResults, setBulkResults] =
    React.useState<AdminBulkStatusResult | null>(null);

  const [drawerQuestion, setDrawerQuestion] =
    React.useState<AdminQuestionDetailDTO | null>(null);
  const [drawerLoading, setDrawerLoading] = React.useState(false);

  async function fetchQuestions(nextPage = page) {
    setLoading(true);
    try {
      const sp = new URLSearchParams();
      if (search.trim()) sp.set("search", search.trim());
      if (kind) sp.set("kind", kind);
      if (difficulty) sp.set("difficulty", difficulty);
      if (status) sp.set("status", status);
      if (skillId) sp.set("skillId", skillId);
      if (jobTitleId) sp.set("jobTitleId", jobTitleId);
      if (areaId) sp.set("areaId", areaId);
      if (assessmentType) sp.set("assessmentType", assessmentType);
      if (origin) sp.set("origin", origin);
      if (mine) sp.set("mine", "true");
      if (needsReview) sp.set("needsReview", "true");
      if (noSkills) sp.set("noSkills", "true");
      if (includeArchived) sp.set("includeArchived", "true");
      if (importJobId) sp.set("importJobId", importJobId);
      sp.set("page", String(nextPage));
      sp.set("pageSize", "25");

      const res = await fetch(`/api/admin/questions?${sp.toString()}`);
      const json = await res.json();
      if (!res.ok) {
        toast({ variant: "error", title: json.error || "Failed to load questions" });
        return;
      }
      setData(json);
      setPage(nextPage);
      setSelected([]);
    } catch {
      toast({ variant: "error", title: "Network error loading questions" });
    } finally {
      setLoading(false);
    }
  }

  function isItemSelected(item: AdminQuestionListItemDTO) {
    return selected.some((s) => s.id === item.id && s.kind === item.kind);
  }

  function toggleItem(item: AdminQuestionListItemDTO) {
    setSelected((prev) =>
      prev.some((s) => s.id === item.id && s.kind === item.kind)
        ? prev.filter((s) => !(s.id === item.id && s.kind === item.kind))
        : [...prev, { id: item.id, kind: item.kind }]
    );
  }

  function toggleAllVisible() {
    if (selected.length === data.items.length) {
      setSelected([]);
    } else {
      setSelected(data.items.map((i) => ({ id: i.id, kind: i.kind })));
    }
  }

  async function openPreviewDrawer(item: AdminQuestionListItemDTO) {
    setDrawerLoading(true);
    setDrawerQuestion(null);
    try {
      const res = await fetch(
        `/api/admin/questions/${item.id}?kind=${item.kind}`
      );
      const json = await res.json();
      if (res.ok) {
        setDrawerQuestion(json.question);
      } else {
        toast({ variant: "error", title: json.error || "Failed to load detail" });
      }
    } catch {
      toast({ variant: "error", title: "Network error" });
    } finally {
      setDrawerLoading(false);
    }
  }

  async function handleBulkConfirm() {
    if (!bulkAction || selected.length === 0) return;
    setBulkBusy(true);
    try {
      const res = await fetch("/api/admin/questions/bulk-status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items: selected, action: bulkAction }),
      });
      const json = (await res.json()) as AdminBulkStatusResult & {
        error?: string;
      };
      if (!res.ok) {
        toast({ variant: "error", title: json.error || "Bulk action failed" });
        return;
      }
      setBulkResults(json);
      setBulkAction(null);
      toast({ variant: "success", title: `Updated ${json.changedCount} of ${json.results.length} item(s).`,
      });
      await fetchQuestions(page);
      router.refresh();
    } catch {
      toast({ variant: "error", title: "Network error during bulk action" });
    } finally {
      setBulkBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Question library"
        description="Manage MCQ and coding questions, verification status, and catalog links."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {permissions.create && (
              <>
                <Link href="/admin/imports?kind=MCQ">
                  <Button variant="secondary" size="sm">
                    Import
                  </Button>
                </Link>
                <Link href="/admin/questions/generate">
                  <Button variant="secondary" size="sm">
                    <Sparkles className="mr-1.5 h-4 w-4" />
                    Generate MCQs with AI
                  </Button>
                </Link>
                <Link href="/admin/questions/new?kind=CODING">
                  <Button variant="secondary" size="sm">
                    <Plus className="mr-1.5 h-4 w-4" />
                    Add coding question
                  </Button>
                </Link>
                <Link href="/admin/questions/new?kind=MCQ">
                  <Button size="sm">
                    <Plus className="mr-1.5 h-4 w-4" />
                    Add MCQ
                  </Button>
                </Link>
              </>
            )}
          </div>
        }
      />

      {/* Status summary tabs */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded-full bg-slate-100 px-3 py-1 font-medium text-slate-700">
          All active: {data.countsByStatus.all}
        </span>
        <span className="rounded-full bg-blue-50 px-3 py-1 font-medium text-blue-700">
          Live: {data.countsByStatus.live}
        </span>
        <span className="rounded-full bg-slate-100 px-3 py-1 font-medium text-slate-700">
          Draft: {data.countsByStatus.draft}
        </span>
        <span className="rounded-full bg-slate-100 px-3 py-1 font-medium text-slate-500">
          Archived: {data.countsByStatus.archived}
        </span>
      </div>

      {/* Filters */}
      <div className="rounded-card border border-border bg-white p-4 space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search question text, title, or ID..."
            className="rounded-md border border-border px-3 py-1.5 text-sm"
          />
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            className="rounded-md border border-border bg-white px-3 py-1.5 text-sm"
          >
            <option value="">All types</option>
            <option value="MCQ">MCQ</option>
            <option value="CODING">Coding</option>
          </select>
          <select
            value={difficulty}
            onChange={(e) => setDifficulty(e.target.value)}
            className="rounded-md border border-border bg-white px-3 py-1.5 text-sm"
          >
            <option value="">All difficulties</option>
            <option value="EASY">Easy</option>
            <option value="MEDIUM">Medium</option>
            <option value="HARD">Hard</option>
          </select>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value)}
            className="rounded-md border border-border bg-white px-3 py-1.5 text-sm"
          >
            <option value="">All statuses</option>
            <option value="LIVE">Live</option>
            <option value="DRAFT">Draft</option>
          </select>

          <select
            value={skillId}
            onChange={(e) => setSkillId(e.target.value)}
            className="rounded-md border border-border bg-white px-3 py-1.5 text-sm"
          >
            <option value="">All skills</option>
            {filterOptions.skills.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            value={areaId}
            onChange={(e) => setAreaId(e.target.value)}
            className="rounded-md border border-border bg-white px-3 py-1.5 text-sm"
          >
            <option value="">All areas</option>
            {filterOptions.areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select
            value={jobTitleId}
            onChange={(e) => setJobTitleId(e.target.value)}
            className="rounded-md border border-border bg-white px-3 py-1.5 text-sm"
          >
            <option value="">All job titles</option>
            {filterOptions.jobTitles.map((j) => (
              <option key={j.id} value={j.id}>
                {j.name}
              </option>
            ))}
          </select>
          <select
            value={assessmentType}
            onChange={(e) => setAssessmentType(e.target.value)}
            className="rounded-md border border-border bg-white px-3 py-1.5 text-sm"
          >
            <option value="">All assessment types</option>
            <option value="BASIC_MCQ">Role-based MCQ</option>
            <option value="BASIC_SKILLS_MCQ">Skills-focused MCQ</option>
            <option value="CODING">Coding</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
            <select
              value={origin}
              onChange={(e) => setOrigin(e.target.value)}
              className="rounded border border-border bg-white px-2 py-1 text-xs"
            >
              <option value="">All origins</option>
              <option value="MANUAL">Written by hand</option>
              <option value="AI">AI-assisted</option>
              <option value="CSV">Imported</option>
            </select>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={mine}
                onChange={(e) => setMine(e.target.checked)}
              />
              <span>My drafts</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={needsReview}
                onChange={(e) => setNeedsReview(e.target.checked)}
              />
              <span>Needs AI review</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={noSkills}
                onChange={(e) => setNoSkills(e.target.checked)}
              />
              <span>No skills</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(e) => setIncludeArchived(e.target.checked)}
              />
              <span>Show archived</span>
            </label>
          </div>

          <Button size="sm" onClick={() => fetchQuestions(1)} disabled={loading}>
            {loading ? "Loading..." : "Apply filters"}
          </Button>
        </div>
      </div>

      {/* Bulk action bar */}
      {selected.length > 0 && permissions.publish && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm">
          <span className="font-medium text-blue-900">
            {selected.length} selected
          </span>
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={() => setBulkAction("PUBLISH")}>
              Publish selected
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setBulkAction("UNPUBLISH")}
            >
              Send to Draft
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setBulkAction("ARCHIVE")}
            >
              Archive selected
            </Button>
          </div>
        </div>
      )}

      {/* Bulk results */}
      {bulkResults && (
        <div className="rounded-card border border-border bg-white p-4 space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              Bulk action results ({bulkResults.changedCount} updated)
            </h3>
            <button
              type="button"
              onClick={() => setBulkResults(null)}
              className="text-xs text-slate-500 hover:text-slate-800"
            >
              Dismiss
            </button>
          </div>
          <ul className="max-h-40 overflow-y-auto space-y-1 text-xs">
            {bulkResults.results.map((r) => (
              <li
                key={`${r.kind}-${r.id}`}
                className="flex items-center gap-2"
              >
                {r.ok ? (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 text-red-600 shrink-0" />
                )}
                <span className="font-mono">{r.id}</span>
                <span className={r.ok ? "text-slate-600" : "text-red-700"}>
                  {r.message}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Table */}
      <div className="overflow-x-auto rounded-card border border-border bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-slate-50 text-xs uppercase text-slate-500">
            <tr>
              {permissions.publish && (
                <th className="px-4 py-3 w-8">
                  <input
                    type="checkbox"
                    checked={
                      data.items.length > 0 &&
                      selected.length === data.items.length
                    }
                    onChange={toggleAllVisible}
                    aria-label="Select all visible questions"
                  />
                </th>
              )}
              <th className="px-4 py-3">Question</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Difficulty</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Origin</th>
              <th className="px-4 py-3">Skills</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {data.items.length === 0 ? (
              <tr>
                <td
                  colSpan={permissions.publish ? 8 : 7}
                  className="px-4 py-8 text-center text-slate-500"
                >
                  No questions match these filters.
                </td>
              </tr>
            ) : (
              data.items.map((item) => (
                <tr key={`${item.kind}-${item.id}`} className="hover:bg-slate-50">
                  {permissions.publish && (
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        checked={isItemSelected(item)}
                        onChange={() => toggleItem(item)}
                        aria-label={`Select ${item.id}`}
                      />
                    </td>
                  )}
                  <td className="px-4 py-3 max-w-md">
                    <Link
                      href={`/admin/questions/${item.id}?kind=${item.kind}`}
                      className="font-medium text-blue-700 hover:underline line-clamp-2"
                    >
                      {item.titleOrText}
                    </Link>
                    <div className="text-[11px] font-mono text-slate-400">
                      {item.id}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-700">
                    <div>{item.kindLabel}</div>
                    {item.kind === "CODING" && item.verificationState && (
                      <div className="text-[11px] text-slate-500">
                        {item.verificationState === "VERIFIED"
                          ? "Verified"
                          : "Unverified"}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-700">
                    {item.difficultyLabel}
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge
                      publishStatus={item.publishStatus}
                      active={item.active}
                    />
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {item.originLabel}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {item.skills
                      .slice(0, 2)
                      .map((s) => s.name)
                      .join(", ")}
                    {item.skills.length > 2
                      ? ` +${item.skills.length - 2}`
                      : ""}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openPreviewDrawer(item)}
                        className="text-xs text-slate-600 hover:text-blue-700 inline-flex items-center gap-1"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        View
                      </button>
                      <Link
                        href={`/admin/questions/${item.id}?kind=${item.kind}`}
                        className="text-xs font-medium text-blue-700 hover:underline"
                      >
                        Edit
                      </Link>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="flex items-center justify-between text-xs text-slate-600">
        <span>
          Page {data.page} of {data.totalPages} ({data.total} total)
        </span>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            disabled={page <= 1 || loading}
            onClick={() => fetchQuestions(page - 1)}
          >
            Previous
          </Button>
          <Button
            size="sm"
            variant="secondary"
            disabled={page >= data.totalPages || loading}
            onClick={() => fetchQuestions(page + 1)}
          >
            Next
          </Button>
        </div>
      </div>

      {/* Preview Drawer (strictly React-escaped text rendering) */}
      {(drawerLoading || drawerQuestion) && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-slate-900/40"
          role="dialog"
          aria-modal="true"
        >
          <div className="h-full w-full max-w-lg overflow-y-auto bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="text-base font-semibold text-slate-900">
                Question preview
              </h3>
              <button
                type="button"
                onClick={() => setDrawerQuestion(null)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100"
                aria-label="Close preview"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {drawerLoading ? (
              <p className="text-sm text-slate-500">Loading...</p>
            ) : (
              drawerQuestion && (
                <div className="space-y-4">
                  <div className="flex items-center gap-2">
                    <StatusBadge
                      publishStatus={drawerQuestion.publishStatus}
                      active={drawerQuestion.active}
                    />
                    <span className="text-xs text-slate-500">
                      {drawerQuestion.kind} · {drawerQuestion.difficulty}
                    </span>
                  </div>
                  {drawerQuestion.kind === "MCQ" ? (
                    <>
                      <p className="text-sm font-medium text-slate-900 whitespace-pre-wrap break-words">
                        {drawerQuestion.questionText}
                      </p>
                      <div className="space-y-2">
                        {drawerQuestion.options?.map((o) => (
                          <div
                            key={o.id}
                            className={`rounded border px-3 py-2 text-xs ${
                              o.isCorrect
                                ? "border-blue-300 bg-blue-50 text-blue-900"
                                : "border-slate-200 bg-slate-50 text-slate-700"
                            }`}
                          >
                            <strong>{o.optionKey}.</strong> {o.text}
                          </div>
                        ))}
                      </div>
                      {drawerQuestion.explanation && (
                        <div className="rounded bg-slate-50 p-3 text-xs text-slate-700">
                          <strong>Explanation:</strong>{" "}
                          {drawerQuestion.explanation}
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <h4 className="text-sm font-semibold text-slate-900">
                        {drawerQuestion.title}
                      </h4>
                      <p className="text-xs text-slate-700 whitespace-pre-wrap break-words">
                        {drawerQuestion.problemStatement}
                      </p>
                      <div className="text-xs text-slate-500">
                        Language: {drawerQuestion.language} · Function:{" "}
                        <code>{drawerQuestion.functionName}</code>
                      </div>
                    </>
                  )}
                  <div className="pt-2">
                    <Link
                      href={`/admin/questions/${drawerQuestion.id}?kind=${drawerQuestion.kind}`}
                    >
                      <Button size="sm" className="w-full">
                        Open full editor
                      </Button>
                    </Link>
                  </div>
                </div>
              )
            )}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={bulkAction !== null}
        title={`Bulk ${bulkAction?.toLowerCase()} ${selected.length} question(s)?`}
        description={
          bulkAction === "PUBLISH"
            ? "Unreviewed AI-assisted questions and unverified coding questions will be skipped with a per-item reason."
            : "Existing assessment snapshots and results are never changed."
        }
        confirmLabel="Run bulk action"
        destructive={bulkAction === "ARCHIVE"}
        loading={bulkBusy}
        onConfirm={handleBulkConfirm}
        onCancel={() => setBulkAction(null)}
      />
    </div>
  );
}
