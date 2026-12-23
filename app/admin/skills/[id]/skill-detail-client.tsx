"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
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
import {
  SkillFormModal,
  type SkillAreaOption,
} from "@/components/admin/SkillFormModal";
import type { AdminPermissionsSummary } from "@/lib/admin/permissions";
import type {
  AdminSkillAuditEntryDTO,
  AdminSkillDTO,
  AdminSkillImpactDTO,
} from "@/lib/admin/dto/skills";

export interface SkillDetailClientProps {
  initialSkill: AdminSkillDTO;
  initialImpact: AdminSkillImpactDTO;
  initialAudit: AdminSkillAuditEntryDTO[];
  groups: string[];
  areas: SkillAreaOption[];
  permissions: AdminPermissionsSummary;
  adminUserId: string;
}

export function SkillDetailClient({
  initialSkill,
  initialImpact,
  initialAudit,
  groups,
  areas,
  permissions,
  adminUserId,
}: SkillDetailClientProps) {
  const router = useRouter();
  const { toast } = useToast();

  const [skill, setSkill] = React.useState(initialSkill);
  const [impact, setImpact] = React.useState(initialImpact);
  const [audit, setAudit] = React.useState(initialAudit);
  const [editOpen, setEditOpen] = React.useState(false);
  const [confirmAction, setConfirmAction] = React.useState<
    "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE" | "DELETE" | null
  >(null);
  const [loading, setLoading] = React.useState(false);

  const reload = React.useCallback(async () => {
    const res = await fetch(`/api/admin/skills/${skill.id}`);
    if (res.ok) {
      const data = await res.json();
      setSkill(data.skill);
      setImpact(data.impact);
      setAudit(data.audit ?? []);
    }
  }, [skill.id]);

  const canEdit =
    permissions.editAny ||
    (permissions.editOwnDraft &&
      skill.publishStatus === "DRAFT" &&
      skill.createdBy === adminUserId);

  const canDelete =
    canEdit &&
    skill.publishStatus === "DRAFT" &&
    skill.publishedAt === null &&
    impact.jobTitlesCount === 0 &&
    impact.libraryJdsCount === 0 &&
    impact.candidateJdsCount === 0 &&
    impact.mcqQuestionsCount === 0 &&
    impact.codingQuestionsCount === 0 &&
    impact.activeAssessmentsCount === 0 &&
    impact.completedAssessmentsCount === 0;

  const handleConfirm = async () => {
    if (!confirmAction) return;
    setLoading(true);
    try {
      if (confirmAction === "DELETE") {
        const res = await fetch(`/api/admin/skills/${skill.id}`, {
          method: "DELETE",
        });
        const data = await res.json();
        if (!res.ok) {
          toast({ title: "Delete failed", description: data.error, variant: "error" });
          return;
        }
        toast({ title: "Deleted", description: "Skill deleted." });
        router.push("/admin/skills");
        return;
      }

      const res = await fetch(`/api/admin/skills/${skill.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: confirmAction,
          expectedUpdatedAt: skill.updatedAt,
          confirmName: impact.requiresConfirmName ? skill.name : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({ title: "Action failed", description: data.error, variant: "error" });
        return;
      }
      toast({ title: "Updated", description: "Skill status updated." });
      setConfirmAction(null);
      await reload();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={skill.name}
        description={skill.description ?? "No description provided."}
        breadcrumbs={[
          { label: "Skills", href: "/admin/skills" },
          { label: skill.name },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/admin/questions?skillId=${skill.id}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-input border border-border bg-white px-3 text-xs font-medium text-text hover:bg-slate-50"
            >
              View questions
            </Link>
            <StatusBadge
              publishStatus={skill.publishStatus}
              active={skill.active}
            />
            {canEdit && skill.active && (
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
            {permissions.publish &&
              skill.active &&
              skill.publishStatus === "DRAFT" && (
                <Button
                  size="sm"
                  onClick={() => setConfirmAction("PUBLISH")}
                  className="gap-1.5"
                >
                  <Globe className="h-4 w-4" />
                  Publish
                </Button>
              )}
            {permissions.unpublish &&
              skill.active &&
              skill.publishStatus === "LIVE" && (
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
            {permissions.archive && skill.active && (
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
            {permissions.archive && !skill.active && (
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
          <h2 className="text-sm font-semibold text-text">Skill metadata</h2>
          <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-sm">
            <div>
              <dt className="text-xs text-text-muted">Slug</dt>
              <dd className="font-mono text-xs text-text mt-0.5">{skill.slug}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Normalized name</dt>
              <dd className="font-mono text-xs text-text mt-0.5">
                {skill.normalizedName}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Group</dt>
              <dd className="text-text mt-0.5">{skill.groupName ?? "None"}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Area</dt>
              <dd className="text-text mt-0.5">
                {skill.areaName ?? "Cross-area"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Created by</dt>
              <dd className="text-text mt-0.5">{skill.createdByLabel}</dd>
            </div>
            <div>
              <dt className="text-xs text-text-muted">Last updated by</dt>
              <dd className="text-text mt-0.5">
                {skill.updatedByLabel}
                {skill.updatedAt
                  ? ` (${new Date(skill.updatedAt).toLocaleString()})`
                  : ""}
              </dd>
            </div>
          </dl>
        </div>

        <div className="rounded-card border border-border bg-white p-5 shadow-card space-y-2 text-xs">
          <h2 className="text-sm font-semibold text-text">Usage summary</h2>
          <p className="text-text-muted">
            Job titles: <strong className="text-text">{impact.jobTitlesCount}</strong>
          </p>
          <p className="text-text-muted">
            Library JDs: <strong className="text-text">{impact.libraryJdsCount}</strong>{" "}
            · Candidate-created JDs:{" "}
            <strong className="text-text">{impact.candidateJdsCount}</strong>
          </p>
          <p className="text-text-muted">
            Questions: <strong className="text-text">{impact.mcqQuestionsCount}</strong>{" "}
            MCQ · <strong className="text-text">{impact.codingQuestionsCount}</strong>{" "}
            coding
          </p>
          {(impact.ineligibleMcqQuestionsCount > 0 ||
            impact.ineligibleCodingQuestionsCount > 0) && (
            <p className="font-medium text-slate-800">
              Sole Live skill for {impact.ineligibleMcqQuestionsCount} MCQ and{" "}
              {impact.ineligibleCodingQuestionsCount} coding question(s)
            </p>
          )}
          <p className="text-text-muted">
            Active assessments:{" "}
            <strong className="text-text">{impact.activeAssessmentsCount}</strong> ·
            Completed:{" "}
            <strong className="text-text">{impact.completedAssessmentsCount}</strong>
          </p>
        </div>
      </div>

      {/* Job Titles Using This Skill */}
      <div className="rounded-card border border-border bg-white shadow-card">
        <div className="border-b border-border px-5 py-3.5">
          <h2 className="text-sm font-semibold text-text">
            Job titles using this skill ({impact.jobTitlesCount})
          </h2>
        </div>
        {impact.jobTitlesSample.length === 0 ? (
          <div className="p-6 text-sm text-text-muted">
            No job titles reference this skill yet.
          </div>
        ) : (
          <div className="flex flex-wrap gap-2 p-5">
            {impact.jobTitlesSample.map((jt) => (
              <Link
                key={jt.id}
                href={`/admin/job-titles/${jt.id}`}
                className="rounded-full border border-blue-200 bg-blue-50 px-3 py-1 text-xs font-medium text-brand-700 hover:bg-blue-100"
              >
                {jt.name}
              </Link>
            ))}
            {impact.jobTitlesCount > impact.jobTitlesSample.length && (
              <span className="px-2 py-1 text-xs text-text-muted">
                +{impact.jobTitlesCount - impact.jobTitlesSample.length} more
              </span>
            )}
          </div>
        )}
      </div>

      {permissions.viewAudit && (
        <div className="rounded-card border border-border bg-white shadow-card">
          <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
            <h2 className="text-sm font-semibold text-text">Activity</h2>
            <Link
              href={`/admin/audit?entityType=SKILL&entityId=${encodeURIComponent(skill.id)}`}
              className="text-xs font-medium text-brand-600 hover:underline"
            >
              View in audit log
            </Link>
          </div>
          {audit.length === 0 ? (
            <div className="p-6 text-sm text-text-muted">
              No recorded activity yet.
            </div>
          ) : (
            <div className="divide-y divide-border/70">
              {audit.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between gap-3 px-5 py-3 text-xs"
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

      <SkillFormModal
        open={editOpen}
        skill={skill}
        groups={groups}
        areas={areas}
        onClose={() => setEditOpen(false)}
        onSuccess={() => {
          setEditOpen(false);
          toast({ title: "Saved", description: "Skill updated." });
          void reload();
        }}
      />

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={
          confirmAction
            ? `${confirmAction.charAt(0)}${confirmAction
                .slice(1)
                .toLowerCase()} skill`
            : ""
        }
        description="Confirm this status change for this skill."
        destructive={confirmAction === "ARCHIVE" || confirmAction === "DELETE"}
        loading={loading}
        confirmTextMatch={
          (confirmAction === "UNPUBLISH" || confirmAction === "ARCHIVE") &&
          impact.requiresConfirmName
            ? skill.name
            : undefined
        }
        onConfirm={handleConfirm}
        onCancel={() => setConfirmAction(null)}
      >
        {(confirmAction === "UNPUBLISH" ||
          confirmAction === "ARCHIVE" ||
          confirmAction === "DELETE") && (
          <div className="space-y-1 rounded-card border border-border bg-surface-muted/60 p-3 text-xs">
            <p className="font-semibold text-text">Impact summary</p>
            <p className="text-text-muted">
              Job titles: {impact.jobTitlesCount} · Library JDs:{" "}
              {impact.libraryJdsCount} · Candidate-created JDs:{" "}
              {impact.candidateJdsCount}
            </p>
            <p className="text-text-muted">
              Ineligible if unpublished/archived:{" "}
              {impact.ineligibleMcqQuestionsCount} MCQ ·{" "}
              {impact.ineligibleCodingQuestionsCount} coding
            </p>
            <p className="text-text-muted">
              Active assessments: {impact.activeAssessmentsCount} · Completed:{" "}
              {impact.completedAssessmentsCount}
            </p>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
