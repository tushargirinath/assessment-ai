"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  ChevronLeft,
  ChevronRight,
  Edit3,
  Globe,
  GlobeLock,
  Plus,
  RotateCcw,
  Search,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/admin/PageHeader";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { useToast } from "@/components/admin/Toast";
import {
  JobTitleFormModal,
  type EligibleAreaOption,
} from "@/components/admin/JobTitleFormModal";
import type { AdminPermissionsSummary } from "@/lib/admin/permissions";
import type {
  AdminJobTitleDTO,
  AdminJobTitleImpactDTO,
  AdminJobTitleListResult,
  AdminJobTitleReadinessDTO,
} from "@/lib/admin/dto/jobTitles";

export interface CategoryFilterOption {
  id: string;
  name: string;
  areas: Array<{
    id: string;
    name: string;
    categoryName: string;
    active: boolean;
  }>;
}

export interface JobTitlesClientProps {
  initialList: AdminJobTitleListResult;
  categories: CategoryFilterOption[];
  initialAreaId?: string;
  permissions: AdminPermissionsSummary;
  adminUserId: string;
}

type PendingAction = {
  item: AdminJobTitleDTO;
  action: "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE" | "DELETE";
  impact?: AdminJobTitleImpactDTO;
  readiness?: AdminJobTitleReadinessDTO;
};

