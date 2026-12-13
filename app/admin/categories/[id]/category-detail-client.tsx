"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  Edit3,
  FolderPlus,
  Globe,
  GlobeLock,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/admin/PageHeader";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { useToast } from "@/components/admin/Toast";
import { AreaFormModal, CategoryFormModal } from "@/components/admin/CatalogForms";
import type { AdminPermissionsSummary } from "@/lib/admin/permissions";
import type {
  AdminAuditEntryDTO,
  AdminCatalogImpactDTO,
  AdminCategoryDTO,
} from "@/lib/admin/dto/catalog";

export interface CategoryDetailClientProps {
  initialCategory: AdminCategoryDTO;
  initialImpact: AdminCatalogImpactDTO;
  initialAudit: AdminAuditEntryDTO[];
  permissions: AdminPermissionsSummary;
  adminUserId: string;
}

export function CategoryDetailClient({
  initialCategory,
  initialImpact,
  initialAudit,
  permissions,
  adminUserId,
}: CategoryDetailClientProps) {
  const router = useRouter();
  const { toast } = useToast();
  const [category, setCategory] = React.useState(initialCategory);
  const [impact, setImpact] = React.useState(initialImpact);
  const [audit, setAudit] = React.useState(initialAudit);

  const [editOpen, setEditOpen] = React.useState(false);
  const [addAreaOpen, setAddAreaOpen] = React.useState(false);
  const [confirmAction, setConfirmAction] = React.useState<
    "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE" | "DELETE" | null
  >(null);
  const [alsoDraftAreas, setAlsoDraftAreas] = React.useState(false);
  const [loading, setLoading] = React.useState(false);

  const reload = React.useCallback(async () => {
    const res = await fetch(`/api/admin/categories/${category.id}`);
    if (res.ok) {
      const data = await res.json();
      setCategory(data.category);
      setImpact(data.impact);
      setAudit(data.audit ?? []);
    }
  }, [category.id]);

  const canEdit =
    permissions.editAny ||
    (permissions.editOwnDraft &&
      category.publishStatus === "DRAFT" &&
      category.createdBy === adminUserId);

  const handleConfirm = async () => {
    if (!confirmAction) return;
    setLoading(true);
    try {
      if (confirmAction === "DELETE") {
        const res = await fetch(`/api/admin/categories/${category.id}`, {
          method: "DELETE",
        });
        const data = await res.json();
        if (!res.ok) {
          toast({ title: "Delete failed", description: data.error, variant: "error" });
          return;
        }
        toast({ title: "Deleted", description: "Category deleted." });
        router.push("/admin/categories");
        return;
      }

      const res = await fetch(`/api/admin/categories/${category.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: confirmAction,
          alsoDraftAreas: confirmAction === "PUBLISH" ? alsoDraftAreas : undefined,
          expectedUpdatedAt: category.updatedAt,
          confirmName: impact.requiresConfirmName ? category.name : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({ title: "Action failed", description: data.error, variant: "error" });
        return;
      }
      toast({ title: "Updated", description: "Category status updated." });
      setConfirmAction(null);
      await reload();
    } finally {
      setLoading(false);
    }
  };

  const areas = category.areas ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        title={category.name}
        description={category.description ?? "No description provided."}
        breadcrumbs={[
          { label: "Categories", href: "/admin/categories" },
          { label: category.name },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {permissions.create && category.active && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setAddAreaOpen(true)}
                className="gap-1.5"
              >
                <FolderPlus className="h-4 w-4" />
                Add area
              </Button>
            )}
            {canEdit && category.active && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setEditOpen(true)}
                className="gap-1.5"
              >
                <Edit3 className="h-4 w-4" />
                Edit
              </Button>
            )}
            {permissions.publish && category.active && category.publishStatus === "DRAFT" && (
              <Button
                size="sm"
                onClick={() => setConfirmAction("PUBLISH")}
                className="gap-1.5"
              >
                <Globe className="h-4 w-4" />
                Publish
              </Button>
            )}
            {permissions.unpublish && category.active && category.publishStatus === "LIVE" && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setConfirmAction("UNPUBLISH")}
                className="gap-1.5"
              >
                <GlobeLock className="h-4 w-4" />
                Unpublish
              </Button>
            )}
            {permissions.archive && category.active && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setConfirmAction("ARCHIVE")}
                className="gap-1.5 text-red-600 border-red-200 hover:bg-red-50"
              >
                <Archive className="h-4 w-4" />
                Archive
              </Button>
            )}
            {permissions.archive && !category.active && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setConfirmAction("RESTORE")}
                className="gap-1.5"
              >
                <RotateCcw className="h-4 w-4" />
                Restore
              </Button>
            )}
            {permissions.archive && category.areasCount === 0 && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setConfirmAction("DELETE")}
                className="gap-1.5 text-red-600 border-red-200 hover:bg-red-50"
              >
                <Trash2 className="h-4 w-4" />
                Delete
              </Button>
            )}
          </div>
        }
      />

      {/* Metadata + Counts */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2 rounded-card border border-border bg-white p-5 shadow-card space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge publishStatus={category.publishStatus} active={category.active} />
            <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
              {category.kind === "TOPIC_TRACK" ? "Topic track" : "Job track"}
            </span>
            {category.active &&
              category.publishStatus === "LIVE" &&
              category.liveAreasCount === 0 && (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                  Hidden from candidates (no live areas)
                </span>
              )}
          </div>

          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-sm">
            <div>
              <dt className="text-xs text-text-muted">Slug</dt>
              <dd className="font-mono text-xs text-text mt-0.5">{category.slug}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Display order</dt>
              <dd className="text-text mt-0.5">{category.displayOrder}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Created by</dt>
              <dd className="text-text mt-0.5">{category.createdByLabel}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Last updated by</dt>
              <dd className="text-text mt-0.5">
                {category.updatedByLabel}
                {category.updatedAt
                  ? ` (${new Date(category.updatedAt).toLocaleString()})`
                  : ""}
              </dd>
            </div>
          </dl>
        </div>

        <div className="rounded-card border border-border bg-white p-5 shadow-card space-y-2 text-sm">
          <h2 className="text-sm font-semibold text-text">Catalog impact</h2>
          <p className="text-xs text-text-muted">
            Areas: <strong className="text-text">{impact.childAreasCount}</strong> (
            {impact.liveChildAreasCount} live)
          </p>
          <p className="text-xs text-text-muted">
            Job titles: <strong className="text-text">{impact.jobTitlesCount}</strong> (
            {impact.liveJobTitlesCount} live)
          </p>
          <p className="text-xs text-text-muted">
            Live questions: <strong className="text-text">{impact.liveQuestionsCount}</strong>
          </p>
          <p className="text-xs text-text-muted">
            Library JDs: <strong className="text-text">{impact.libraryJdsCount}</strong>
          </p>
          <p className="text-xs text-text-muted">
            Active assessments:{" "}
            <strong className="text-text">{impact.activeAssessmentsCount}</strong>
          </p>
        </div>
      </div>

      {/* Areas List */}
      <div className="rounded-card border border-border bg-white shadow-card">
        <div className="border-b border-border px-5 py-3.5 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-text">
            Areas in this category ({areas.length})
          </h2>
        </div>
        {areas.length === 0 ? (
          <div className="p-6 text-sm text-text-muted">
            No areas have been added to this category yet.
          </div>
        ) : (
          <div className="divide-y divide-border/70">
            {areas.map((area) => (
              <div
                key={area.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 hover:bg-blue-50/30"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <Link
                      href={`/admin/areas/${area.id}`}
                      className="text-sm font-medium text-text hover:text-brand-600"
                    >
                      {area.name}
                    </Link>
                    <StatusBadge publishStatus={area.publishStatus} active={area.active} />
                  </div>
                  <p className="text-xs text-text-muted mt-0.5">
                    /{area.slug} · {area.jobTitlesCount} job titles ({area.liveJobTitlesCount}{" "}
                    live) · {area.questionsCount} questions
                  </p>
                </div>
                <Link
                  href={`/admin/areas/${area.id}`}
                  className="text-xs font-medium text-brand-600 hover:underline"
                >
                  View area
                </Link>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Activity (ADMIN_FULL only) */}
      {permissions.viewAudit && (
        <div className="rounded-card border border-border bg-white shadow-card">
          <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
            <h2 className="text-sm font-semibold text-text">Activity</h2>
            <Link
              href={`/admin/audit?entityType=CATEGORY&entityId=${encodeURIComponent(category.id)}`}
              className="text-xs font-medium text-brand-600 hover:underline"
            >
              View in audit log
            </Link>
          </div>
          {audit.length === 0 ? (
            <div className="p-6 text-sm text-text-muted">No recorded activity yet.</div>
          ) : (
            <div className="divide-y divide-border/70">
              {audit.map((entry) => (
                <div key={entry.id} className="px-5 py-3 text-xs flex items-center justify-between gap-3">
                  <div>
                    <span className="font-medium text-text">{entry.action}</span>{" "}
                    <span className="text-text-muted">by {entry.adminLabel}</span>
                  </div>
                  <span className="text-text-muted">
                    {new Date(entry.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <CategoryFormModal
        open={editOpen}
        category={category}
        onClose={() => setEditOpen(false)}
        onSuccess={() => {
          setEditOpen(false);
          toast({ title: "Saved", description: "Category updated." });
          void reload();
        }}
      />

      <AreaFormModal
        open={addAreaOpen}
        category={{ id: category.id, name: category.name, kind: category.kind }}
        defaultDisplayOrder={areas.length}
        onClose={() => setAddAreaOpen(false)}
        onSuccess={() => {
          setAddAreaOpen(false);
          toast({ title: "Created", description: "Area created as draft." });
          void reload();
        }}
      />

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={
          confirmAction
            ? `${confirmAction.charAt(0)}${confirmAction.slice(1).toLowerCase()} category`
            : ""
        }
        description="Confirm this status change for this category."
        destructive={confirmAction === "ARCHIVE" || confirmAction === "DELETE"}
        loading={loading}
        confirmTextMatch={
          (confirmAction === "UNPUBLISH" || confirmAction === "ARCHIVE") &&
          impact.requiresConfirmName
            ? category.name
            : undefined
        }
        onConfirm={handleConfirm}
        onCancel={() => setConfirmAction(null)}
      >
        {confirmAction === "PUBLISH" && category.draftAreasCount > 0 && (
          <label className="flex items-center gap-2 rounded-card border border-blue-100 bg-blue-50/50 p-3 text-xs text-text cursor-pointer">
            <input
              type="checkbox"
              checked={alsoDraftAreas}
              onChange={(e) => setAlsoDraftAreas(e.target.checked)}
              className="h-4 w-4 rounded border-border text-brand-600"
            />
            Also publish {category.draftAreasCount} draft area(s) in this category
          </label>
        )}
      </ConfirmDialog>
    </div>
  );
}
