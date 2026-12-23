import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { generateId } from "@/lib/id";
import { aiClient, mapSafeAiErrorMessage } from "@/lib/ai-client";
import { checkUserAiRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { extractSkillsDeterministic } from "@/lib/skills/normalize";
import { getCandidateJdById, validateLiveSetupChain } from "@/lib/catalog/queries";
import { liveSkill } from "@/lib/catalog/visibility";
import { JobDescriptionDTO, FinalSkillsGroupedDTO } from "@/lib/dto/jd.dto";
import { SkillDTO } from "@/lib/dto/catalog.dto";
import { candidateServerError } from "@/lib/api-error";

const JdActionSchema = z
  .object({
    existingJdId: z.string().min(1).optional(),
    generate: z.boolean().optional(),
    pastedText: z.string().trim().optional(),
  })
  .superRefine((data, ctx) => {
    const count =
      (data.existingJdId ? 1 : 0) +
      (data.generate === true ? 1 : 0) +
      (data.pastedText && data.pastedText.length > 0 ? 1 : 0);

    if (count !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          "Exactly one of existingJdId, generate=true, or pastedText must be provided",
      });
    }

    if (data.pastedText !== undefined && data.pastedText.length > 0) {
      if (data.pastedText.length < 50) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Pasted Job Description must be at least 50 characters",
          path: ["pastedText"],
        });
      }
      if (data.pastedText.length > 10000) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "Pasted Job Description cannot exceed 10,000 characters",
          path: ["pastedText"],
        });
      }
    }
  });

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;

    // 1. Verify assessment exists and belongs to current user
    const assessment = await prisma.assessment.findUnique({
      where: { id },
      include: {
        jobTitle: true,
        areaOfInterest: true,
      },
    });

    if (!assessment || assessment.userId !== user.id) {
      return NextResponse.json({ error: "Assessment not found" }, { status: 404 });
    }

    if (assessment.flow === "GENERAL" || !assessment.jobTitleId || !assessment.jobTitle) {
      return NextResponse.json(
        { error: "Job description is only applicable for role-based assessments" },
        { status: 400 }
      );
    }

    if (assessment.status !== "CONFIGURING") {
      return NextResponse.json(
        { error: "Assessment is not in CONFIGURING state" },
        { status: 400 }
      );
    }

    // 2. Validate input body
    let body: z.infer<typeof JdActionSchema>;
    try {
      const rawBody = await request.json();
      body = JdActionSchema.parse(rawBody);
    } catch (err: any) {
      const msg = err.errors?.[0]?.message || "Invalid request body";
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    // 3. Rate limiting for AI operations (10 calls per user per hour)
    if (body.generate || body.pastedText) {
      const rateCheck = await checkUserAiRateLimit(user.id);
      if (!rateCheck.allowed) {
        return rateLimitResponse(
          rateCheck.resetTimeMs,
          rateCheck.message ||
            "Rate limit exceeded. You may make at most 30 AI requests per hour. Please try again later."
        );
      }
    }

    // 4. External AI calls & Data Preparation BEFORE opening Prisma Transaction (Amendment 3)
    let finalJdId: string;
    let finalJdTitle: string;
    let finalJdContent: string;
    let finalJdSource: "LIBRARY" | "AI_GENERATED" | "USER_PASTED";
    let isNewJd = false;
    let jdSkillIds: string[] = [];

    if (assessment.status === "CONFIGURING") {
      const valid = await validateLiveSetupChain({
        categoryId: assessment.categoryId,
        areaOfInterestId: assessment.areaOfInterestId,
        jobTitleId: assessment.jobTitleId,
      });
      if (!valid.ok) {
        return NextResponse.json(
          { error: "This role is no longer available" },
          { status: 400 }
        );
      }
    }

    if (body.existingJdId) {
      const existingJd = await getCandidateJdById({
        userId: user.id,
        jdId: body.existingJdId,
      });

      if (!existingJd || existingJd.jobTitleId !== assessment.jobTitleId) {
        return NextResponse.json(
          { error: "Job description not found for this role" },
          { status: 404 }
        );
      }

      finalJdId = existingJd.id;
      finalJdTitle = existingJd.title;
      finalJdContent = existingJd.content;
      finalJdSource = existingJd.source as "LIBRARY" | "AI_GENERATED" | "USER_PASTED";
      jdSkillIds = existingJd.jdSkills.map((js) => js.skill.id);
    } else {
      // Generate with AI or Paste
      isNewJd = true;
      finalJdId = generateId("jd");

      if (body.generate) {
        finalJdSource = "AI_GENERATED";
        const normalizedExp =
          assessment.experienceLevel?.toUpperCase() === "JUNIOR"
            ? "JUNIOR"
            : assessment.experienceLevel?.toUpperCase() === "SENIOR"
              ? "SENIOR"
              : "MID";

        try {
          const generated = await aiClient.generateJd({
            jobTitle: assessment.jobTitle.name,
            area: assessment.areaOfInterest.name,
            experienceLevel: normalizedExp,
          });
          finalJdTitle = generated.title;
          finalJdContent = generated.content;
        } catch (err: any) {
          console.error("Failed to generate JD via AI service:", err instanceof Error ? err.name : "Error");
          return NextResponse.json(
            {
              error: mapSafeAiErrorMessage(err),
            },
            { status: 502 }
          );
        }
      } else {
        finalJdSource = "USER_PASTED";
        finalJdTitle = `${assessment.jobTitle.name} - Custom JD`;
        finalJdContent = body.pastedText!.trim();
      }

      // Fetch LIVE candidate skills for this area & job title
      const candidateSkills = await prisma.skill.findMany({
        where: {
          ...liveSkill,
          OR: [
            { areaOfInterestId: assessment.areaOfInterestId },
            { jobTitleSkills: { some: { jobTitleId: assessment.jobTitleId } } },
          ],
        },
        select: {
          id: true,
          name: true,
          normalizedName: true,
        },
      });

      // 1. Run deterministic regex match first
      const { matchedSkillIds: deterministicIds } = extractSkillsDeterministic(
        finalJdContent,
        candidateSkills
      );

      const matchedSet = new Set<string>(deterministicIds);

      // 2. Pass remaining candidates to AI service
      const remainingCandidates = candidateSkills
        .filter((s) => !matchedSet.has(s.id))
        .map((s) => ({
          id: s.id,
          name: s.name,
          normalizedName: s.normalizedName,
        }));

      if (remainingCandidates.length > 0) {
        try {
          const aiExtracted = await aiClient.extractSkills({
            jdText: finalJdContent,
            candidateSkills: remainingCandidates.slice(0, 100),
          });
          for (const sid of aiExtracted.skillIds) {
            matchedSet.add(sid);
          }
        } catch (err) {
          console.error("AI skill extraction failed, proceeding with deterministic matches:", err);
        }
      }

      jdSkillIds = Array.from(matchedSet);
    }

    // 5. Check if fallback to core job title skills is needed
    let targetSkillIds: string[];
    let usedFallback = false;
    let skillOrigin: "JD" | "JOB_TITLE";

    if (jdSkillIds.length > 0) {
      targetSkillIds = jdSkillIds;
      usedFallback = false;
      skillOrigin = "JD";
    } else {
      // Fallback to LIVE core skills from job_title_skills
      const coreSkills = await prisma.jobTitleSkill.findMany({
        where: {
          jobTitleId: assessment.jobTitleId,
          isCore: true,
          skill: { is: liveSkill },
        },
        select: { skillId: true },
      });

      let fallbackIds = coreSkills.map((c) => c.skillId);
      if (fallbackIds.length === 0) {
        const anyJobSkills = await prisma.jobTitleSkill.findMany({
          where: {
            jobTitleId: assessment.jobTitleId,
            skill: { is: liveSkill },
          },
          take: 5,
          select: { skillId: true },
        });
        fallbackIds = anyJobSkills.map((c) => c.skillId);
      }

      targetSkillIds = fallbackIds;
      usedFallback = true;
      skillOrigin = "JOB_TITLE";
    }

    // 6. DB Transaction - writes only (Amendment 3 & Amendment 4)
    await prisma.$transaction(async (tx) => {
      // Create new JD record if generated or pasted
      if (isNewJd) {
        await tx.jobDescription.create({
          data: {
            id: finalJdId,
            jobTitleId: assessment.jobTitleId!,
            title: finalJdTitle,
            content: finalJdContent,
            source: finalJdSource,
            experienceLevel: assessment.experienceLevel,
            isDefault: false,
            active: true,
            publish_status: "LIVE",
            published_at: new Date(),
            createdByUserId: user.id,
          },
        });

        if (jdSkillIds.length > 0) {
          await tx.jdSkill.createMany({
            data: jdSkillIds.map((sid) => ({
              id: generateId("jds"),
              jobDescriptionId: finalJdId,
              skillId: sid,
            })),
            skipDuplicates: true,
          });
        }
      }

      // Update assessment with JD details
      await tx.assessment.update({
        where: { id: assessment.id },
        data: {
          jobDescriptionId: finalJdId,
          jdSource: finalJdSource,
          jdText: finalJdContent,
        },
      });

      // Idempotent skill finalization: remove existing JD or JOB_TITLE skills (keep USER_SELECTED)
      await tx.assessmentSkill.deleteMany({
        where: {
          assessmentId: assessment.id,
          origin: { in: ["JD", "JOB_TITLE"] },
        },
      });

      // Flow 2 (BASIC_MCQ) should only contain JD / fallback skills
      if (assessment.flow === "BASIC_MCQ") {
        await tx.assessmentSkill.deleteMany({
          where: {
            assessmentId: assessment.id,
            origin: "USER_SELECTED",
          },
        });
      }

      // Insert newly finalized skills
      if (targetSkillIds.length > 0) {
        await tx.assessmentSkill.createMany({
          data: targetSkillIds.map((sid) => ({
            id: generateId("ask"),
            assessmentId: assessment.id,
            skillId: sid,
            origin: skillOrigin,
          })),
          skipDuplicates: true,
        });
      }
    });

    // 7. Assemble explicit DTO response
    const updatedJd = await prisma.jobDescription.findUnique({
      where: { id: finalJdId },
      include: {
        jdSkills: {
          include: { skill: true },
        },
      },
    });

    const allAssessmentSkills = await prisma.assessmentSkill.findMany({
      where: { assessmentId: assessment.id },
      include: { skill: true },
    });

    const mapToSkillDTO = (s: { id: string; name: string; normalizedName: string; slug: string; groupName: string | null; description: string | null }): SkillDTO => ({
      id: s.id,
      name: s.name,
      normalizedName: s.normalizedName,
      slug: s.slug,
      groupName: s.groupName,
      description: s.description,
    });

    const userSelectedSkills: SkillDTO[] = [];
    const jdSkills: SkillDTO[] = [];
    const fallbackSkills: SkillDTO[] = [];
    const allSkillsMap = new Map<string, SkillDTO>();

    for (const as of allAssessmentSkills) {
      const dto = mapToSkillDTO(as.skill);
      allSkillsMap.set(dto.id, dto);

      if (as.origin === "USER_SELECTED") {
        userSelectedSkills.push(dto);
      } else if (as.origin === "JD") {
        jdSkills.push(dto);
      } else if (as.origin === "JOB_TITLE") {
        fallbackSkills.push(dto);
      }
    }

    const jdDto: JobDescriptionDTO = {
      id: updatedJd!.id,
      jobTitleId: updatedJd!.jobTitleId,
      title: updatedJd!.title,
      content: updatedJd!.content,
      source: updatedJd!.source as "LIBRARY" | "AI_GENERATED" | "USER_PASTED",
      experienceLevel: updatedJd!.experienceLevel,
      isDefault: updatedJd!.isDefault,
      createdAt: updatedJd!.createdAt.toISOString(),
      skills: updatedJd!.jdSkills.map((js) => mapToSkillDTO(js.skill)),
    };

    const skillsDto: FinalSkillsGroupedDTO = {
      userSelectedSkills,
      jdSkills,
      fallbackSkills,
      allSkills: Array.from(allSkillsMap.values()),
      usedFallback,
    };

    return NextResponse.json({
      success: true,
      jd: jdDto,
      skills: skillsDto,
    });
  } catch (err: any) {
    if (err?.statusCode === 400 || err?.statusCode === 404 || err?.statusCode === 409) {
      return NextResponse.json({ error: "Unable to process job description request." }, { status: err.statusCode });
    }
    return candidateServerError(err, "POST /api/assessments/[id]/jd", "Failed to finalize Job Description");
  }
}
