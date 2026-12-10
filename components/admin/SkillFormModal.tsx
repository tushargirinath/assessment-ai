"use client";

import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { AlertTriangle, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type {
  AdminSkillDTO,
  SimilarSkillsCheckResult,
} from "@/lib/admin/dto/skills";

function clientSkillSlugify(input: string): string {
  const preprocessed = input
    .replace(/\+\+/g, "-plus-plus")
    .replace(/#/g, "-sharp");
  const ascii = preprocessed
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
  return ascii || "skill";
}

const SkillFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Skill name is required")
    .max(80, "Skill name must be at most 80 characters")
    .refine((v) => /[a-zA-Z0-9]/.test(v), "Skill name must contain a letter or digit")
    .refine((v) => !/[<>]/.test(v), "Skill name cannot contain HTML"),
  slug: z.string().trim().optional(),
  groupName: z
    .string()
    .max(60, "Group name must be at most 60 characters")
    .refine((v) => !v.trim() || v.trim().length >= 2, "Group name must be at least 2 characters")
    .refine((v) => !/[<>]/.test(v), "Group name cannot contain HTML")
    .optional(),
  areaOfInterestId: z.string().optional(),
  description: z
    .string()
    .max(300, "Description must be at most 300 characters")
    .refine((v) => !/[<>]/.test(v), "Description cannot contain HTML")
    .optional(),
});

type SkillFormValues = z.infer<typeof SkillFormSchema>;

export interface SkillAreaOption {
  id: string;
  name: string;
}

export interface SkillFormModalProps {
  open: boolean;
  skill?: AdminSkillDTO | null;
  groups: string[];
  areas: SkillAreaOption[];
  onClose: () => void;
  onSuccess: (skill: AdminSkillDTO) => void;
}

export function SkillFormModal({
  open,
  skill,
  groups,
  areas,
  onClose,
  onSuccess,
}: SkillFormModalProps) {
  const isEdit = Boolean(skill);
  const slugLocked = Boolean(skill?.publishedAt);
  const [serverError, setServerError] = React.useState<string | null>(null);
  const [slugTouched, setSlugTouched] = React.useState(false);
  const [similarCheck, setSimilarCheck] =
    React.useState<SimilarSkillsCheckResult | null>(null);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<SkillFormValues>({
    resolver: zodResolver(SkillFormSchema),
    defaultValues: {
      name: skill?.name ?? "",
      slug: skill?.slug ?? "",
      groupName: skill?.groupName ?? "",
      areaOfInterestId: skill?.areaOfInterestId ?? "",
      description: skill?.description ?? "",
    },
  });

  React.useEffect(() => {
    if (open) {
      setServerError(null);
      setSimilarCheck(null);
      setSlugTouched(Boolean(skill));
      reset({
        name: skill?.name ?? "",
        slug: skill?.slug ?? "",
        groupName: skill?.groupName ?? "",
        areaOfInterestId: skill?.areaOfInterestId ?? "",
        description: skill?.description ?? "",
      });
    }
  }, [open, skill, reset]);

  const watchedName = watch("name");

  React.useEffect(() => {
    if (!isEdit && !slugTouched && watchedName.trim().length > 0) {
      setValue("slug", clientSkillSlugify(watchedName));
    }
  }, [watchedName, isEdit, slugTouched, setValue]);

  React.useEffect(() => {
    if (!open) return;
    const trimmed = watchedName.trim();
    if (!trimmed) {
      setSimilarCheck(null);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const sp = new URLSearchParams({ name: trimmed });
        if (skill?.id) sp.set("excludeId", skill.id);
        const res = await fetch(`/api/admin/skills/similar?${sp.toString()}`);
        if (res.ok) {
          const data: SimilarSkillsCheckResult = await res.json();
          setSimilarCheck(data);
        }
      } catch {
        // Ignore transient network errors for inline check
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [watchedName, open, skill?.id]);

  if (!open) return null;

  const onSubmit = async (values: SkillFormValues) => {
    setServerError(null);
    try {
      const url = isEdit
        ? `/api/admin/skills/${skill!.id}`
        : "/api/admin/skills";
      const method = isEdit ? "PATCH" : "POST";
      const payload = isEdit
        ? {
            name: values.name,
            ...(slugLocked ? {} : { slug: values.slug }),
            groupName: values.groupName?.trim() || null,
            areaOfInterestId: values.areaOfInterestId || null,
            description: values.description || null,
            expectedUpdatedAt: skill!.updatedAt,
          }
        : {
            name: values.name,
            slug: values.slug || undefined,
            groupName: values.groupName?.trim() || null,
            areaOfInterestId: values.areaOfInterestId || null,
            description: values.description || null,
          };

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setServerError(data.error || "Failed to save skill");
        return;
      }
      onSuccess(data.skill);
    } catch {
      setServerError("Network error while saving skill");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="skill-form-title"
    >
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-card border border-border bg-white p-6 shadow-lg">
        <div className="flex items-center justify-between border-b border-border pb-3">
          <h2 id="skill-form-title" className="text-base font-semibold text-text">
            {isEdit ? `Edit skill: ${skill!.name}` : "New skill"}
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

          {isEdit && skill!.publishStatus === "LIVE" && watchedName.trim() !== skill!.name && (
            <div className="rounded-card border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              Renaming a Live skill updates it across {skill!.jobTitlesCount} job title(s),{" "}
              {skill!.questionsCount} question(s), and {skill!.libraryJdsCount} library JD(s).
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-text">
              Name
            </label>
            <input
              type="text"
              {...register("name")}
              placeholder="e.g., TypeScript, C++, Node.js"
              className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
            />
            {errors.name && (
              <p className="mt-1 text-xs text-red-600">{errors.name.message}</p>
            )}
            {similarCheck?.duplicateError && (
              <p className="mt-1 text-xs font-medium text-red-600">
                {similarCheck.duplicateError}
              </p>
            )}
            {!similarCheck?.duplicateError &&
              similarCheck &&
              similarCheck.similar.length > 0 && (
                <div className="mt-2 rounded-card border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                  <div className="flex items-center gap-1.5 font-medium">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>Similar existing skill(s) found (you can still save):</span>
                  </div>
                  <p className="mt-1 text-amber-800">
                    {similarCheck.similar.map((s) => s.name).join(", ")}
                  </p>
                </div>
              )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-text">
                Slug
              </label>
              <input
                type="text"
                {...register("slug", { onChange: () => setSlugTouched(true) })}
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

            <div>
              <label className="mb-1 block text-xs font-medium text-text">
                Group (optional)
              </label>
              <input
                type="text"
                list="skill-group-suggestions"
                {...register("groupName")}
                placeholder="e.g., Frontend, Cloud"
                className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
              />
              <datalist id="skill-group-suggestions">
                {groups.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
              {errors.groupName && (
                <p className="mt-1 text-xs text-red-600">
                  {errors.groupName.message}
                </p>
              )}
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-text">
              Area (optional)
            </label>
            <select
              {...register("areaOfInterestId")}
              className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
            >
              <option value="">All / Cross-area skill</option>
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-text">
              Description (optional)
            </label>
            <textarea
              rows={3}
              {...register("description")}
              placeholder="Short description of this canonical skill"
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
            <Button
              type="submit"
              disabled={isSubmitting || Boolean(similarCheck?.duplicateError)}
            >
              {isSubmitting
                ? "Saving..."
                : isEdit
                ? "Save changes"
                : "Create draft skill"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