export function JobTitlesClient({
  initialList,
  categories,
  initialAreaId = "",
  permissions,
  adminUserId,
}: JobTitlesClientProps) {
  const router = useRouter();
  const { toast } = useToast();

  const initialCategoryId = React.useMemo(() => {
    if (!initialAreaId) return "";
    const match = categories.find((c) =>
      c.areas.some((a) => a.id === initialAreaId)
    );
    return match?.id ?? "";
  }, [categories, initialAreaId]);

  const [list, setList] = React.useState<AdminJobTitleListResult>(initialList);
  const [categoryId, setCategoryId] = React.useState(initialCategoryId);
  const [areaId, setAreaId] = React.useState(initialAreaId);
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [flowFilter, setFlowFilter] = React.useState("");
  const [myDrafts, setMyDrafts] = React.useState(false);
  const [showArchived, setShowArchived] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const [loading, setLoading] = React.useState(false);

  const [formModal, setFormModal] = React.useState<{
    open: boolean;
    editing?: AdminJobTitleDTO | null;
  }>({ open: false, editing: null });

  const [pendingAction, setPendingAction] = React.useState<PendingAction | null>(
    null
  );
  const [actionLoading, setActionLoading] = React.useState(false);

  const areaOptions = React.useMemo(() => {
    const sourceCats = categoryId
      ? categories.filter((c) => c.id === categoryId)
      : categories;
    return sourceCats.flatMap((c) => c.areas);
  }, [categories, categoryId]);

  const activeEligibleAreas: EligibleAreaOption[] = React.useMemo(
    () =>
      categories
        .flatMap((c) => c.areas)
        .filter((a) => a.active)
        .map((a) => ({
          id: a.id,
          name: a.name,
          categoryName: a.categoryName,
        })),
    [categories]
  );

  const fetchList = React.useCallback(
    async (targetPage = page) => {
      setLoading(true);
      try {
        const sp = new URLSearchParams();
        if (areaId) sp.set("areaId", areaId);
        else if (categoryId) sp.set("categoryId", categoryId);
        if (search.trim()) sp.set("search", search.trim());
        if (statusFilter) sp.set("status", statusFilter);
        if (flowFilter) sp.set("assessmentFlow", flowFilter);
        if (myDrafts) sp.set("mine", "true");
        if (showArchived) sp.set("includeArchived", "true");
        sp.set("page", String(targetPage));
        sp.set("pageSize", "25");

        const res = await fetch(`/api/admin/job-titles?${sp.toString()}`);
        const data = await res.json();
        if (res.ok) {
          setList(data);
        } else {
          toast({
            title: "Could not load job titles",
            description: data.error || "Please try again.",
            variant: "error",
          });
        }
      } catch {
        toast({
          title: "Network error",
          description: "Failed to load job titles.",
          variant: "error",
        });
      } finally {
        setLoading(false);
      }
    },
    [
      areaId,
      categoryId,
      search,
      statusFilter,
      flowFilter,
      myDrafts,
      showArchived,
      page,
      toast,
    ]
  );

  React.useEffect(() => {
    const timer = setTimeout(() => {
      void fetchList(page);
    }, 150);
    return () => clearTimeout(timer);
  }, [fetchList, page]);

  const handleCategoryChange = (nextCategoryId: string) => {
    setCategoryId(nextCategoryId);
    setAreaId("");
    setPage(1);
    router.replace("/admin/job-titles", { scroll: false });
  };

  const handleAreaChange = (nextAreaId: string) => {
    setAreaId(nextAreaId);
    setPage(1);
    if (nextAreaId) {
      const cat = categories.find((c) =>
        c.areas.some((a) => a.id === nextAreaId)
      );
      if (cat) setCategoryId(cat.id);
      router.replace(`/admin/job-titles?area=${encodeURIComponent(nextAreaId)}`, {
        scroll: false,
      });
    } else {
      router.replace("/admin/job-titles", { scroll: false });
    }
  };

  const canEditItem = (item: AdminJobTitleDTO) =>
    permissions.editAny ||
    (permissions.editOwnDraft &&
      item.publishStatus === "DRAFT" &&
      item.createdBy === adminUserId);

  const canDeleteItem = (item: AdminJobTitleDTO) =>
    canEditItem(item) &&
    item.publishStatus === "DRAFT" &&
    item.publishedAt === null &&
    item.skillsCount === 0 &&
    item.libraryJdsCount === 0 &&
    item.questionCoverageCount === 0;

  const openConfirm = async (
    item: AdminJobTitleDTO,
    action: PendingAction["action"]
  ) => {
    let impact: AdminJobTitleImpactDTO | undefined;
    let readiness: AdminJobTitleReadinessDTO | undefined;

    try {
      if (action === "PUBLISH") {
        const res = await fetch(`/api/admin/job-titles/${item.id}/readiness`);
        const data = await res.json();
        if (res.ok) readiness = data.readiness;
      } else if (action === "UNPUBLISH" || action === "ARCHIVE" || action === "DELETE") {
        const res = await fetch(`/api/admin/job-titles/${item.id}/impact`);
        const data = await res.json();
        if (res.ok) impact = data.impact;
      }
    } catch {
      // Continue cleanly if pre-fetch fails
    }

    setPendingAction({ item, action, impact, readiness });
  };

  const handleConfirmAction = async () => {
    if (!pendingAction) return;
    setActionLoading(true);
    try {
      const { item, action, impact } = pendingAction;
      if (action === "DELETE") {
        const res = await fetch(`/api/admin/job-titles/${item.id}`, {
          method: "DELETE",
        });
        const data = await res.json();
        if (!res.ok) {
          toast({
            title: "Delete failed",
            description: data.error || "Unable to delete job title.",
            variant: "error",
          });
          return;
        }
        toast({ title: "Deleted", description: `${item.name} was deleted.` });
      } else {
        const res = await fetch(`/api/admin/job-titles/${item.id}/status`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action,
            expectedUpdatedAt: item.updatedAt,
            confirmName: impact?.requiresConfirmName ? item.name : undefined,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          toast({
            title: "Action failed",
            description: data.error || "Unable to update status.",
            variant: "error",
          });
          return;
        }
        toast({
          title: "Updated",
          description: `${item.name} updated successfully.`,
        });
      }
      setPendingAction(null);
      await fetchList(page);
    } catch {
      toast({
        title: "Network error",
        description: "Please try again.",
        variant: "error",
      });
    } finally {
      setActionLoading(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Job titles"
        description="Manage role definitions and assessment types for role-based areas."
        actions={
          permissions.create && activeEligibleAreas.length > 0 ? (
            <Button
              onClick={() => setFormModal({ open: true, editing: null })}
              className="gap-1.5"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              New job title
            </Button>
          ) : null
        }
      />

      {/* Category -> Area Selectors + Topic-track note */}
      <div className="mb-4 rounded-card border border-border bg-white p-4 shadow-card space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-text">
              Category (Job tracks)
            </label>
            <select
              value={categoryId}
              onChange={(e) => handleCategoryChange(e.target.value)}
              aria-label="Filter by category"
              className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none"
            >
              <option value="">All job-track categories</option>
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-text">
              Area (Role-based only)
            </label>
            <select
              value={areaId}
              onChange={(e) => handleAreaChange(e.target.value)}
              aria-label="Filter by area"
              className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none"
            >
              <option value="">All role-based areas</option>
              {areaOptions.map((area) => (
                <option key={area.id} value={area.id}>
                  {categoryId ? area.name : `${area.categoryName} — ${area.name}`}
                </option>
              ))}
            </select>
          </div>
        </div>

        <p className="text-xs text-text-muted">
          Topic-track areas contain general topic questions only and are not listed here.
        </p>

        {/* Search & Filters */}
        <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-text-muted" />
            <input
              type="text"
              maxLength={80}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search job titles by name or slug..."
              className="w-full rounded-input border border-border bg-white py-2 pl-9 pr-3 text-sm text-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by status"
            className="rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none"
          >
            <option value="">All statuses</option>
            <option value="LIVE">Live</option>
            <option value="DRAFT">Draft</option>
          </select>

          <select
            value={flowFilter}
            onChange={(e) => {
              setFlowFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by assessment type"
            className="rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none"
          >
            <option value="">All assessment types</option>
            <option value="BASIC_MCQ">Role-based MCQ</option>
            <option value="BASIC_SKILLS_MCQ">Skills-focused MCQ</option>
            <option value="CODING">Coding</option>
          </select>

          <label className="flex cursor-pointer select-none items-center gap-2 px-2 text-xs font-medium text-text">
            <input
              type="checkbox"
              checked={myDrafts}
              onChange={(e) => {
                setMyDrafts(e.target.checked);
                setPage(1);
              }}
              className="h-4 w-4 rounded border-border text-brand-600"
            />
            My drafts
          </label>

          <label className="flex cursor-pointer select-none items-center gap-2 px-2 text-xs font-medium text-text">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => {
                setShowArchived(e.target.checked);
                setPage(1);
              }}
              className="h-4 w-4 rounded border-border text-brand-600"
            />
            Show archived
          </label>
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-card border border-border bg-white shadow-card">
        {loading && list.items.length === 0 ? (
          <div className="p-8 text-center text-sm text-text-muted">
            Loading job titles...
          </div>
        ) : list.items.length === 0 ? (
          <div className="p-8 text-center text-sm text-text-muted">
            No job titles match your current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-surface-muted/60 text-xs font-medium text-text-muted">
                <tr>
                  <th className="px-4 py-3">Job title</th>
                  <th className="px-4 py-3">Assessment type</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Skills</th>
                  <th className="px-4 py-3 text-right">Library JDs</th>
                  <th className="px-4 py-3 text-right">Questions</th>
                  <th className="px-4 py-3">Updated</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {list.items.map((item) => (
                  <tr
                    key={item.id}
                    className="hover:bg-blue-50/30 transition-colors"
                  >
                    <td className="px-4 py-3">
                      <Link
                        href={`/admin/job-titles/${item.id}`}
                        className="font-medium text-text hover:text-brand-600"
                      >
                        {item.name}
                      </Link>
                      <div className="text-xs text-text-muted">
                        {item.categoryName} / {item.areaName}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-text">
                      {item.assessmentFlowLabel}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge
                        publishStatus={item.publishStatus}
                        active={item.active}
                      />
                    </td>
                    <td className="px-4 py-3 text-right text-xs text-text">
                      {item.skillsCount}
                    </td>
                    <td className="px-4 py-3 text-right text-xs text-text">
                      {item.libraryJdsCount}
                    </td>
                    <td className="px-4 py-3 text-right text-xs text-text">
                      {item.questionCoverageCount}
                    </td>
                    <td className="px-4 py-3 text-xs text-text-muted">
                      {item.updatedAt
                        ? new Date(item.updatedAt).toLocaleDateString()
                        : "Seed"}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        {canEditItem(item) && item.active && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setFormModal({ open: true, editing: item })
                            }
                            className="h-7 px-2"
                            title="Edit job title"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {permissions.publish &&
                          item.active &&
                          item.publishStatus === "DRAFT" && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => openConfirm(item, "PUBLISH")}
                              className="h-7 px-2.5 text-xs gap-1 text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                            >
                              <Globe className="h-3.5 w-3.5" />
                              Publish
                            </Button>
                          )}
                        {permissions.unpublish &&
                          item.active &&
                          item.publishStatus === "LIVE" && (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => openConfirm(item, "UNPUBLISH")}
                              className="h-7 px-2.5 text-xs gap-1"
                            >
                              <GlobeLock className="h-3.5 w-3.5" />
                              Unpublish
                            </Button>
                          )}
                        {permissions.archive && item.active && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => openConfirm(item, "ARCHIVE")}
                            className="h-7 px-2 text-text-muted hover:text-red-600"
                            title="Archive job title"
                          >
                            <Archive className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {permissions.archive && !item.active && (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => openConfirm(item, "RESTORE")}
                            className="h-7 px-2.5 text-xs gap-1"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            Restore
                          </Button>
                        )}
                        {canDeleteItem(item) && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => openConfirm(item, "DELETE")}
                            className="h-7 px-2 text-red-600 hover:bg-red-50"
                            title="Delete empty draft"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-text-muted">
          <span>
            Showing {list.items.length} of {list.total} job title(s)
          </span>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="h-7 px-2.5"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Previous
            </Button>
            <span>
              Page {list.page} of {list.totalPages}
            </span>
            <Button
              size="sm"
              variant="secondary"
              disabled={page >= list.totalPages}
              onClick={() => setPage((p) => Math.min(list.totalPages, p + 1))}
              className="h-7 px-2.5"
            >
              Next
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>

      <JobTitleFormModal
        open={formModal.open}
        areas={activeEligibleAreas}
        defaultAreaId={areaId || activeEligibleAreas[0]?.id}
        jobTitle={formModal.editing}
        onClose={() => setFormModal({ open: false, editing: null })}
        onSuccess={() => {
          setFormModal({ open: false, editing: null });
          toast({ title: "Saved", description: "Job title saved successfully." });
          void fetchList(page);
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingAction)}
        title={
          pendingAction
            ? `${pendingAction.action.charAt(0)}${pendingAction.action
                .slice(1)
                .toLowerCase()} job title: ${pendingAction.item.name}`
            : ""
        }
        description={
          pendingAction?.action === "PUBLISH"
            ? pendingAction.readiness?.canPublish === false
              ? "Publishing is currently blocked by the readiness issue(s) below."
              : "Publishing makes this job title visible to candidates in its area."
            : pendingAction?.action === "UNPUBLISH"
            ? "Unpublishing moves this job title back to Draft and hides it from new candidate assessments."
            : pendingAction?.action === "ARCHIVE"
            ? "Archiving hides this job title from candidates and default admin views. Existing assessments and JDs are preserved."
            : pendingAction?.action === "RESTORE"
            ? "Restoring brings this job title back as a Draft."
            : "This permanently deletes this never-published empty draft job title."
        }
        confirmLabel={
          pendingAction
            ? pendingAction.action.charAt(0) +
              pendingAction.action.slice(1).toLowerCase()
            : "Confirm"
        }
        destructive={
          pendingAction?.action === "ARCHIVE" ||
          pendingAction?.action === "DELETE"
        }
        loading={
          actionLoading ||
          (pendingAction?.action === "PUBLISH" &&
            pendingAction.readiness?.canPublish === false)
        }
        confirmTextMatch={
          pendingAction?.impact?.requiresConfirmName
            ? pendingAction.item.name
            : undefined
        }
        onConfirm={handleConfirmAction}
        onCancel={() => setPendingAction(null)}
      >
        {pendingAction?.readiness && pendingAction.readiness.issues.length > 0 && (
          <div className="space-y-1.5 rounded-card border border-border bg-surface-muted/60 p-3 text-xs">
            <p className="font-semibold text-text">Readiness check</p>
            {pendingAction.readiness.issues.map((issue) => (
              <p
                key={issue.code}
                className={
                  issue.severity === "BLOCKER"
                    ? "font-medium text-red-700"
                    : "text-amber-800"
                }
              >
                [{issue.severity === "BLOCKER" ? "Blocker" : "Warning"}]{" "}
                {issue.message}
              </p>
            ))}
          </div>
        )}

        {pendingAction?.impact && (
          <div className="space-y-1 rounded-card border border-border bg-surface-muted/60 p-3 text-xs">
            <p className="font-semibold text-text">Impact summary</p>
            <p className="text-text-muted">
              Library JDs: {pendingAction.impact.libraryJdsCount} · Candidate-created JDs:{" "}
              {pendingAction.impact.candidateJdsCount}
            </p>
            <p className="text-text-muted">
              Assigned skills: {pendingAction.impact.skillsCount} · Question links:{" "}
              {pendingAction.impact.questionLinksCount +
                pendingAction.impact.codingQuestionLinksCount}
            </p>
            <p className="text-text-muted">
              Active assessments: {pendingAction.impact.activeAssessmentsCount} · Completed
              assessments: {pendingAction.impact.completedAssessmentsCount}
            </p>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
