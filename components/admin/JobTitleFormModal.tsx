"use client";

import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { FLOW_LABELS, JOB_TITLE_FLOW_DESCRIPTIONS } from "@/lib/labels";
import type {
  AdminJobTitleDTO,
  AdminJobTitleReadinessDTO,
  JobTitleAssessmentFlow,
} from "@/lib/admin/dto/jobTitles";

function clientSlugify(input: string): string {
  const ascii = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
  return ascii || "item";
}

const FLOW_OPTIONS: JobTitleAssessmentFlow[] = [
  "BASIC_MCQ",
  "BASIC_SKILLS_MCQ",
  "CODING",
];

const JobTitleFormSchema = z.object({
  areaOfInterestId: z.string().min(1, "Area is required"),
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

type JobTitleFormValues = z.infer<typeof JobTitleFormSchema>;

export interface EligibleAreaOption {
  id: string;
  name: string;
  categoryName: string;
}

export interface JobTitleFormModalProps {
  open: boolean;
  areas: EligibleAreaOption[];
  defaultAreaId?: string;
  jobTitle?: AdminJobTitleDTO | null;
  onClose: () => void;
  onSuccess: (jobTitle: AdminJobTitleDTO) => void;
}

export function JobTitleFormModal({
  open,
  areas,
  defaultAreaId,
  jobTitle,
  onClose,
  onSuccess,
}: JobTitleFormModalProps) {
  const isEdit = Boolean(jobTitle);
  const slugLocked = Boolean(jobTitle?.publishedAt);
  const [serverError, setServerError] = React.useState<string | null>(null);
  const [slugTouched, setSlugTouched] = React.useState(false);

  const [pendingFlowConfirm, setPendingFlowConfirm] = React.useState<{
    values: JobTitleFormValues;
    readiness: AdminJobTitleReadinessDTO;
  } | null>(null);
  const [confirmLoading, setConfirmLoading] = React.useState(false);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<JobTitleFormValues>({
    resolver: zodResolver(JobTitleFormSchema),
    defaultValues: {
      areaOfInterestId:
        jobTitle?.areaOfInterestId ?? defaultAreaId ?? areas[0]?.id ?? "",
      name: jobTitle?.name ?? "",
      slug: jobTitle?.slug ?? "",
      assessmentFlow: jobTitle?.assessmentFlow ?? "BASIC_MCQ",
      description: jobTitle?.description ?? "",
    },
  });

  React.useEffect(() => {
    if (open) {
      setServerError(null);
      setPendingFlowConfirm(null);
      setSlugTouched(Boolean(jobTitle));
      reset({
        areaOfInterestId:
          jobTitle?.areaOfInterestId ?? defaultAreaId ?? areas[0]?.id ?? "",
        name: jobTitle?.name ?? "",
        slug: jobTitle?.slug ?? "",
        assessmentFlow: jobTitle?.assessmentFlow ?? "BASIC_MCQ",
        description: jobTitle?.description ?? "",
      });
    }
  }, [open, jobTitle, defaultAreaId, areas, reset]);

  const watchedName = watch("name");
  const watchedFlow = watch("assessmentFlow");

  React.useEffect(() => {
    if (!isEdit && !slugTouched && watchedName.trim().length > 0) {
      setValue("slug", clientSlugify(watchedName));
    }
  }, [watchedName, isEdit, slugTouched, setValue]);

  if (!open) return null;

  const submitToServer = async (values: JobTitleFormValues) => {
    setServerError(null);
    const url = isEdit
      ? `/api/admin/job-titles/${jobTitle!.id}`
      : "/api/admin/job-titles";
    const method = isEdit ? "PATCH" : "POST";
    const payload = isEdit
      ? {
          name: values.name,
          ...(slugLocked ? {} : { slug: values.slug }),
          description: values.description || null,
          assessmentFlow: values.assessmentFlow,
          expectedUpdatedAt: jobTitle!.updatedAt,
        }
      : {
          areaOfInterestId: values.areaOfInterestId,
          name: values.name,
          slug: values.slug || undefined,
          description: values.description || null,
          assessmentFlow: values.assessmentFlow,
        };

    const res = await fetch(url, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      setServerError(data.error || "Failed to save job title");
      return;
    }
    onSuccess(data.jobTitle);
  };

  const onSubmit = async (values: JobTitleFormValues) => {
    setServerError(null);
    if (
      isEdit &&
      jobTitle!.publishStatus === "LIVE" &&
      values.assessmentFlow !== jobTitle!.assessmentFlow
    ) {
      try {
        const res = await fetch(
          `/api/admin/job-titles/${jobTitle!.id}/readiness?flow=${values.assessmentFlow}`
        );
        const data = await res.json();
        if (res.ok && data.readiness) {
          setPendingFlowConfirm({
            values,
            readiness: data.readiness as AdminJobTitleReadinessDTO,
          });
          return;
        }
      } catch {
        // Fall through to submit directly if readiness preview fails
      }
    }

    try {
      await submitToServer(values);
    } catch {
      setServerError("Network error while saving job title");
    }
  };

  const handleConfirmFlowChange = async () => {
    if (!pendingFlowConfirm) return;
    setConfirmLoading(true);
    try {
      await submitToServer(pendingFlowConfirm.values);
      setPendingFlowConfirm(null);
    } catch {
      setServerError("Network error while saving job title");
      setPendingFlowConfirm(null);
    } finally {
      setConfirmLoading(false);
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="job-title-form-title"
      >
        <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-card border border-border bg-white p-6 shadow-lg">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <h2
              id="job-title-form-title"
              className="text-base font-semibold text-text"
            >
              {isEdit ? `Edit job title: ${jobTitle!.name}` : "New job title"}
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1 text-text-muted hover:bg-slate-100 hover:text-text"
              aria-label="Close modal"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleSubmit(onSubmit)} className="mt-4 space-y-4">
            {serverError && (
              <div className="rounded-card border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {serverError}
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs font-medium text-text">
                Area (role-based only)
              </label>
              {isEdit ? (
                <div className="rounded-input border border-border bg-slate-50 px-3 py-2 text-sm text-text-muted">
                  {jobTitle!.categoryName} / {jobTitle!.areaName}
                </div>
              ) : (
                <select
                  {...register("areaOfInterestId")}
                  className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
                >
                  {areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.categoryName} — {a.name}
                    </option>
                  ))}
                </select>
              )}
              {errors.areaOfInterestId && (
                <p className="mt-1 text-xs text-red-600">
                  {errors.areaOfInterestId.message}
                </p>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-text">
                  Name
                </label>
                <input
                  type="text"
                  {...register("name")}
                  placeholder="e.g., Backend Engineer"
                  className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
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
                  {...register("slug", {
                    onChange: () => setSlugTouched(true),
                  })}
                  disabled={slugLocked}
                  placeholder="auto-generated"
                  className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text disabled:bg-slate-50 disabled:text-text-muted focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
                />
                {slugLocked && (
                  <p className="mt-1 text-[11px] text-text-muted">
                    Locked after first publish.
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
                      className={`flex cursor-pointer items-start gap-3 rounded-card border p-3 transition-colors ${
                        selected
                          ? "border-brand-600 bg-blue-50/50"
                          : "border-border bg-white hover:bg-slate-50"
                      }`}
                    >
                      <input
                        type="radio"
                        value={flow}
                        {...register("assessmentFlow")}
                        className="mt-0.5 h-4 w-4 text-brand-600 focus:ring-brand-600"
                      />
                      <div className="min-w-0">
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
                Description (optional)
              </label>
              <textarea
                rows={3}
                {...register("description")}
                placeholder="Short role summary shown to candidates"
                className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
              />
              {errors.description && (
                <p className="mt-1 text-xs text-red-600">
                  {errors.description.message}
                </p>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-border pt-3">
              <Button
                type="button"
                variant="secondary"
                onClick={onClose}
                disabled={isSubmitting}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting
                  ? "Saving..."
                  : isEdit
                  ? "Save changes"
                  : "Create draft job title"}
              </Button>
            </div>
          </form>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(pendingFlowConfirm)}
        title="Confirm assessment type change"
        description={
          pendingFlowConfirm
            ? `Changing a Live job title to ${FLOW_LABELS[pendingFlowConfirm.values.assessmentFlow]} affects new assessments only.`
            : ""
        }
        confirmLabel="Change assessment type"
        loading={confirmLoading}
        onConfirm={handleConfirmFlowChange}
        onCancel={() => setPendingFlowConfirm(null)}
      >
        {pendingFlowConfirm && (
          <div className="space-y-2 rounded-card border border-border bg-surface-muted/60 p-3 text-xs">
            <p className="text-text">
              Active assessments not in a final state:{" "}
              <strong>{pendingFlowConfirm.readiness.activeAssessmentsCount}</strong>{" "}
              (their stored flow will not change).
            </p>
            {pendingFlowConfirm.readiness.issues.length > 0 && (
              <div className="space-y-1 pt-1">
                <p className="font-semibold text-text">
                  Readiness notices for {FLOW_LABELS[pendingFlowConfirm.values.assessmentFlow]}:
                </p>
                {pendingFlowConfirm.readiness.issues.map((issue) => (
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
    </>
  );
}
