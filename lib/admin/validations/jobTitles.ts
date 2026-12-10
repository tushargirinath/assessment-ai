import { z } from "zod";
import {
  normalizeCatalogDescription,
  normalizeCatalogName,
  slugify,
} from "@/lib/admin/slug";

export const JobTitleFlowSchema = z.enum([
  "BASIC_MCQ",
  "BASIC_SKILLS_MCQ",
  "CODING",
]);

const nameSchema = z.string().transform((val, ctx) => {
  try {
    return normalizeCatalogName(val);
  } catch (err: unknown) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: err instanceof Error ? err.message : "Invalid name",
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
    } catch (err: unknown) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err instanceof Error ? err.message : "Invalid description",
      });
      return z.NEVER;
    }
  });

const optionalSlugSchema = z
  .string()
  .trim()
  .optional()
  .transform((val) => (val && val.length > 0 ? slugify(val) : undefined));

export const CreateJobTitleSchema = z.object({
  areaOfInterestId: z.string().min(1, "Area is required"),
  name: nameSchema,
  slug: optionalSlugSchema,
  description: descriptionSchema,
  assessmentFlow: JobTitleFlowSchema,
});

export const UpdateJobTitleSchema = z.object({
  name: nameSchema.optional(),
  slug: optionalSlugSchema,
  description: descriptionSchema,
  assessmentFlow: JobTitleFlowSchema.optional(),
  expectedUpdatedAt: z.string().nullable(),
});

export const JobTitleStatusChangeSchema = z.object({
  action: z.enum(["PUBLISH", "UNPUBLISH", "ARCHIVE", "RESTORE"]),
  expectedUpdatedAt: z.string().nullable(),
  confirmName: z.string().optional(),
});

export const ListJobTitlesQuerySchema = z.object({
  areaId: z.string().trim().optional(),
  categoryId: z.string().trim().optional(),
  status: z.enum(["LIVE", "DRAFT"]).optional(),
  assessmentFlow: JobTitleFlowSchema.optional(),
  search: z
    .string()
    .trim()
    .max(80, "Search query must be at most 80 characters")
    .optional(),
  mine: z.boolean().optional(),
  includeArchived: z.boolean().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
