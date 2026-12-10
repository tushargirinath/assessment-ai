import { z } from "zod";
import {
  normalizeCatalogDescription,
  normalizeSkillDisplayName,
  normalizeSkillGroup,
  slugifySkill,
} from "@/lib/admin/slug";

const skillNameSchema = z.string().transform((val, ctx) => {
  try {
    return normalizeSkillDisplayName(val);
  } catch (err: unknown) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: err instanceof Error ? err.message : "Invalid skill name",
    });
    return z.NEVER;
  }
});

const skillGroupSchema = z
  .string()
  .nullable()
  .optional()
  .transform((val, ctx) => {
    try {
      return normalizeSkillGroup(val);
    } catch (err: unknown) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err instanceof Error ? err.message : "Invalid group name",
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
  .transform((val) => (val && val.length > 0 ? slugifySkill(val) : undefined));

export const WeightSchema = z
  .union([z.number(), z.string()])
  .transform((val, ctx) => {
    const rawStr = typeof val === "number" ? String(val) : val.trim();
    if (!/^\d+(\.\d{1,2})?$/.test(rawStr)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Weight must be a number between 0.1 and 5.0 with at most 2 decimals",
      });
      return z.NEVER;
    }
    const num = Number(rawStr);
    if (!Number.isFinite(num) || num < 0.1 || num > 5.0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Weight must be between 0.1 and 5.0",
      });
      return z.NEVER;
    }
    return num.toFixed(2);
  });

export const CreateSkillSchema = z.object({
  name: skillNameSchema,
  slug: optionalSlugSchema,
  groupName: skillGroupSchema,
  areaOfInterestId: z.string().trim().nullable().optional(),
  description: descriptionSchema,
});

export const UpdateSkillSchema = z.object({
  name: skillNameSchema.optional(),
  slug: optionalSlugSchema,
  groupName: skillGroupSchema,
  areaOfInterestId: z.string().trim().nullable().optional(),
  description: descriptionSchema,
  expectedUpdatedAt: z.string().nullable(),
});

export const SkillStatusChangeSchema = z.object({
  action: z.enum(["PUBLISH", "UNPUBLISH", "ARCHIVE", "RESTORE"]),
  expectedUpdatedAt: z.string().nullable(),
  confirmName: z.string().optional(),
});

export const ListSkillsQuerySchema = z.object({
  search: z.string().trim().max(80, "Search query must be at most 80 characters").optional(),
  status: z.enum(["LIVE", "DRAFT"]).optional(),
  group: z.string().trim().max(60).optional(),
  areaId: z.string().trim().optional(),
  usage: z.enum(["used", "unused"]).optional(),
  mine: z.boolean().optional(),
  includeArchived: z.boolean().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const AddJobTitleSkillsSchema = z.object({
  skillIds: z.array(z.string().min(1)).min(1, "Select at least one skill").max(40),
  expectedUpdatedAt: z.string().nullable(),
});

export const UpdateJobTitleSkillSchema = z.object({
  isCore: z.boolean().optional(),
  weight: WeightSchema.optional(),
  expectedUpdatedAt: z.string().nullable(),
});

export const RemoveJobTitleSkillSchema = z.object({
  expectedUpdatedAt: z.string().nullable(),
});
