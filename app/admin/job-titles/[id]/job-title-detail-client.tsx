"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  AlertOctagon,
  AlertTriangle,
  Archive,
  CheckCircle2,
  Globe,
  GlobeLock,
  RotateCcw,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/admin/PageHeader";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { JobTitleSkillsTab } from "@/components/admin/JobTitleSkillsTab";
import { useToast } from "@/components/admin/Toast";
import { FLOW_LABELS, JOB_TITLE_FLOW_DESCRIPTIONS } from "@/lib/labels";
import type { AdminPermissionsSummary } from "@/lib/admin/permissions";
import type { AdminJobTitleSkillsResult } from "@/lib/admin/dto/skills";
import type {
  AdminJobTitleAuditEntryDTO,
  AdminJobTitleDTO,
  AdminJobTitleImpactDTO,
  AdminJobTitleReadinessDTO,
  JobTitleAssessmentFlow,
} from "@/lib/admin/dto/jobTitles";

const FLOW_OPTIONS: JobTitleAssessmentFlow[] = [
  "BASIC_MCQ",
  "BASIC_SKILLS_MCQ",
  "CODING",
];

const OverviewEditSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(80, "Name must be at most 80 characters")
    .refine((v) => !/[<>]/.test(v), "Name cannot contain HTML"),
  slug: z.string().trim().optional(),
  assessmentFlow: z.enum(["BASIC_MCQ", "BASIC_SKILLS_MCQ", "CODING"]),
  description: z
    .string()
    .max(300, "Description must be at most 300 characters")
    .refine((v) => !/[<>]/.test(v), "Description cannot contain HTML")
    .optional(),
});

type OverviewEditValues = z.infer<typeof OverviewEditSchema>;

export interface JobTitleDetailClientProps {
  initialJobTitle: AdminJobTitleDTO;
  initialReadiness: AdminJobTitleReadinessDTO;
  initialImpact: AdminJobTitleImpactDTO;
  initialAudit: AdminJobTitleAuditEntryDTO[];
  initialSkills: AdminJobTitleSkillsResult;
  permissions: AdminPermissionsSummary;
  adminUserId: string;
}

type TabKey = "overview" | "jds" | "skills" | "questions";

