"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowDown,
  ArrowUp,
  Archive,
  ChevronDown,
  ChevronRight,
  Edit3,
  FolderPlus,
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
import { CategoryFormModal, AreaFormModal } from "@/components/admin/CatalogForms";
import type { AdminPermissionsSummary } from "@/lib/admin/permissions";
import type {
  AdminAreaDTO,
  AdminCatalogImpactDTO,
  AdminCategoryDTO,
} from "@/lib/admin/dto/catalog";

export interface CategoriesClientProps {
  initialCategories: AdminCategoryDTO[];
  permissions: AdminPermissionsSummary;
  adminUserId: string;
}

type PendingAction =
  | {
      entity: "category";
      item: AdminCategoryDTO;
      action: "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE" | "DELETE";
      impact?: AdminCatalogImpactDTO;
    }
  | {
      entity: "area";
      item: AdminAreaDTO;
      action: "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE" | "DELETE";
      impact?: AdminCatalogImpactDTO;
    };

export function CategoriesClient({
  initialCategories,
  permissions,
  adminUserId,
}: CategoriesClientProps) {
  const { toast } = useToast();
  const [categories, setCategories] = React.useState<AdminCategoryDTO[]>(initialCategories);
  const [expanded, setExpanded] = React.useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const c of initialCategories) init[c.id] = true;
    return init;
  });

  const [search, setSearch] = React.useState("");
  const [kindFilter, setKindFilter] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState("");
  const [showArchived, setShowArchived] = React.useState(false);
  const [myDrafts, setMyDrafts] = React.useState(false);
  const [loadingList, setLoadingList] = React.useState(false);

  const [categoryModal, setCategoryModal] = React.useState<{
    open: boolean;
    editing?: AdminCategoryDTO | null;
  }>({ open: false, editing: null });

  const [areaModal, setAreaModal] = React.useState<{
    open: boolean;
    category: { id: string; name: string; kind: "JOB_TRACK" | "TOPIC_TRACK" } | null;
    editing?: AdminAreaDTO | null;
    defaultOrder?: number;
  }>({ open: false, category: null, editing: null });

  const [pendingAction, setPendingAction] = React.useState<PendingAction | null>(null);
  const [alsoDraftAreas, setAlsoDraftAreas] = React.useState(false);
  const [actionLoading, setActionLoading] = React.useState(false);

  const fetchCategories = React.useCallback(async () => {
    setLoadingList(true);
    try {
      const sp = new URLSearchParams();
      if (search.trim()) sp.set("search", search.trim());
      if (kindFilter) sp.set("kind", kindFilter);
      if (statusFilter) sp.set("status", statusFilter);
      if (showArchived) sp.set("showArchived", "true");
      if (myDrafts) sp.set("myDrafts", "true");

      const res = await fetch(`/api/admin/categories?${sp.toString()}`);
      const data = await res.json();
      if (res.ok && Array.isArray(data.categories)) {
        setCategories(data.categories);
      } else {
        toast({
          title: "Could not load categories",
          description: data.error || "Please try again.",
          variant: "error",
        });
      }
    } catch {
      toast({
        title: "Network error",
        description: "Failed to refresh catalog list.",
        variant: "error",
      });
    } finally {
      setLoadingList(false);
    }
  }, [search, kindFilter, statusFilter, showArchived, myDrafts, toast]);

  React.useEffect(() => {
    const timer = setTimeout(() => {
      void fetchCategories();
    }, 150);
    return () => clearTimeout(timer);
  }, [fetchCategories]);

  const toggleExpand = (id: string) => {
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const canEditItem = (createdBy: string | null, publishStatus: string) =>
    permissions.editAny ||
    (permissions.editOwnDraft &&
      publishStatus === "DRAFT" &&
      createdBy === adminUserId);

  const openStatusConfirm = async (
    entity: "category" | "area",
    item: AdminCategoryDTO | AdminAreaDTO,
    action: "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE" | "DELETE"
  ) => {
    setAlsoDraftAreas(false);
    let impact: AdminCatalogImpactDTO | undefined;
    if (action === "UNPUBLISH" || action === "ARCHIVE") {
      try {
        const res = await fetch(
          `/api/admin/${entity === "category" ? "categories" : "areas"}/${item.id}/impact`
        );
        const data = await res.json();
        if (res.ok) impact = data.impact;
      } catch {
        // Proceed without impact details if fetch fails
      }
    }
    if (entity === "category") {
      setPendingAction({
        entity: "category",
        item: item as AdminCategoryDTO,
        action,
        impact,
      });
    } else {
      setPendingAction({
        entity: "area",
        item: item as AdminAreaDTO,
        action,
        impact,
      });
    }
  };

  const handleConfirmAction = async () => {
    if (!pendingAction) return;
    setActionLoading(true);
    try {
      const base =
        pendingAction.entity === "category"
          ? `/api/admin/categories/${pendingAction.item.id}`
          : `/api/admin/areas/${pendingAction.item.id}`;

      if (pendingAction.action === "DELETE") {
        const res = await fetch(base, { method: "DELETE" });
        const data = await res.json();
        if (!res.ok) {
          toast({
            title: "Delete failed",
            description: data.error || "Unable to delete item.",
            variant: "error",
          });
          return;
        }
        toast({ title: "Deleted", description: `${pendingAction.item.name} was deleted.` });
      } else {
        const confirmName = pendingAction.impact?.requiresConfirmName
          ? pendingAction.item.name
          : undefined;
        const res = await fetch(`${base}/status`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: pendingAction.action,
            alsoDraftAreas:
              pendingAction.entity === "category" &&
              pendingAction.action === "PUBLISH"
                ? alsoDraftAreas
                : undefined,
            expectedUpdatedAt: pendingAction.item.updatedAt,
            confirmName,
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
          title: "Status updated",
          description: `${pendingAction.item.name} updated successfully.`,
        });
      }
      setPendingAction(null);
      await fetchCategories();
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

  const handleMove = async (
    entity: "category" | "area",
    item: { id: string; name: string; updatedAt: string | null },
    direction: "up" | "down"
  ) => {
    try {
      const base =
        entity === "category"
          ? `/api/admin/categories/${item.id}/move`
          : `/api/admin/areas/${item.id}/move`;
      const res = await fetch(base, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          direction,
          expectedUpdatedAt: item.updatedAt,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({
          title: "Reorder failed",
          description: data.error || "Please reload and try again.",
          variant: "error",
        });
        return;
      }
      await fetchCategories();
    } catch {
      toast({ title: "Network error", description: "Failed to move item.", variant: "error" });
    }
  };

  const nextCategoryOrder =
    categories.length > 0
      ? Math.max(...categories.map((c) => c.displayOrder)) + 1
      : 0;

  return (
    <div>
      <PageHeader
        title="Categories and areas"
        description="Organize assessment tracks, categories, and areas of interest. Only Live items with Live content appear to candidates."
        actions={
          permissions.create ? (
            <Button
              onClick={() => setCategoryModal({ open: true, editing: null })}
              className="gap-1.5"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              New category
            </Button>
          ) : null
        }
      />

      {/* Filter Bar */}
      <div className="mb-5 flex flex-wrap items-center gap-3 rounded-card border border-border bg-white p-3.5 shadow-card">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-text-muted" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search categories or areas by name or slug..."
            className="w-full rounded-input border border-border bg-white py-2 pl-9 pr-3 text-sm text-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
          />
        </div>

        <select
          value={kindFilter}
          onChange={(e) => setKindFilter(e.target.value)}
          aria-label="Filter by track type"
          className="rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none"
        >
          <option value="">All track types</option>
          <option value="JOB_TRACK">Job track</option>
          <option value="TOPIC_TRACK">Topic track</option>
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          aria-label="Filter by status"
          className="rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none"
        >
          <option value="">All statuses</option>
          <option value="LIVE">Live</option>
          <option value="DRAFT">Draft</option>
        </select>

        <label className="flex items-center gap-2 text-xs font-medium text-text cursor-pointer select-none px-2">
          <input
            type="checkbox"
            checked={myDrafts}
            onChange={(e) => setMyDrafts(e.target.checked)}
            className="h-4 w-4 rounded border-border text-brand-600 focus:ring-brand-600"
          />
          My drafts
        </label>

        <label className="flex items-center gap-2 text-xs font-medium text-text cursor-pointer select-none px-2">
          <input
            type="checkbox"
            checked={showArchived}
            onChange={(e) => setShowArchived(e.target.checked)}
            className="h-4 w-4 rounded border-border text-brand-600 focus:ring-brand-600"
          />
          Show archived
        </label>
      </div>

      {/* Tree Table */}
      <div className="space-y-3">
        {loadingList && categories.length === 0 ? (
          <div className="rounded-card border border-border bg-white p-8 text-center text-sm text-text-muted">
            Loading catalog...
          </div>
        ) : categories.length === 0 ? (
          <div className="rounded-card border border-border bg-white p-8 text-center text-sm text-text-muted">
            No categories match the selected filters.
          </div>
        ) : (
          categories.map((cat, catIdx) => {
            const isExpanded = Boolean(expanded[cat.id]);
            const areas = cat.areas ?? [];
            const catEmptyWarning =
              cat.active && cat.publishStatus === "LIVE" && cat.liveAreasCount === 0;

            return (
              <div
                key={cat.id}
                className="overflow-hidden rounded-card border border-border bg-white shadow-card"
              >
                {/* Category Header Row */}
                <div className="flex flex-wrap items-center justify-between gap-3 bg-surface-muted/50 px-4 py-3 border-b border-border/70">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => toggleExpand(cat.id)}
                      className="rounded-md p-1 text-text-muted hover:bg-blue-50 hover:text-brand-600"
                      aria-label={isExpanded ? `Collapse ${cat.name}` : `Expand ${cat.name}`}
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4" />
                      ) : (
                        <ChevronRight className="h-4 w-4" />
                      )}
                    </button>

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/admin/categories/${cat.id}`}
                          className="text-sm font-semibold text-text hover:text-brand-600 transition-colors"
                        >
                          {cat.name}
                        </Link>
                        <StatusBadge publishStatus={cat.publishStatus} active={cat.active} />
                        <span className="rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-brand-700">
                          {cat.kind === "TOPIC_TRACK" ? "Topic track" : "Job track"}
                        </span>
                        {catEmptyWarning && (
                          <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                            Hidden from candidates (no live areas)
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-text-muted">
                        /{cat.slug} · Order {cat.displayOrder} · {cat.areasCount} areas ({cat.liveAreasCount} live)
                      </p>
                    </div>
                  </div>

                  {/* Category Actions */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {permissions.create && cat.active && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          setAreaModal({
                            open: true,
                            category: { id: cat.id, name: cat.name, kind: cat.kind },
                            editing: null,
                            defaultOrder:
                              areas.length > 0
                                ? Math.max(...areas.map((a) => a.displayOrder)) + 1
                                : 0,
                          })
                        }
                        className="h-7 px-2.5 text-xs gap-1"
                      >
                        <FolderPlus className="h-3.5 w-3.5" />
                        Add area
                      </Button>
                    )}

                    {canEditItem(cat.createdBy, cat.publishStatus) && cat.active && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setCategoryModal({ open: true, editing: cat })}
                        className="h-7 px-2 text-xs"
                        title="Edit category"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </Button>
                    )}

                    {permissions.editAny && (
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={catIdx === 0}
                          onClick={() => handleMove("category", cat, "up")}
                          className="h-7 px-1.5"
                          title="Move up"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={catIdx === categories.length - 1}
                          onClick={() => handleMove("category", cat, "down")}
                          className="h-7 px-1.5"
                          title="Move down"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}

                    {permissions.publish && cat.active && cat.publishStatus === "DRAFT" && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => openStatusConfirm("category", cat, "PUBLISH")}
                        className="h-7 px-2.5 text-xs gap-1 text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                      >
                        <Globe className="h-3.5 w-3.5" />
                        Publish
                      </Button>
                    )}

                    {permissions.unpublish && cat.active && cat.publishStatus === "LIVE" && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => openStatusConfirm("category", cat, "UNPUBLISH")}
                        className="h-7 px-2.5 text-xs gap-1"
                      >
                        <GlobeLock className="h-3.5 w-3.5" />
                        Unpublish
                      </Button>
                    )}

                    {permissions.archive && cat.active && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => openStatusConfirm("category", cat, "ARCHIVE")}
                        className="h-7 px-2 text-xs text-text-muted hover:text-red-600"
                        title="Archive category"
                      >
                        <Archive className="h-3.5 w-3.5" />
                      </Button>
                    )}

                    {permissions.archive && !cat.active && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => openStatusConfirm("category", cat, "RESTORE")}
                        className="h-7 px-2.5 text-xs gap-1"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Restore
                      </Button>
                    )}

                    {permissions.archive && cat.areasCount === 0 && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => openStatusConfirm("category", cat, "DELETE")}
                        className="h-7 px-2 text-xs text-red-600 hover:bg-red-50"
                        title="Delete empty category"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    )}
                  </div>
                </div>

                {/* Child Areas */}
                {isExpanded && (
                  <div className="divide-y divide-border/60">
                    {areas.length === 0 ? (
                      <div className="px-10 py-3 text-xs text-text-muted">
                        No areas in this category yet.
                      </div>
                    ) : (
                      areas.map((area, areaIdx) => {
                        const areaEmptyWarning =
                          area.active &&
                          area.publishStatus === "LIVE" &&
                          ((area.assessmentClassification === "ROLE_BASED" &&
                            area.liveJobTitlesCount === 0) ||
                            (area.assessmentClassification === "GENERAL" &&
                              area.liveQuestionsCount === 0));

                        return (
                          <div
                            key={area.id}
                            className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 pl-11 hover:bg-blue-50/30 transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <Link
                                  href={`/admin/areas/${area.id}`}
                                  className="text-sm font-medium text-text hover:text-brand-600 transition-colors"
                                >
                                  {area.name}
                                </Link>
                                <StatusBadge
                                  publishStatus={area.publishStatus}
                                  active={area.active}
                                />
                                <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-text-muted">
                                  {area.assessmentClassification === "GENERAL"
                                    ? "General topic"
                                    : "Job-based"}
                                </span>
                                {areaEmptyWarning && (
                                  <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                                    Hidden from candidates (no live{" "}
                                    {area.assessmentClassification === "GENERAL"
                                      ? "questions"
                                      : "job titles"}
                                    )
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 text-xs text-text-muted">
                                /{area.slug} · Order {area.displayOrder} ·{" "}
                                {area.jobTitlesCount} job titles ({area.liveJobTitlesCount} live) ·{" "}
                                {area.questionsCount} questions · {area.skillsCount} skills
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-1">
                              {canEditItem(area.createdBy, area.publishStatus) &&
                                area.active && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() =>
                                      setAreaModal({
                                        open: true,
                                        category: {
                                          id: cat.id,
                                          name: cat.name,
                                          kind: cat.kind,
                                        },
                                        editing: area,
                                      })
                                    }
                                    className="h-7 px-2 text-xs"
                                    title="Edit area"
                                  >
                                    <Edit3 className="h-3.5 w-3.5" />
                                  </Button>
                                )}

                              {permissions.editAny && (
                                <>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={areaIdx === 0}
                                    onClick={() => handleMove("area", area, "up")}
                                    className="h-7 px-1.5"
                                    title="Move up"
                                  >
                                    <ArrowUp className="h-3.5 w-3.5" />
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    disabled={areaIdx === areas.length - 1}
                                    onClick={() => handleMove("area", area, "down")}
                                    className="h-7 px-1.5"
                                    title="Move down"
                                  >
                                    <ArrowDown className="h-3.5 w-3.5" />
                                  </Button>
                                </>
                              )}

                              {permissions.publish &&
                                area.active &&
                                area.publishStatus === "DRAFT" && (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    disabled={!cat.active || cat.publishStatus !== "LIVE"}
                                    title={
                                      cat.publishStatus !== "LIVE"
                                        ? "Publish parent category first"
                                        : "Publish area"
                                    }
                                    onClick={() => openStatusConfirm("area", area, "PUBLISH")}
                                    className="h-7 px-2.5 text-xs gap-1 text-emerald-700 border-emerald-200 hover:bg-emerald-50"
                                  >
                                    <Globe className="h-3.5 w-3.5" />
                                    Publish
                                  </Button>
                                )}

                              {permissions.unpublish &&
                                area.active &&
                                area.publishStatus === "LIVE" && (
                                  <Button
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => openStatusConfirm("area", area, "UNPUBLISH")}
                                    className="h-7 px-2.5 text-xs gap-1"
                                  >
                                    <GlobeLock className="h-3.5 w-3.5" />
                                    Unpublish
                                  </Button>
                                )}

                              {permissions.archive && area.active && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => openStatusConfirm("area", area, "ARCHIVE")}
                                  className="h-7 px-2 text-xs text-text-muted hover:text-red-600"
                                  title="Archive area"
                                >
                                  <Archive className="h-3.5 w-3.5" />
                                </Button>
                              )}

                              {permissions.archive && !area.active && (
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => openStatusConfirm("area", area, "RESTORE")}
                                  className="h-7 px-2.5 text-xs gap-1"
                                >
                                  <RotateCcw className="h-3.5 w-3.5" />
                                  Restore
                                </Button>
                              )}

                              {permissions.archive &&
                                area.jobTitlesCount === 0 &&
                                area.questionsCount === 0 &&
                                area.skillsCount === 0 && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => openStatusConfirm("area", area, "DELETE")}
                                    className="h-7 px-2 text-xs text-red-600 hover:bg-red-50"
                                    title="Delete empty area"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </Button>
                                )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Category Create/Edit Modal */}
      <CategoryFormModal
        open={categoryModal.open}
        category={categoryModal.editing}
        defaultDisplayOrder={nextCategoryOrder}
        onClose={() => setCategoryModal({ open: false, editing: null })}
        onSuccess={() => {
          setCategoryModal({ open: false, editing: null });
          toast({ title: "Saved", description: "Category saved successfully." });
          void fetchCategories();
        }}
      />

      {/* Area Create/Edit Modal */}
      <AreaFormModal
        open={areaModal.open}
        category={areaModal.category}
        area={areaModal.editing}
        defaultDisplayOrder={areaModal.defaultOrder ?? 0}
        onClose={() => setAreaModal({ open: false, category: null, editing: null })}
        onSuccess={() => {
          setAreaModal({ open: false, category: null, editing: null });
          toast({ title: "Saved", description: "Area saved successfully." });
          void fetchCategories();
        }}
      />

      {/* Confirm Status / Delete Dialog */}
      <ConfirmDialog
        open={Boolean(pendingAction)}
        title={
          pendingAction
            ? `${pendingAction.action.charAt(0)}${pendingAction.action
                .slice(1)
                .toLowerCase()} ${pendingAction.entity}: ${pendingAction.item.name}`
            : ""
        }
        description={
          pendingAction?.action === "PUBLISH"
            ? "Publishing makes this item eligible for the candidate catalog once it has live content."
            : pendingAction?.action === "UNPUBLISH"
            ? "Unpublishing moves this item back to Draft and hides it from new candidate assessments."
            : pendingAction?.action === "ARCHIVE"
            ? "Archiving hides this item from candidates and default admin views. Existing assessments remain intact."
            : pendingAction?.action === "RESTORE"
            ? "Restoring brings this item back as a Draft."
            : "This permanently deletes this empty item."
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
        {pendingAction?.entity === "category" &&
          pendingAction.action === "PUBLISH" &&
          pendingAction.item.draftAreasCount > 0 && (
            <label className="flex items-center gap-2 rounded-card border border-blue-100 bg-blue-50/50 p-3 text-xs text-text cursor-pointer">
              <input
                type="checkbox"
                checked={alsoDraftAreas}
                onChange={(e) => setAlsoDraftAreas(e.target.checked)}
                className="h-4 w-4 rounded border-border text-brand-600"
              />
              Also publish {pendingAction.item.draftAreasCount} draft area(s) in this category
            </label>
          )}

        {pendingAction?.impact && (
          <div className="rounded-card border border-border bg-surface-muted/60 p-3 text-xs space-y-1">
            <p className="font-semibold text-text">Impact summary</p>
            {pendingAction.entity === "category" && (
              <p className="text-text-muted">
                Areas: {pendingAction.impact.childAreasCount} total (
                {pendingAction.impact.liveChildAreasCount} live)
              </p>
            )}
            <p className="text-text-muted">
              Job titles: {pendingAction.impact.jobTitlesCount} total (
              {pendingAction.impact.liveJobTitlesCount} live)
            </p>
            <p className="text-text-muted">
              Live questions: {pendingAction.impact.liveQuestionsCount} · Library JDs:{" "}
              {pendingAction.impact.libraryJdsCount}
            </p>
            <p className="text-text-muted">
              Active assessments: {pendingAction.impact.activeAssessmentsCount}
            </p>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
