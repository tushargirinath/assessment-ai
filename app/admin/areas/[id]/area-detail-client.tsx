"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  Briefcase,
  Edit3,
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
import { AreaFormModal } from "@/components/admin/CatalogForms";
import type { AdminPermissionsSummary } from "@/lib/admin/permissions";
import type {
  AdminAreaDTO,
  AdminAuditEntryDTO,
  AdminCatalogImpactDTO,
} from "@/lib/admin/dto/catalog";
import type { AdminJobTitleDTO } from "@/lib/admin/dto/jobTitles";

export interface AreaDetailClientProps {
  initialArea: AdminAreaDTO;
  initialImpact: AdminCatalogImpactDTO;
  initialAudit: AdminAuditEntryDTO[];
  initialJobTitles: AdminJobTitleDTO[];
  permissions: AdminPermissionsSummary;
  adminUserId: string;
}

export function AreaDetailClient({
  initialArea,
  initialImpact,
  initialAudit,
  initialJobTitles,
  permissions,
  adminUserId,
}: AreaDetailClientProps) {
  const router = useRouter();
  const { toast } = useToast();
  const [area, setArea] = React.useState(initialArea);
  const [impact, setImpact] = React.useState(initialImpact);
  const [audit, setAudit] = React.useState(initialAudit);

  const [editOpen, setEditOpen] = React.useState(false);
  const [confirmAction, setConfirmAction] = React.useState<
    "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE" | "DELETE" | null
  >(null);
  const [loading, setLoading] = React.useState(false);

  const reload = React.useCallback(async () => {
    const res = await fetch(`/api/admin/areas/${area.id}`);
    if (res.ok) {
      const data = await res.json();
      setArea(data.area);
      setImpact(data.impact);
      setAudit(data.audit ?? []);
    }
  }, [area.id]);

  const canEdit =
    permissions.editAny ||
    (permissions.editOwnDraft &&
      area.publishStatus === "DRAFT" &&
      area.createdBy === adminUserId);

  const canDelete =
    permissions.archive &&
    area.jobTitlesCount === 0 &&
    area.questionsCount === 0 &&
    area.skillsCount === 0;

  const isEmptyWarning =
    area.active &&
    area.publishStatus === "LIVE" &&
    ((area.assessmentClassification === "ROLE_BASED" &&
      area.liveJobTitlesCount === 0) ||
      (area.assessmentClassification === "GENERAL" &&
        area.liveQuestionsCount === 0));

  const handleConfirm = async () => {
    if (!confirmAction) return;
    setLoading(true);
    try {
      if (confirmAction === "DELETE") {
        const res = await fetch(`/api/admin/areas/${area.id}`, {
          method: "DELETE",
        });
        const data = await res.json();
        if (!res.ok) {
          toast({ title: "Delete failed", description: data.error, variant: "error" });
          return;
        }
        toast({ title: "Deleted", description: "Area deleted." });
        router.push(`/admin/categories/${area.categoryId}`);
        return;
      }

      const res = await fetch(`/api/admin/areas/${area.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: confirmAction,
          expectedUpdatedAt: area.updatedAt,
          confirmName: impact.requiresConfirmName ? area.name : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({ title: "Action failed", description: data.error, variant: "error" });
        return;
      }
      toast({ title: "Updated", description: "Area status updated." });
      setConfirmAction(null);
      await reload();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={area.name}
        description={area.description ?? "No description provided."}
        breadcrumbs={[
          { label: "Categories", href: "/admin/categories" },
          {
            label: area.categoryName ?? "Category",
            href: `/admin/categories/${area.categoryId}`,
          },
          { label: area.name },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/admin/job-titles?area=${area.id}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-input border border-border bg-white px-3 text-xs font-medium text-text hover:bg-slate-50"
            >
              <Briefcase className="h-3.5 w-3.5 text-brand-600" />
              Manage job titles ({area.jobTitlesCount})
            </Link>
            <Link
              href={`/admin/questions?areaId=${area.id}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-input border border-border bg-white px-3 text-xs font-medium text-text hover:bg-slate-50"
            >
              View questions
            </Link>
            {canEdit && area.active && (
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
            {permissions.publish && area.active && area.publishStatus === "DRAFT" && (
              <Button
                size="sm"
                disabled={
                  !area.categoryActive || area.categoryPublishStatus !== "LIVE"
                }
                title={
                  area.categoryPublishStatus !== "LIVE"
                    ? "Publish parent category first"
                    : "Publish area"
                }
                onClick={() => setConfirmAction("PUBLISH")}
                className="gap-1.5"
              >
                <Globe className="h-4 w-4" />
                Publish
              </Button>
            )}
            {permissions.unpublish && area.active && area.publishStatus === "LIVE" && (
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
            {permissions.archive && area.active && (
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
            {permissions.archive && !area.active && (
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
            {canDelete && (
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2 rounded-card border border-border bg-white p-5 shadow-card space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge publishStatus={area.publishStatus} active={area.active} />
            <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
              {area.assessmentClassification === "GENERAL"
                ? "General topic"
                : "Job-based"}
            </span>
            {isEmptyWarning && (
              <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800">
                Hidden from candidates (no live{" "}
                {area.assessmentClassification === "GENERAL"
                  ? "questions"
                  : "job titles"}
                )
              </span>
            )}
          </div>

          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-sm">
            <div>
              <dt className="text-xs text-text-muted">Slug</dt>
              <dd className="font-mono text-xs text-text mt-0.5">{area.slug}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Display order</dt>
              <dd className="text-text mt-0.5">{area.displayOrder}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Created by</dt>
              <dd className="text-text mt-0.5">{area.createdByLabel}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Last updated by</dt>
              <dd className="text-text mt-0.5">
                {area.updatedByLabel}
                {area.updatedAt
                  ? ` (${new Date(area.updatedAt).toLocaleString()})`
                  : ""}
              </dd>
            </div>
          </dl>
        </div>

        <div className="rounded-card border border-border bg-white p-5 shadow-card space-y-2 text-sm">
          <h2 className="text-sm font-semibold text-text">Content summary</h2>
          <p className="text-xs text-text-muted">
            Job titles: <strong className="text-text">{area.jobTitlesCount}</strong> (
            {area.liveJobTitlesCount} live)
          </p>
          <p className="text-xs text-text-muted">
            Questions: <strong className="text-text">{area.questionsCount}</strong> (
            {area.liveQuestionsCount} live)
          </p>
          <p className="text-xs text-text-muted">
            Skills: <strong className="text-text">{area.skillsCount}</strong>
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

      {/* Job Titles Section */}
      {area.assessmentClassification === "ROLE_BASED" && (
        <div className="rounded-card border border-border bg-white shadow-card">
          <div className="border-b border-border px-5 py-3.5 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-text">
              Job titles ({initialJobTitles.length})
            </h2>
            <Link
              href={`/admin/job-titles?area=${area.id}`}
              className="text-xs font-medium text-brand-600 hover:underline"
            >
              Open in Job titles →
            </Link>
          </div>
          {initialJobTitles.length === 0 ? (
            <div className="p-6 text-sm text-text-muted">
              No job titles have been added to this area yet.
            </div>
          ) : (
            <div className="divide-y divide-border/70">
              {initialJobTitles.map((jt) => (
                <div
                  key={jt.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 hover:bg-blue-50/30"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <Link
                        href={`/admin/job-titles/${jt.id}`}
                        className="text-sm font-medium text-text hover:text-brand-600"
                      >
                        {jt.name}
                      </Link>
                      <StatusBadge
                        publishStatus={jt.publishStatus}
                        active={jt.active}
                      />
                    </div>
                    <p className="text-xs text-text-muted mt-0.5">
                      {jt.assessmentFlowLabel} · {jt.skillsCount} skills ·{" "}
                      {jt.libraryJdsCount} library JDs · {jt.questionCoverageCount}{" "}
                      question links
                    </p>
                  </div>
                  <Link
                    href={`/admin/job-titles/${jt.id}`}
                    className="text-xs font-medium text-brand-600 hover:underline"
                  >
                    View job title
                  </Link>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {permissions.viewAudit && (
        <div className="rounded-card border border-border bg-white shadow-card">
          <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
            <h2 className="text-sm font-semibold text-text">Activity</h2>
            <Link
              href={`/admin/audit?entityType=AREA&entityId=${encodeURIComponent(area.id)}`}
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
                <div
                  key={entry.id}
                  className="px-5 py-3 text-xs flex items-center justify-between gap-3"
                >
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

      <AreaFormModal
        open={editOpen}
        category={{
          id: area.categoryId,
          name: area.categoryName ?? "Category",
          kind: area.categoryKind ?? "JOB_TRACK",
        }}
        area={area}
        onClose={() => setEditOpen(false)}
        onSuccess={() => {
          setEditOpen(false);
          toast({ title: "Saved", description: "Area updated." });
          void reload();
        }}
      />

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={
          confirmAction
            ? `${confirmAction.charAt(0)}${confirmAction.slice(1).toLowerCase()} area`
            : ""
        }
        description="Confirm this status change for this area."
        destructive={confirmAction === "ARCHIVE" || confirmAction === "DELETE"}
        loading={loading}
        confirmTextMatch={
          (confirmAction === "UNPUBLISH" || confirmAction === "ARCHIVE") &&
          impact.requiresConfirmName
            ? area.name
            : undefined
        }
        onConfirm={handleConfirm}
        onCancel={() => setConfirmAction(null)}
      />
    </div>
  );
}
