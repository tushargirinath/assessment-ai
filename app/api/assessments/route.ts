import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { generateId } from "@/lib/id";
import { liveArea, liveCategory, liveJobTitle, liveSkill } from "@/lib/catalog/visibility";
import {
  isCandidateCodingRequiresLibrary,
  isRoleCodingAvailable,
} from "@/lib/catalog/coding-availability";
import { checkUserCreateAssessmentRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import {
  CreateAssessmentInputSchema,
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

export async function POST(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rl = await checkUserCreateAssessmentRateLimit(user.id);
  if (!rl.allowed) {
    return rateLimitResponse(rl.resetTimeMs);
  }

  const configuringCount = await prisma.assessment.count({
    where: { userId: user.id, status: "CONFIGURING" },
  });
  if (configuringCount >= 20) {
    return NextResponse.json(
      {
        error:
          "You already have 20 draft assessments in progress. Please delete or complete an existing draft before creating a new one.",
      },
      { status: 400 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parseResult = CreateAssessmentInputSchema.safeParse(body);
  if (!parseResult.success) {
    return NextResponse.json(
      { error: "Validation failed", details: parseResult.error.format() },
      { status: 400 }
    );
  }

  const input = parseResult.data;

  // Verify category, area, and optional jobTitle concurrently using full visibility chain
  const [category, area, jobTitle] = await Promise.all([
    prisma.category.findFirst({
      where: { id: input.categoryId, ...liveCategory },
    }),
    prisma.areaOfInterest.findFirst({
      where: { id: input.areaOfInterestId, ...liveArea },
    }),
    input.jobTitleId
      ? prisma.jobTitle.findFirst({
          where: { id: input.jobTitleId, ...liveJobTitle },
        })
      : Promise.resolve(null),
  ]);

  if (!category) {
    return NextResponse.json({ error: "Category not found or inactive" }, { status: 400 });
  }

  if (!area || area.categoryId !== category.id) {
    return NextResponse.json(
      { error: "Area of Interest not found or does not match category" },
      { status: 400 }
    );
  }

  let jobTitleFlow: AssessmentFlow | null = null;
  if (area.assessmentClassification === "ROLE_BASED") {
    if (!input.jobTitleId) {
      return NextResponse.json(
        { error: "Role-based assessment requires a job title" },
        { status: 400 }
      );
    }
    if (!jobTitle || jobTitle.areaOfInterestId !== area.id) {
      return NextResponse.json(
        { error: "Job title not found or does not match area of interest" },
        { status: 400 }
      );
    }
    jobTitleFlow = jobTitle.assessmentFlow as AssessmentFlow;
  }

  // Validate server-side flow rules
  const validation = validateFlowRules({
    classification: area.assessmentClassification as "GENERAL" | "ROLE_BASED",
    jobTitleFlow,
    isCustom: input.isCustom,
    input: {
      difficulty: input.difficulty,
      experienceLevel: input.experienceLevel,
      requestedCount: input.requestedCount,
      previewEnabled: input.previewEnabled,
      mode: input.mode,
      skillIds: input.skillIds,
      jobTitleId: input.jobTitleId,
    },
  });

  if (!validation.success) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  const config = validation.data;

  if (config.mode === "CODING" && isCandidateCodingRequiresLibrary()) {
    const codingOk = input.jobTitleId
      ? await isRoleCodingAvailable(input.jobTitleId)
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

  // Validate that all requested skill IDs actually exist and are LIVE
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

  // Create assessment and assessment_skills in transaction
  const assessmentId = generateId("asmt");

  const created = await prisma.$transaction(async (tx) => {
    const assessment = await tx.assessment.create({
      data: {
        id: assessmentId,
        userId: user.id,
        flow: config.flow,
        mode: config.mode,
        status: "CONFIGURING",
        categoryId: category.id,
        areaOfInterestId: area.id,
        jobTitleId: input.jobTitleId || null,
        difficulty: config.difficulty,
        experienceLevel: config.experienceLevel,
        requestedCount: config.requestedCount,
        previewEnabled: config.previewEnabled,
        timeLimitSeconds: input.timeLimitSeconds ?? null,
      },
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

    return assessment;
  });

  // Fetch full assessment with skills to return DTO
  const result = await prisma.assessment.findUniqueOrThrow({
    where: { id: created.id },
    include: {
      assessmentSkills: {
        include: { skill: true },
      },
    },
  });

  const dto: AssessmentConfigDTO = {
    id: result.id,
    userId: result.userId,
    flow: result.flow as AssessmentFlow,
    mode: result.mode as AssessmentMode,
    status: result.status as AssessmentStatus,
    categoryId: result.categoryId,
    areaOfInterestId: result.areaOfInterestId,
    jobTitleId: result.jobTitleId,
    difficulty: result.difficulty as Difficulty,
    experienceLevel: result.experienceLevel as ExperienceLevel | null,
    requestedCount: result.requestedCount,
    previewEnabled: result.previewEnabled,
    timeLimitSeconds: result.timeLimitSeconds,
    createdAt: result.createdAt.toISOString(),
    skills: result.assessmentSkills.map((as) => ({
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

  return NextResponse.json({ assessment: dto }, { status: 201 });
}
