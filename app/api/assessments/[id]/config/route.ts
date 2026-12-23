import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { generateId } from "@/lib/id";
import { liveSkill } from "@/lib/catalog/visibility";
import {
  isCandidateCodingRequiresLibrary,
  isRoleCodingAvailable,
} from "@/lib/catalog/coding-availability";
import {
  UpdateAssessmentConfigSchema,
  validateFlowRules,
} from "@/lib/validations/assessment";
import { AssessmentConfigDTO } from "@/lib/dto/assessment.dto";
import {
  AssessmentFlow,
  AssessmentMode,
  AssessmentStatus,
  Difficulty,
  ExperienceLevel,
} from "@/lib/constants";

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  // Find assessment and verify ownership
  const assessment = await prisma.assessment.findUnique({
    where: { id },
    include: {
      areaOfInterest: true,
      jobTitle: true,
      assessmentSkills: true,
    },
  });

  if (!assessment || assessment.userId !== user.id) {
    // Return 404 for non-owners to prevent enumeration
    return NextResponse.json({ error: "Assessment not found" }, { status: 404 });
  }

  if (assessment.status !== "CONFIGURING") {
    return NextResponse.json(
      { error: "Assessment configuration can only be modified while in CONFIGURING status" },
      { status: 400 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parseResult = UpdateAssessmentConfigSchema.safeParse(body);
  if (!parseResult.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parseResult.error.format() },
      { status: 400 }
    );
  }

  const updates = parseResult.data;

  // Merged values
  const updatedDifficulty =
    updates.difficulty ?? (assessment.difficulty as Difficulty);
  const updatedExperienceLevel =
    updates.experienceLevel !== undefined
      ? updates.experienceLevel
      : (assessment.experienceLevel as ExperienceLevel | null);
  const updatedRequestedCount =
    updates.requestedCount ?? assessment.requestedCount;
  const updatedPreviewEnabled =
    updates.previewEnabled ?? assessment.previewEnabled;
  const updatedMode = updates.mode ?? (assessment.mode as "MCQ" | "CODING");
  const updatedSkillIds =
    updates.skillIds !== undefined
      ? updates.skillIds
      : assessment.assessmentSkills.map((as) => as.skillId);

  // Re-validate against original flow rules
  const validation = validateFlowRules({
    classification: assessment.areaOfInterest.assessmentClassification as
      | "GENERAL"
      | "ROLE_BASED",
    jobTitleFlow: assessment.jobTitle
      ? (assessment.jobTitle.assessmentFlow as AssessmentFlow)
      : null,
    isCustom: assessment.flow === "BASIC_SKILLS_MCQ" && assessment.jobTitle?.assessmentFlow === "BASIC_MCQ",
    input: {
      difficulty: updatedDifficulty,
      experienceLevel: updatedExperienceLevel,
      requestedCount: updatedRequestedCount,
      previewEnabled: updatedPreviewEnabled,
      mode: updatedMode,
      skillIds: updatedSkillIds,
      jobTitleId: assessment.jobTitleId,
    },
  });

  if (!validation.success) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const config = validation.data;

  if (config.mode === "CODING" && isCandidateCodingRequiresLibrary()) {
    const codingOk = assessment.jobTitleId
      ? await isRoleCodingAvailable(assessment.jobTitleId)
      : false;
    if (!codingOk) {
      return NextResponse.json(
        {
          error:
            "Coding challenges for this role are not available yet. Please choose Multiple Choice (MCQ) mode.",
        },
        { status: 400 }
      );
    }
  }

  // Validate skill IDs exist and are LIVE
  if (config.skillIds.length > 0) {
    const existingSkills = await prisma.skill.findMany({
      where: {
        id: { in: config.skillIds },
        ...liveSkill,
      },
      select: { id: true },
    });

    if (existingSkills.length !== config.skillIds.length) {
      return NextResponse.json(
        { error: "One or more requested skill IDs do not exist or are inactive" },
        { status: 400 }
      );
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.assessment.update({
      where: { id: assessment.id },
      data: {
        difficulty: config.difficulty,
        experienceLevel: config.experienceLevel,
        requestedCount: config.requestedCount,
        previewEnabled: config.previewEnabled,
        mode: config.mode,
        ...(updates.timeLimitSeconds !== undefined ? { timeLimitSeconds: updates.timeLimitSeconds } : {}),
      },
    });

    if (updates.skillIds !== undefined) {
      await tx.assessmentSkill.deleteMany({
        where: { assessmentId: assessment.id },
      });

      if (config.skillIds.length > 0) {
        await tx.assessmentSkill.createMany({
          data: config.skillIds.map((skillId) => ({
            id: generateId("ask"),
            assessmentId: assessment.id,
            skillId,
            origin: "USER_SELECTED",
          })),
        });
      }
    }
  });

  const refreshed = await prisma.assessment.findUniqueOrThrow({
    where: { id: assessment.id },
    include: {
      assessmentSkills: {
        include: { skill: true },
      },
    },
  });

  const dto: AssessmentConfigDTO = {
    id: refreshed.id,
    userId: refreshed.userId,
    flow: refreshed.flow as AssessmentFlow,
    mode: refreshed.mode as AssessmentMode,
    status: refreshed.status as AssessmentStatus,
    categoryId: refreshed.categoryId,
    areaOfInterestId: refreshed.areaOfInterestId,
    jobTitleId: refreshed.jobTitleId,
    difficulty: refreshed.difficulty as Difficulty,
    experienceLevel: refreshed.experienceLevel as ExperienceLevel | null,
    requestedCount: refreshed.requestedCount,
    previewEnabled: refreshed.previewEnabled,
    timeLimitSeconds: refreshed.timeLimitSeconds,
    createdAt: refreshed.createdAt.toISOString(),
    skills: refreshed.assessmentSkills.map((as) => ({
      id: as.id,
      skillId: as.skillId,
      origin: as.origin,
      skill: {
        id: as.skill.id,
        name: as.skill.name,
        normalizedName: as.skill.normalizedName,
        slug: as.skill.slug,
        groupName: as.skill.groupName,
        description: as.skill.description,
      },
    })),
  };

  return NextResponse.json({ assessment: dto });
}
