import { z } from "zod";
import { normalizeCatalogDescription, normalizeCatalogName, slugify } from "@/lib/admin/slug";

const nameSchema = z
  .string()
  .transform((val, ctx) => {
    try {
      return normalizeCatalogName(val);
    } catch (err: any) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err?.message || "Invalid name",
      });
      return z.NEVER;
    }
  });

const descriptionSchema = z
  .string()
  .nullable()
  .optional()
  .transform((val, ctx) => {
    try {
      return normalizeCatalogDescription(val);
    } catch (err: any) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err?.message || "Invalid description",
      });
      return z.NEVER;
    }
  });

const optionalSlugSchema = z
  .string()
  .trim()
  .optional()
  .transform((val) => (val && val.length > 0 ? slugify(val) : undefined));

export const CategoryKindSchema = z.enum(["JOB_TRACK", "TOPIC_TRACK"]);

export const CreateCategorySchema = z.object({
  name: nameSchema,
  slug: optionalSlugSchema,
  description: descriptionSchema,
  displayOrder: z.number().int().min(0).max(9999).optional(),
  kind: CategoryKindSchema,
});

export const UpdateCategorySchema = z.object({
  name: nameSchema.optional(),
  slug: optionalSlugSchema,
  description: descriptionSchema,
  displayOrder: z.number().int().min(0).max(9999).optional(),
  kind: CategoryKindSchema.optional(),
  expectedUpdatedAt: z.string().nullable(),
});

export const CreateAreaSchema = z.object({
  categoryId: z.string().min(1, "Category is required"),
  name: nameSchema,
  slug: optionalSlugSchema,
  description: descriptionSchema,
  displayOrder: z.number().int().min(0).max(9999).optional(),
});

export const UpdateAreaSchema = z.object({
  name: nameSchema.optional(),
  slug: optionalSlugSchema,
  description: descriptionSchema,
  displayOrder: z.number().int().min(0).max(9999).optional(),
  expectedUpdatedAt: z.string().nullable(),
});

export const CatalogStatusChangeSchema = z.object({
  action: z.enum(["PUBLISH", "UNPUBLISH", "ARCHIVE", "RESTORE"]),
  alsoDraftAreas: z.boolean().optional(),
  expectedUpdatedAt: z.string().nullable(),
  confirmName: z.string().optional(),
});

export const CatalogMoveSchema = z.object({
  direction: z.enum(["up", "down"]),
  expectedUpdatedAt: z.string().nullable(),
});
