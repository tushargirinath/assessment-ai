import { NextResponse } from "next/server";
import { z } from "zod";
import { AdminApiError, adminRoute } from "@/lib/admin/api";
import { updateImportPlan } from "@/lib/admin/services/imports";

export const dynamic = "force-dynamic";

const PlanDecisionSchema = z.object({
  action: z.enum([
    "USE_EXISTING",
    "MAP",
    "CREATE",
    "RESTORE",
    "IGNORE",
    "USE_JOB_TITLE_AREA",
  ]),
  targetId: z.string().min(1).max(120).optional(),
  createAnyway: z.boolean().optional(),
  parentId: z.string().min(1).max(120).optional(),
  parentNewName: z.string().min(1).max(120).optional(),
  assessmentFlow: z.enum(["BASIC_MCQ", "BASIC_SKILLS_MCQ", "CODING"]).optional(),
  categoryKind: z.enum(["JOB_TRACK", "TOPIC_TRACK"]).optional(),
  skillGroup: z.string().max(80).optional(),
});

const PlanOptionsSchema = z.object({
  skipDuplicates: z.boolean().default(true),
  createMissingSkills: z.boolean().default(false),
  useAiForUnmatched: z.boolean().optional(),
  defaultJobTitleId: z.string().max(120).optional(),
  shuffleOptions: z.boolean().optional(),
  defaultCategoryIdForNewAreas: z.string().max(120).optional(),
  linkSkillsToJobTitles: z.boolean().optional(),
  planDecisions: z.record(z.string(), PlanDecisionSchema).optional(),
});

export const PATCH = adminRoute(async ({ admin, request, params }) => {
  const body = await request.json().catch(() => null);
  const parsed = PlanOptionsSchema.safeParse(body);
  if (!parsed.success) {
    throw new AdminApiError(
      parsed.error.issues[0]?.message || "Invalid import plan options.",
      400
    );
  }
  const result = await updateImportPlan(admin, {
    jobId: params.jobId,
    options: parsed.data,
  });
  return NextResponse.json(result);
});
