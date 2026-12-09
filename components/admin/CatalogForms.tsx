"use client";

import * as React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { AdminAreaDTO, AdminCategoryDTO } from "@/lib/admin/dto/catalog";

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

const CategoryFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(80, "Name must be at most 80 characters")
    .refine((v) => !/[<>]/.test(v), "Name cannot contain HTML"),
  slug: z.string().trim().optional(),
  description: z
    .string()
    .max(300, "Description must be at most 300 characters")
    .refine((v) => !/[<>]/.test(v), "Description cannot contain HTML")
    .optional(),
  displayOrder: z.coerce
    .number()
    .int("Display order must be a whole number")
    .min(0, "Display order must be 0 or higher")
    .max(9999, "Display order must be 9999 or less"),
  kind: z.enum(["JOB_TRACK", "TOPIC_TRACK"]),
});

type CategoryFormValues = z.infer<typeof CategoryFormSchema>;

export interface CategoryFormModalProps {
  open: boolean;
  category?: AdminCategoryDTO | null;
  defaultDisplayOrder?: number;
  onClose: () => void;
  onSuccess: (category: AdminCategoryDTO) => void;
}

export function CategoryFormModal({
  open,
  category,
  defaultDisplayOrder = 0,
  onClose,
  onSuccess,
}: CategoryFormModalProps) {
  const isEdit = Boolean(category);
  const slugLocked = Boolean(category?.publishedAt);
  const kindLocked = Boolean(category && category.areasCount > 0);
  const [serverError, setServerError] = React.useState<string | null>(null);
  const [slugTouched, setSlugTouched] = React.useState(false);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<CategoryFormValues>({
    resolver: zodResolver(CategoryFormSchema),
    defaultValues: {
      name: category?.name ?? "",
      slug: category?.slug ?? "",
      description: category?.description ?? "",
      displayOrder: category?.displayOrder ?? defaultDisplayOrder,
      kind: category?.kind ?? "JOB_TRACK",
    },
  });

  React.useEffect(() => {
    if (open) {
      setServerError(null);
      setSlugTouched(Boolean(category));
      reset({
        name: category?.name ?? "",
        slug: category?.slug ?? "",
        description: category?.description ?? "",
        displayOrder: category?.displayOrder ?? defaultDisplayOrder,
        kind: category?.kind ?? "JOB_TRACK",
      });
    }
  }, [open, category, defaultDisplayOrder, reset]);

  const watchedName = watch("name");
  React.useEffect(() => {
    if (!isEdit && !slugTouched && watchedName.trim().length > 0) {
      setValue("slug", clientSlugify(watchedName));
    }
  }, [watchedName, isEdit, slugTouched, setValue]);

  if (!open) return null;

  const onSubmit = async (values: CategoryFormValues) => {
    setServerError(null);
    try {
      const url = isEdit
        ? `/api/admin/categories/${category!.id}`
        : "/api/admin/categories";
      const method = isEdit ? "PATCH" : "POST";
      const payload = isEdit
        ? {
            name: values.name,
            ...(slugLocked ? {} : { slug: values.slug }),
            description: values.description || null,
            displayOrder: values.displayOrder,
            ...(kindLocked ? {} : { kind: values.kind }),
            expectedUpdatedAt: category!.updatedAt,
          }
        : {
            name: values.name,
            slug: values.slug || undefined,
            description: values.description || null,
            displayOrder: values.displayOrder,
            kind: values.kind,
          };

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setServerError(data.error || "Failed to save category");
        return;
      }
      onSuccess(data.category);
    } catch {
      setServerError("Network error while saving category");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="category-form-title"
    >
      <div className="w-full max-w-lg rounded-card border border-border bg-white p-6 shadow-lg">
        <div className="flex items-center justify-between border-b border-border pb-3">
          <h2 id="category-form-title" className="text-base font-semibold text-text">
            {isEdit ? `Edit category: ${category!.name}` : "New category"}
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
            <label className="block text-xs font-medium text-text mb-1">
              Name
            </label>
            <input
              type="text"
              {...register("name")}
              placeholder="e.g., Technology & Engineering"
              className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
            />
            {errors.name && (
              <p className="mt-1 text-xs text-red-600">{errors.name.message}</p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-text mb-1">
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

            <div>
              <label className="block text-xs font-medium text-text mb-1">
                Display order
              </label>
              <input
                type="number"
                {...register("displayOrder")}
                min={0}
                max={9999}
                className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
              />
              {errors.displayOrder && (
                <p className="mt-1 text-xs text-red-600">
                  {errors.displayOrder.message}
                </p>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-text mb-1">
              Track type
            </label>
            <select
              {...register("kind")}
              disabled={kindLocked}
              className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text disabled:bg-slate-50 disabled:text-text-muted focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
            >
              <option value="JOB_TRACK">Job track (role-based areas)</option>
              <option value="TOPIC_TRACK">Topic track (general topic areas)</option>
            </select>
            {kindLocked && (
              <p className="mt-1 text-[11px] text-text-muted">
                Track type cannot be changed because this category already has areas.
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-text mb-1">
              Description (optional)
            </label>
            <textarea
              rows={3}
              {...register("description")}
              placeholder="Short description shown on candidate browse cards"
              className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
            />
            {errors.description && (
              <p className="mt-1 text-xs text-red-600">
                {errors.description.message}
              </p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
            <Button type="button" variant="secondary" onClick={onClose} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting
                ? "Saving..."
                : isEdit
                ? "Save changes"
                : "Create draft category"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

const AreaFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(80, "Name must be at most 80 characters")
    .refine((v) => !/[<>]/.test(v), "Name cannot contain HTML"),
  slug: z.string().trim().optional(),
  description: z
    .string()
    .max(300, "Description must be at most 300 characters")
    .refine((v) => !/[<>]/.test(v), "Description cannot contain HTML")
    .optional(),
  displayOrder: z.coerce
    .number()
    .int("Display order must be a whole number")
    .min(0, "Display order must be 0 or higher")
    .max(9999, "Display order must be 9999 or less"),
});

type AreaFormValues = z.infer<typeof AreaFormSchema>;

export interface AreaFormModalProps {
  open: boolean;
  category: {
    id: string;
    name: string;
    kind: "JOB_TRACK" | "TOPIC_TRACK";
  } | null;
  area?: AdminAreaDTO | null;
  defaultDisplayOrder?: number;
  onClose: () => void;
  onSuccess: (area: AdminAreaDTO) => void;
}

export function AreaFormModal({
  open,
  category,
  area,
  defaultDisplayOrder = 0,
  onClose,
  onSuccess,
}: AreaFormModalProps) {
  const isEdit = Boolean(area);
  const slugLocked = Boolean(area?.publishedAt);
  const [serverError, setServerError] = React.useState<string | null>(null);
  const [slugTouched, setSlugTouched] = React.useState(false);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<AreaFormValues>({
    resolver: zodResolver(AreaFormSchema),
    defaultValues: {
      name: area?.name ?? "",
      slug: area?.slug ?? "",
      description: area?.description ?? "",
      displayOrder: area?.displayOrder ?? defaultDisplayOrder,
    },
  });

  React.useEffect(() => {
    if (open) {
      setServerError(null);
      setSlugTouched(Boolean(area));
      reset({
        name: area?.name ?? "",
        slug: area?.slug ?? "",
        description: area?.description ?? "",
        displayOrder: area?.displayOrder ?? defaultDisplayOrder,
      });
    }
  }, [open, area, defaultDisplayOrder, reset]);

  const watchedName = watch("name");
  React.useEffect(() => {
    if (!isEdit && !slugTouched && watchedName.trim().length > 0) {
      setValue("slug", clientSlugify(watchedName));
    }
  }, [watchedName, isEdit, slugTouched, setValue]);

  if (!open || !category) return null;

  const derivedLabel =
    category.kind === "TOPIC_TRACK"
      ? "General topic (derived from Topic track)"
      : "Job-based (derived from Job track)";

  const onSubmit = async (values: AreaFormValues) => {
    setServerError(null);
    try {
      const url = isEdit ? `/api/admin/areas/${area!.id}` : "/api/admin/areas";
      const method = isEdit ? "PATCH" : "POST";
      const payload = isEdit
        ? {
            name: values.name,
            ...(slugLocked ? {} : { slug: values.slug }),
            description: values.description || null,
            displayOrder: values.displayOrder,
            expectedUpdatedAt: area!.updatedAt,
          }
        : {
            categoryId: category.id,
            name: values.name,
            slug: values.slug || undefined,
            description: values.description || null,
            displayOrder: values.displayOrder,
          };

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setServerError(data.error || "Failed to save area");
        return;
      }
      onSuccess(data.area);
    } catch {
      setServerError("Network error while saving area");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="area-form-title"
    >
      <div className="w-full max-w-lg rounded-card border border-border bg-white p-6 shadow-lg">
        <div className="flex items-center justify-between border-b border-border pb-3">
          <h2 id="area-form-title" className="text-base font-semibold text-text">
            {isEdit ? `Edit area: ${area!.name}` : `New area in ${category.name}`}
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

          <div className="rounded-card border border-blue-100 bg-blue-50/60 px-3 py-2 text-xs text-text-muted">
            <span className="font-medium text-text">Assessment type: </span>
            {derivedLabel}
          </div>

          <div>
            <label className="block text-xs font-medium text-text mb-1">
              Name
            </label>
            <input
              type="text"
              {...register("name")}
              placeholder="e.g., Backend Engineering"
              className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
            />
            {errors.name && (
              <p className="mt-1 text-xs text-red-600">{errors.name.message}</p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-text mb-1">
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

            <div>
              <label className="block text-xs font-medium text-text mb-1">
                Display order
              </label>
              <input
                type="number"
                {...register("displayOrder")}
                min={0}
                max={9999}
                className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
              />
              {errors.displayOrder && (
                <p className="mt-1 text-xs text-red-600">
                  {errors.displayOrder.message}
                </p>
              )}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-text mb-1">
              Description (optional)
            </label>
            <textarea
              rows={3}
              {...register("description")}
              placeholder="Short description shown on candidate browse cards"
              className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
            />
            {errors.description && (
              <p className="mt-1 text-xs text-red-600">
                {errors.description.message}
              </p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-border">
            <Button type="button" variant="secondary" onClick={onClose} disabled={isSubmitting}>
              Cancel
            </Button>
            <Button type="submit" disabled={isSubmitting}>
              {isSubmitting
                ? "Saving..."
                : isEdit
                ? "Save changes"
                : "Create draft area"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