export function JobTitleDetailClient({
  initialJobTitle,
  initialReadiness,
  initialImpact,
  initialAudit,
  initialSkills,
  permissions,
  adminUserId,
}: JobTitleDetailClientProps) {
  const router = useRouter();
  const { toast } = useToast();

  const [jobTitle, setJobTitle] = React.useState(initialJobTitle);
  const [readiness, setReadiness] = React.useState(initialReadiness);
  const [impact, setImpact] = React.useState(initialImpact);
  const [audit, setAudit] = React.useState(initialAudit);
  const [activeTab, setActiveTab] = React.useState<TabKey>("overview");

  const [confirmStatus, setConfirmStatus] = React.useState<
    "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE" | "DELETE" | null
  >(null);
  const [statusLoading, setStatusLoading] = React.useState(false);

  const [pendingFlowConfirm, setPendingFlowConfirm] = React.useState<{
    values: OverviewEditValues;
    newReadiness: AdminJobTitleReadinessDTO;
  } | null>(null);
  const [flowSaving, setFlowSaving] = React.useState(false);

  const canEdit =
    permissions.editAny ||
    (permissions.editOwnDraft &&
      jobTitle.publishStatus === "DRAFT" &&
      jobTitle.createdBy === adminUserId);

  const canDelete =
    canEdit &&
    jobTitle.publishStatus === "DRAFT" &&
    jobTitle.publishedAt === null &&
    impact.libraryJdsCount === 0 &&
    impact.candidateJdsCount === 0 &&
    impact.skillsCount === 0 &&
    impact.questionLinksCount === 0 &&
    impact.codingQuestionLinksCount === 0 &&
    impact.activeAssessmentsCount === 0 &&
    impact.completedAssessmentsCount === 0;

  const slugLocked = Boolean(jobTitle.publishedAt);

  const {
    register,
    handleSubmit,
    watch,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<OverviewEditValues>({
    resolver: zodResolver(OverviewEditSchema),
    defaultValues: {
      name: jobTitle.name,
      slug: jobTitle.slug,
      assessmentFlow: jobTitle.assessmentFlow,
      description: jobTitle.description ?? "",
    },
  });

  const watchedFlow = watch("assessmentFlow");

  const reload = React.useCallback(async () => {
    const res = await fetch(`/api/admin/job-titles/${jobTitle.id}`);
    if (res.ok) {
      const data = await res.json();
      setJobTitle(data.jobTitle);
      setReadiness(data.readiness);
      setImpact(data.impact);
      setAudit(data.audit ?? []);
      reset({
        name: data.jobTitle.name,
        slug: data.jobTitle.slug,
        assessmentFlow: data.jobTitle.assessmentFlow,
        description: data.jobTitle.description ?? "",
      });
    }
  }, [jobTitle.id, reset]);

  const submitOverviewEdit = async (values: OverviewEditValues) => {
    const res = await fetch(`/api/admin/job-titles/${jobTitle.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: values.name,
        ...(slugLocked ? {} : { slug: values.slug }),
        description: values.description || null,
        assessmentFlow: values.assessmentFlow,
        expectedUpdatedAt: jobTitle.updatedAt,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast({
        title: "Save failed",
        description: data.error || "Unable to update job title.",
        variant: "error",
      });
      return;
    }
    toast({ title: "Saved", description: "Job title updated successfully." });
    await reload();
  };

  const onSaveOverview = async (values: OverviewEditValues) => {
    if (
      jobTitle.publishStatus === "LIVE" &&
      values.assessmentFlow !== jobTitle.assessmentFlow
    ) {
      try {
        const res = await fetch(
          `/api/admin/job-titles/${jobTitle.id}/readiness?flow=${values.assessmentFlow}`
        );
        const data = await res.json();
        if (res.ok && data.readiness) {
          setPendingFlowConfirm({
            values,
            newReadiness: data.readiness,
          });
          return;
        }
      } catch {
        // Proceed if preview fetch fails
      }
    }
    await submitOverviewEdit(values);
  };

  const handleConfirmFlowChange = async () => {
    if (!pendingFlowConfirm) return;
    setFlowSaving(true);
    try {
      await submitOverviewEdit(pendingFlowConfirm.values);
      setPendingFlowConfirm(null);
    } finally {
      setFlowSaving(false);
    }
  };

  const handleConfirmStatus = async () => {
    if (!confirmStatus) return;
    setStatusLoading(true);
    try {
      if (confirmStatus === "DELETE") {
        const res = await fetch(`/api/admin/job-titles/${jobTitle.id}`, {
          method: "DELETE",
        });
        const data = await res.json();
        if (!res.ok) {
          toast({ title: "Delete failed", description: data.error, variant: "error" });
          return;
        }
        toast({ title: "Deleted", description: "Job title deleted." });
        router.push(`/admin/job-titles?area=${jobTitle.areaOfInterestId}`);
        return;
      }

      const res = await fetch(`/api/admin/job-titles/${jobTitle.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: confirmStatus,
          expectedUpdatedAt: jobTitle.updatedAt,
          confirmName: impact.requiresConfirmName ? jobTitle.name : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({ title: "Action failed", description: data.error, variant: "error" });
        return;
      }
      toast({ title: "Updated", description: "Job title status updated." });
      setConfirmStatus(null);
      await reload();
    } finally {
      setStatusLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title={jobTitle.name}
        description={jobTitle.description ?? "No description provided."}
        breadcrumbs={[
          { label: "Categories", href: "/admin/categories" },
          {
            label: jobTitle.categoryName,
            href: `/admin/categories/${jobTitle.categoryId}`,
          },
          {
            label: jobTitle.areaName,
            href: `/admin/areas/${jobTitle.areaOfInterestId}`,
          },
          { label: jobTitle.name },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge
              publishStatus={jobTitle.publishStatus}
              active={jobTitle.active}
            />
            <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
              {jobTitle.assessmentFlowLabel}
            </span>
            {permissions.publish &&
              jobTitle.active &&
              jobTitle.publishStatus === "DRAFT" && (
                <Button
                  size="sm"
                  onClick={() => setConfirmStatus("PUBLISH")}
                  className="gap-1.5"
                >
                  <Globe className="h-4 w-4" />
                  Publish
                </Button>
              )}
            {permissions.unpublish &&
              jobTitle.active &&
              jobTitle.publishStatus === "LIVE" && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setConfirmStatus("UNPUBLISH")}
                  className="gap-1.5"
                >
                  <GlobeLock className="h-4 w-4" />
                  Unpublish
                </Button>
              )}
            {permissions.archive && jobTitle.active && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setConfirmStatus("ARCHIVE")}
                className="gap-1.5 text-red-600 border-red-200 hover:bg-red-50"
              >
                <Archive className="h-4 w-4" />
                Archive
              </Button>
            )}
            {permissions.archive && !jobTitle.active && (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setConfirmStatus("RESTORE")}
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
                onClick={() => setConfirmStatus("DELETE")}
                className="gap-1.5 text-red-600 border-red-200 hover:bg-red-50"
              >
                <Trash2 className="h-4 w-4" />
                Delete
              </Button>
            )}
          </div>
        }
      />

      {/* Tabs */}
      <div className="border-b border-border flex flex-wrap gap-2">
        {(
          [
            { key: "overview", label: "Overview" },
            {
              key: "jds",
              label: `Job descriptions (${impact.libraryJdsCount})`,
            },
            { key: "skills", label: `Skills (${impact.skillsCount})` },
            {
              key: "questions",
              label: `Questions (${readiness.mcqByDifficulty.total + readiness.codingCount})`,
            },
          ] as Array<{ key: TabKey; label: string }>
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
              activeTab === tab.key
                ? "border-brand-600 text-brand-700"
                : "border-transparent text-text-muted hover:text-text"
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === "overview" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Edit Form */}
          <div className="lg:col-span-2 rounded-card border border-border bg-white p-5 shadow-card">
            <h2 className="text-sm font-semibold text-text mb-4">
              Job title details
            </h2>
            <form onSubmit={handleSubmit(onSaveOverview)} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-text">
                    Name
                  </label>
                  <input
                    type="text"
                    disabled={!canEdit || !jobTitle.active}
                    {...register("name")}
                    className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text disabled:bg-slate-50"
                  />
                  {errors.name && (
                    <p className="mt-1 text-xs text-red-600">
                      {errors.name.message}
                    </p>
                  )}
                </div>

                <div>
                  <label className="mb-1 block text-xs font-medium text-text">
                    Slug
                  </label>
                  <input
                    type="text"
                    disabled={!canEdit || !jobTitle.active || slugLocked}
                    {...register("slug")}
                    className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text disabled:bg-slate-50"
                  />
                  {slugLocked && (
                    <p className="mt-1 text-[11px] text-text-muted">
                      Slug is locked after first publish.
                    </p>
                  )}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-text">
                  Assessment type
                </label>
                <div className="grid grid-cols-1 gap-2">
                  {FLOW_OPTIONS.map((flow) => {
                    const selected = watchedFlow === flow;
                    return (
                      <label
                        key={flow}
                        className={`flex items-start gap-3 rounded-card border p-3 ${
                          selected
                            ? "border-brand-600 bg-blue-50/50"
                            : "border-border bg-white"
                        } ${!canEdit || !jobTitle.active ? "opacity-75" : "cursor-pointer"}`}
                      >
                        <input
                          type="radio"
                          value={flow}
                          disabled={!canEdit || !jobTitle.active}
                          {...register("assessmentFlow")}
                          className="mt-0.5 h-4 w-4 text-brand-600"
                        />
                        <div>
                          <div className="text-sm font-medium text-text">
                            {FLOW_LABELS[flow]}
                          </div>
                          <p className="text-xs text-text-muted">
                            {JOB_TITLE_FLOW_DESCRIPTIONS[flow]}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-text">
                  Description
                </label>
                <textarea
                  rows={3}
                  disabled={!canEdit || !jobTitle.active}
                  {...register("description")}
                  className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text disabled:bg-slate-50"
                />
                {errors.description && (
                  <p className="mt-1 text-xs text-red-600">
                    {errors.description.message}
                  </p>
                )}
              </div>

              <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 border-t border-border pt-3 text-xs">
                <div>
                  <dt className="text-text-muted">Coding mode</dt>
                  <dd className="mt-0.5 font-medium text-text">
                    {jobTitle.supportsCodingMode
                      ? "Enabled (derived from Coding type)"
                      : "Disabled"}
                  </dd>
                </div>
                <div>
                  <dt className="text-text-muted">Created by</dt>
                  <dd className="mt-0.5 text-text">{jobTitle.createdByLabel}</dd>
                </div>
                <div>
                  <dt className="text-text-muted">Last updated by</dt>
                  <dd className="mt-0.5 text-text">
                    {jobTitle.updatedByLabel}
                    {jobTitle.updatedAt
                      ? ` (${new Date(jobTitle.updatedAt).toLocaleString()})`
                      : ""}
                  </dd>
                </div>
              </dl>

              {canEdit && jobTitle.active && (
                <div className="flex justify-end pt-2">
                  <Button type="submit" disabled={isSubmitting}>
                    {isSubmitting ? "Saving..." : "Save changes"}
                  </Button>
                </div>
              )}
            </form>
          </div>

          {/* Readiness Checklist */}
          <div className="rounded-card border border-border bg-white p-5 shadow-card space-y-3">
            <h2 className="text-sm font-semibold text-text">
              Readiness checklist
            </h2>
            {readiness.issues.length === 0 ? (
              <div className="flex items-start gap-2 rounded-card border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <span>All readiness checks passed. Ready for candidates.</span>
              </div>
            ) : (
              <div className="space-y-2">
                {readiness.issues.map((issue) => (
                  <div
                    key={issue.code}
                    className={`flex items-start gap-2 rounded-card border p-3 text-xs ${
                      issue.severity === "BLOCKER"
                        ? "border-red-200 bg-red-50 text-red-800"
                        : "border-amber-200 bg-amber-50 text-amber-900"
                    }`}
                  >
                    {issue.severity === "BLOCKER" ? (
                      <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    )}
                    <div>
                      <span className="font-semibold">
                        {issue.severity === "BLOCKER" ? "Blocker" : "Warning"}:
                      </span>{" "}
                      {issue.message}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === "jds" && (
        <div className="rounded-card border border-border bg-white p-6 shadow-card space-y-2">
          <h2 className="text-sm font-semibold text-text">Job descriptions</h2>
          <p className="text-sm text-text-muted">
            Library job descriptions: <strong className="text-text">{impact.libraryJdsCount}</strong>
          </p>
          <p className="text-sm text-text-muted">
            Candidate-created job descriptions:{" "}
            <strong className="text-text">{impact.candidateJdsCount}</strong>
          </p>
          <p className="pt-2 text-xs text-text-muted">
            Managed in a later step.
          </p>
        </div>
      )}

      {activeTab === "skills" && (
        <JobTitleSkillsTab
          jobTitleId={jobTitle.id}
          jobTitlePublishStatus={jobTitle.publishStatus}
          initialSkills={initialSkills}
          canEdit={canEdit && jobTitle.active}
          onJobTitleUpdated={() => void reload()}
        />
      )}

      {activeTab === "questions" && (
        <div className="rounded-card border border-border bg-white p-6 shadow-card space-y-2">
          <h2 className="text-sm font-semibold text-text">Question coverage</h2>
          <p className="text-sm text-text-muted">
            Reachable live MCQs: <strong className="text-text">{readiness.mcqByDifficulty.total}</strong>{" "}
            (Easy: {readiness.mcqByDifficulty.EASY}, Medium: {readiness.mcqByDifficulty.MEDIUM}, Hard:{" "}
            {readiness.mcqByDifficulty.HARD})
          </p>
          <p className="text-sm text-text-muted">
            Reachable live coding questions:{" "}
            <strong className="text-text">{readiness.codingCount}</strong>
          </p>
          <p className="pt-2 text-xs text-text-muted">
            Managed in a later step.
          </p>
        </div>
      )}

      {permissions.viewAudit && (
        <div className="rounded-card border border-border bg-white shadow-card">
          <div className="border-b border-border px-5 py-3.5">
            <h2 className="text-sm font-semibold text-text">Activity</h2>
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

      <ConfirmDialog
        open={Boolean(pendingFlowConfirm)}
        title="Confirm assessment type change"
        description={
          pendingFlowConfirm
            ? `Changing a Live job title to ${FLOW_LABELS[pendingFlowConfirm.values.assessmentFlow]} affects new assessments only.`
            : ""
        }
        confirmLabel="Change assessment type"
        loading={flowSaving}
        onConfirm={handleConfirmFlowChange}
        onCancel={() => setPendingFlowConfirm(null)}
      >
        {pendingFlowConfirm && (
          <div className="space-y-2 rounded-card border border-border bg-surface-muted/60 p-3 text-xs">
            <p className="text-text">
              Active assessments not in a final state:{" "}
              <strong>{pendingFlowConfirm.newReadiness.activeAssessmentsCount}</strong>{" "}
              (their stored flow will not change).
            </p>
            {pendingFlowConfirm.newReadiness.issues.length > 0 && (
              <div className="space-y-1 pt-1">
                <p className="font-semibold text-text">
                  Readiness notices for {FLOW_LABELS[pendingFlowConfirm.values.assessmentFlow]}:
                </p>
                {pendingFlowConfirm.newReadiness.issues.map((issue) => (
                  <p key={issue.code} className="text-text-muted">
                    • [{issue.severity === "BLOCKER" ? "Blocker" : "Warning"}]{" "}
                    {issue.message}
                  </p>
                ))}
              </div>
            )}
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(confirmStatus)}
        title={
          confirmStatus
            ? `${confirmStatus.charAt(0)}${confirmStatus
                .slice(1)
                .toLowerCase()} job title`
            : ""
        }
        description={
          confirmStatus === "PUBLISH" && !readiness.canPublish
            ? "Publishing is blocked by the readiness blocker below."
            : "Confirm this status change for this job title."
        }
        destructive={confirmStatus === "ARCHIVE" || confirmStatus === "DELETE"}
        loading={
          statusLoading || (confirmStatus === "PUBLISH" && !readiness.canPublish)
        }
        confirmTextMatch={
          (confirmStatus === "UNPUBLISH" || confirmStatus === "ARCHIVE") &&
          impact.requiresConfirmName
            ? jobTitle.name
            : undefined
        }
        onConfirm={handleConfirmStatus}
        onCancel={() => setConfirmStatus(null)}
      >
        {confirmStatus === "PUBLISH" && readiness.issues.length > 0 && (
          <div className="space-y-1 rounded-card border border-border bg-surface-muted/60 p-3 text-xs">
            {readiness.issues.map((issue) => (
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

        {(confirmStatus === "UNPUBLISH" ||
          confirmStatus === "ARCHIVE" ||
          confirmStatus === "DELETE") && (
          <div className="space-y-1 rounded-card border border-border bg-surface-muted/60 p-3 text-xs">
            <p className="font-semibold text-text">Impact summary</p>
            <p className="text-text-muted">
              Library JDs: {impact.libraryJdsCount} · Candidate-created JDs:{" "}
              {impact.candidateJdsCount}
            </p>
            <p className="text-text-muted">
              Assigned skills: {impact.skillsCount} · Question links:{" "}
              {impact.questionLinksCount + impact.codingQuestionLinksCount}
            </p>
            <p className="text-text-muted">
              Active assessments: {impact.activeAssessmentsCount} · Completed
              assessments: {impact.completedAssessmentsCount}
            </p>
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}
