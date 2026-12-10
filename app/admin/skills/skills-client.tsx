"use client";

import * as React from "react";
import Link from "next/link";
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
  SkillFormModal,
  type SkillAreaOption,
} from "@/components/admin/SkillFormModal";
import type { AdminPermissionsSummary } from "@/lib/admin/permissions";
import type {
  AdminSkillDTO,
  AdminSkillImpactDTO,
  AdminSkillListResult,
} from "@/lib/admin/dto/skills";

export interface SkillsClientProps {
  initialList: AdminSkillListResult;
  groups: string[];
  areas: SkillAreaOption[];
  permissions: AdminPermissionsSummary;
  adminUserId: string;
}

type PendingAction = {
  item: AdminSkillDTO;
  action: "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE" | "DELETE";
  impact?: AdminSkillImpactDTO;
};

export function SkillsClient({
  initialList,
  groups,
  areas,
  permissions,
  adminUserId,
}: SkillsClientProps) {
  const { toast } = useToast();

  const [list, setList] = React.useState<AdminSkillListResult>(initialList);
  const [groupList, setGroupList] = React.useState<string[]>(groups);
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [groupFilter, setGroupFilter] = React.useState("");
  const [areaFilter, setAreaFilter] = React.useState("");
  const [usageFilter, setUsageFilter] = React.useState("");
  const [myDrafts, setMyDrafts] = React.useState(false);
  const [showArchived, setShowArchived] = React.useState(false);
  const [page, setPage] = React.useState(1);
  const [loading, setLoading] = React.useState(false);

  const [formModal, setFormModal] = React.useState<{
    open: boolean;
    editing?: AdminSkillDTO | null;
  }>({ open: false, editing: null });

  const [pendingAction, setPendingAction] = React.useState<PendingAction | null>(
    null
  );
  const [actionLoading, setActionLoading] = React.useState(false);

  const fetchList = React.useCallback(
    async (targetPage = page) => {
      setLoading(true);
      try {
        const sp = new URLSearchParams();
        if (search.trim()) sp.set("search", search.trim());
        if (statusFilter) sp.set("status", statusFilter);
        if (groupFilter) sp.set("group", groupFilter);
        if (areaFilter) sp.set("areaId", areaFilter);
        if (usageFilter) sp.set("usage", usageFilter);
        if (myDrafts) sp.set("mine", "true");
        if (showArchived) sp.set("includeArchived", "true");
        sp.set("page", String(targetPage));
        sp.set("pageSize", "25");

        const res = await fetch(`/api/admin/skills?${sp.toString()}`);
        const data = await res.json();
        if (res.ok) {
          setList(data);
        } else {
          toast({
            title: "Could not load skills",
            description: data.error || "Please try again.",
            variant: "error",
          });
        }
      } catch {
        toast({
          title: "Network error",
          description: "Failed to load skills.",
          variant: "error",
        });
      } finally {
        setLoading(false);
      }
    },
    [
      search,
      statusFilter,
      groupFilter,
      areaFilter,
      usageFilter,
      myDrafts,
      showArchived,
      page,
      toast,
    ]
  );

  const refreshGroups = React.useCallback(async () => {
    try {
      const res = await fetch("/api/admin/skills/groups");
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.groups)) setGroupList(data.groups);
      }
    } catch {
      // ignore
    }
  }, []);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      void fetchList(page);
    }, 150);
    return () => clearTimeout(timer);
  }, [fetchList, page]);

  const canEditItem = (item: AdminSkillDTO) =>
    permissions.editAny ||
    (permissions.editOwnDraft &&
      item.publishStatus === "DRAFT" &&
      item.createdBy === adminUserId);

  const canDeleteItem = (item: AdminSkillDTO) =>
    canEditItem(item) &&
    item.publishStatus === "DRAFT" &&
    item.publishedAt === null &&
    item.jobTitlesCount === 0 &&
    item.questionsCount === 0 &&
    item.libraryJdsCount === 0;

  const openConfirm = async (
    item: AdminSkillDTO,
    action: PendingAction["action"]
  ) => {
    let impact: AdminSkillImpactDTO | undefined;
    if (action === "UNPUBLISH" || action === "ARCHIVE" || action === "DELETE") {
      try {
        const res = await fetch(`/api/admin/skills/${item.id}/impact`);
        const data = await res.json();
        if (res.ok) impact = data.impact;
      } catch {
        // continue cleanly
      }
    }
    setPendingAction({ item, action, impact });
  };

  const handleConfirmAction = async () => {
    if (!pendingAction) return;
    setActionLoading(true);
    try {
      const { item, action, impact } = pendingAction;
      if (action === "DELETE") {
        const res = await fetch(`/api/admin/skills/${item.id}`, {
          method: "DELETE",
        });
        const data = await res.json();
        if (!res.ok) {
          toast({
            title: "Delete failed",
            description: data.error || "Unable to delete skill.",
            variant: "error",
          });
          return;
        }
        toast({ title: "Deleted", description: `${item.name} was deleted.` });
      } else {
        const res = await fetch(`/api/admin/skills/${item.id}/status`, {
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
            description: data.error || "Unable to update skill status.",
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
        title="Skills"
        description="Manage canonical skills used across job titles, job descriptions, and question tagging."
        actions={
          permissions.create ? (
            <Button
              onClick={() => setFormModal({ open: true, editing: null })}
              className="gap-1.5"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add skill
            </Button>
          ) : null
        }
      />

      {/* Filters */}
      <div className="mb-4 rounded-card border border-border bg-white p-4 shadow-card space-y-3">
        <div className="flex flex-wrap items-center gap-3">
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
              placeholder="Search skills by name or slug..."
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
            value={groupFilter}
            onChange={(e) => {
              setGroupFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by group"
            className="rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none"
          >
            <option value="">All groups</option>
            {groupList.map((g) => (
              <option key={g} value={g}>
                {g}
              </option>
            ))}
          </select>

          <select
            value={areaFilter}
            onChange={(e) => {
              setAreaFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by area"
            className="rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none"
          >
            <option value="">All areas</option>
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>

          <select
            value={usageFilter}
            onChange={(e) => {
              setUsageFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by usage"
            className="rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none"
          >
            <option value="">All usage</option>
            <option value="used">Used in catalog</option>
            <option value="unused">Unused</option>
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
            Loading skills...
          </div>
        ) : list.items.length === 0 ? (
          <div className="p-8 text-center text-sm text-text-muted">
            No skills match your current filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-surface-muted/60 text-xs font-medium text-text-muted">
                <tr>
                  <th className="px-4 py-3">Skill</th>
                  <th className="px-4 py-3">Group</th>
                  <th className="px-4 py-3">Area</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Job titles</th>
                  <th className="px-4 py-3 text-right">Questions</th>
                  <th className="px-4 py-3 text-right">Library JDs</th>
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
                        href={`/admin/skills/${item.id}`}
                        className="font-medium text-text hover:text-brand-600"
                      >
                        {item.name}
                      </Link>
                      <div className="text-xs text-text-muted font-mono">
                        /{item.slug}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-text">
                      {item.groupName ?? "—"}
                    </td>
                    <td className="px-4 py-3 text-xs text-text-muted">
                      {item.areaName ?? "Cross-area"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge
                        publishStatus={item.publishStatus}
                        active={item.active}
                      />
                    </td>
                    <td className="px-4 py-3 text-right text-xs text-text">
                      {item.jobTitlesCount}
                    </td>
                    <td className="px-4 py-3 text-right text-xs text-text">
                      {item.questionsCount}
                    </td>
                    <td className="px-4 py-3 text-right text-xs text-text">
                      {item.libraryJdsCount}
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
                            title="Edit skill"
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
                            title="Archive skill"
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
                            title="Delete unused draft skill"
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

        <div className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-text-muted">
          <span>
            Showing {list.items.length} of {list.total} skill(s)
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

      <SkillFormModal
        open={formModal.open}
        skill={formModal.editing}
        groups={groupList}
        areas={areas}
        onClose={() => setFormModal({ open: false, editing: null })}
        onSuccess={() => {
          setFormModal({ open: false, editing: null });
          toast({ title: "Saved", description: "Skill saved successfully." });
          void refreshGroups();
          void fetchList(page);
        }}
      />

      <ConfirmDialog
        open={Boolean(pendingAction)}
        title={
          pendingAction
            ? `${pendingAction.action.charAt(0)}${pendingAction.action
                .slice(1)
                .toLowerCase()} skill: ${pendingAction.item.name}`
            : ""
        }
        description={
          pendingAction?.action === "PUBLISH"
            ? "Publishing makes this skill available to candidates and eligible for question matching."
            : pendingAction?.action === "UNPUBLISH"
            ? "Unpublishing moves this skill back to Draft and hides it from candidates."
            : pendingAction?.action === "ARCHIVE"
            ? "Archiving hides this skill from candidates and default admin views. Existing assessments are unaffected."
            : pendingAction?.action === "RESTORE"
            ? "Restoring brings this skill back as a Draft."
            : "This permanently deletes this never-published unused draft skill."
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
        loading={actionLoading}
        confirmTextMatch={
          pendingAction?.impact?.requiresConfirmName
            ? pendingAction.item.name
            : undefined
        }
        onConfirm={handleConfirmAction}
        onCancel={() => setPendingAction(null)}
      >
        {pendingAction?.impact && (
          <div className="space-y-1.5 rounded-card border border-border bg-surface-muted/60 p-3 text-xs">
            <p className="font-semibold text-text">Impact summary</p>
            <p className="text-text-muted">
              Job titles using this skill: {pendingAction.impact.jobTitlesCount}
            </p>
            {pendingAction.impact.jobTitlesSample.length > 0 && (
              <p className="text-text-muted">
                Titles:{" "}
                {pendingAction.impact.jobTitlesSample
                  .map((j) => j.name)
                  .join(", ")}
                {pendingAction.impact.jobTitlesCount >
                pendingAction.impact.jobTitlesSample.length
                  ? ` (+${
                      pendingAction.impact.jobTitlesCount -
                      pendingAction.impact.jobTitlesSample.length
                    } more)`
                  : ""}
              </p>
            )}
            <p className="text-text-muted">
              Library JDs: {pendingAction.impact.libraryJdsCount} · Candidate-created JDs:{" "}
              {pendingAction.impact.candidateJdsCount}
            </p>
            <p className="text-text-muted">
              Tagged questions: {pendingAction.impact.mcqQuestionsCount} MCQ ·{" "}
              {pendingAction.impact.codingQuestionsCount} coding
            </p>
            {(pendingAction.impact.ineligibleMcqQuestionsCount > 0 ||
              pendingAction.impact.ineligibleCodingQuestionsCount > 0) && (
              <p className="font-medium text-amber-800">
                Questions becoming ineligible (this is their only Live skill):{" "}
                {pendingAction.impact.ineligibleMcqQuestionsCount} MCQ ·{" "}
                {pendingAction.impact.ineligibleCodingQuestionsCount} coding
              </p>
            )}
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
