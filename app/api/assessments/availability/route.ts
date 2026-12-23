import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { liveSkill } from "@/lib/catalog/visibility";
import { selectQuestions } from "@/lib/selection/selectQuestions";
import { checkUserAvailabilityRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { candidateServerError } from "@/lib/api-error";

const AvailabilitySchema = z.object({
  flow: z.enum(["GENERAL", "BASIC_MCQ", "BASIC_SKILLS_MCQ", "CODING"]).optional(),
  categoryId: z.string().min(1).max(120),
  areaOfInterestId: z.string().min(1).max(120),
  jobTitleId: z.string().max(120).nullable().optional(),
  difficulty: z.enum(["EASY", "MEDIUM", "HARD"]),
  experienceLevel: z.enum(["JUNIOR", "MID", "SENIOR"]).nullable().optional(),
  requestedCount: z.number().int().min(1).max(50).default(20),
  mode: z.enum(["MCQ", "CODING"]).default("MCQ"),
  skillIds: z.array(z.string().min(1).max(120)).max(30).default([]),
});

export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rl = await checkUserAvailabilityRateLimit(user.id);
    if (!rl.allowed) {
      return rateLimitResponse(rl.resetTimeMs);
    }

    const body = await request.json();
    const parsed = AvailabilitySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid configuration fields" },
        { status: 400 }
      );
    }

    const {
      flow,
      categoryId,
      areaOfInterestId,
      jobTitleId,
      difficulty,
      experienceLevel,
      requestedCount,
      mode,
      skillIds,
    } = parsed.data;

    let finalSkillIds = skillIds;
    if (finalSkillIds.length === 0 && jobTitleId) {
      const jtSkills = await prisma.jobTitleSkill.findMany({
        where: { jobTitleId, skill: { is: liveSkill } },
        select: { skillId: true },
      });
      finalSkillIds = jtSkills.map((s: { skillId: string }) => s.skillId);
    }
    if (finalSkillIds.length === 0 && areaOfInterestId) {
      const areaSkills = await prisma.skill.findMany({
        where: { areaOfInterestId, ...liveSkill },
        select: { id: true },
      });
      finalSkillIds = areaSkills.map((s: { id: string }) => s.id);
    }

    const selection = await selectQuestions({
      userId: user.id,
      flow: (flow || "GENERAL") as any,
      categoryId,
      areaId: areaOfInterestId,
      jobTitleId: jobTitleId || null,
      finalSkillIds,
      userSelectedSkillIds: finalSkillIds,
      jdSkillIds: [],
      difficulty,
      experienceLevel: experienceLevel || null,
      requestedCount: 100, // Probe max available
      kind: mode === "CODING" ? "CODING" : "MCQ",
    });

    const availableLibraryCount = selection.selectedQuestions.length;
    const libraryCount = Math.min(availableLibraryCount, requestedCount);
    const neededAiCount = Math.max(0, requestedCount - libraryCount);

    return NextResponse.json({
      availableLibraryCount,
      requestedCount,
      libraryCount,
      neededAiCount,
      canFulfillFromLibraryOnly: availableLibraryCount >= requestedCount,
    });
  } catch (err) {
    return candidateServerError(err, "POST /api/assessments/availability", "Failed to check question availability");
  }
}
