import { z } from "zod";

export const CoverageRolesQuerySchema = z.object({
  areaId: z.string().trim().min(1).max(120).optional(),
  categoryId: z.string().trim().min(1).max(120).optional(),
  flow: z.enum(["ALL", "BASIC_MCQ", "BASIC_SKILLS_MCQ", "CODING"]).optional(),
  status: z.enum(["ALL", "DRAFT", "LIVE", "ARCHIVED"]).optional(),
  readiness: z.enum(["ALL", "READY", "USABLE", "NOT_READY"]).optional(),
  onlyGaps: z.boolean().optional(),
  search: z.string().trim().max(80).optional(),
  sort: z.enum(["readiness", "name", "total"]).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

export const CoverageSkillsQuerySchema = z.object({
  group: z.string().trim().min(1).max(80).optional(),
  areaId: z.string().trim().min(1).max(120).optional(),
  status: z.enum(["ALL", "DRAFT", "LIVE", "ARCHIVED"]).optional(),
  kind: z.enum(["ALL", "MCQ", "CODING"]).optional(),
  onlyZero: z.boolean().optional(),
  usedByLiveRoles: z.boolean().optional(),
  search: z.string().trim().max(80).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});

export const CoverageAiWindowSchema = z.object({
  windowDays: z.coerce.number().int().refine((v) => v === 7 || v === 30 || v === 90, {
    message: "Window must be 7, 30, or 90 days",
  }).default(30),
});

export const PublishRolePackageSchema = z.object({
  expectedUpdatedAt: z.string().nullable(),
  confirmName: z.string().trim().min(1, "Role name confirmation is required").max(120),
  force: z.boolean().optional(),
  confirmForce: z.string().trim().max(40).optional(),
});

export type CoverageRolesQueryInput = z.infer<typeof CoverageRolesQuerySchema>;
export type CoverageSkillsQueryInput = z.infer<typeof CoverageSkillsQuerySchema>;
export type PublishRolePackageInput = z.infer<typeof PublishRolePackageSchema>;
