import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { generateId } from "@/lib/id";
import { validateLiveSetupChain } from "@/lib/catalog/queries";
import { liveSkill } from "@/lib/catalog/visibility";
import { aiClient } from "@/lib/ai-client";
import { checkUserAiRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import {
  selectQuestions,
  calculateAiSkillAllocation,
  shuffleAiQuestionOptions,
} from "@/lib/selection/selectQuestions";
import { canGenerate } from "@/lib/assessment-state";
import { buildQuestionPreviewDTO } from "@/lib/dto/question.dto";
import { candidateServerError } from "@/lib/api-error";
import {
  MAX_SHORTFALL_RETRY_ROUNDS,
  MAX_AI_TIME_BUDGET_MS,
} from "@/lib/constants";

// maxDuration is configured centrally in vercel.json

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const routeStartTime = Date.now();
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;

    const assessment = await prisma.assessment.findUnique({
      where: { id },
      include: {
        category: true,
        areaOfInterest: true,
        jobTitle: true,
        assessmentSkills: {
          include: { skill: true },
        },
      },
    });

    if (!assessment || assessment.userId !== user.id) {
      return NextResponse.json({ error: "Assessment not found" }, { status: 404 });
    }

    const isCodingAssessment = assessment.mode === "CODING";

    // Idempotency: if already generated, return the existing question set
    if (["GENERATED", "PREVIEW", "IN_PROGRESS", "COMPLETED"].includes(assessment.status)) {
      const existingQuestions = await prisma.assessmentQuestion.findMany({
        where: { assessmentId: assessment.id },
        include: { skill: true },
        orderBy: { sequence: "asc" },
      });

      return NextResponse.json({
        success: true,
        status: assessment.status,
        previewEnabled: assessment.previewEnabled,
        questions: existingQuestions.map(buildQuestionPreviewDTO),
      });
    }

    if (!canGenerate(assessment.status)) {
      return NextResponse.json(
        { error: `Assessment cannot be generated from status '${assessment.status}'` },
        { status: 400 }
      );
    }

    // Re-validate visibility chain when continuing from CONFIGURING
    const valid = await validateLiveSetupChain({
      categoryId: assessment.categoryId,
      areaOfInterestId: assessment.areaOfInterestId,
      jobTitleId: assessment.jobTitleId,
      skillIds: assessment.assessmentSkills.map((as) => as.skillId),
    });
    if (!valid.ok) {
      return NextResponse.json(
        { error: "This role is no longer available" },
        { status: 400 }
      );
    }

    // For Flows 2-4, verify final skills exist
    if (assessment.flow !== "GENERAL" && assessment.assessmentSkills.length === 0) {
      return NextResponse.json(
        { error: "Assessment skills must be finalized before generating questions" },
        { status: 400 }
      );
    }

    const finalSkillIds = assessment.flow === "GENERAL"
      ? []
      : assessment.assessmentSkills.map((as) => as.skillId);

    const userSelectedSkillIds = assessment.assessmentSkills
      .filter((as) => as.origin === "USER_SELECTED")
      .map((as) => as.skillId);

    const jdSkillIds = assessment.assessmentSkills
      .filter((as) => as.origin === "JD")
      .map((as) => as.skillId);

    // 1. Run centralized selection engine for library questions
    const selection = await selectQuestions({
      userId: user.id,
      flow: assessment.flow as any,
      categoryId: assessment.categoryId,
      areaId: assessment.areaOfInterestId,
      jobTitleId: assessment.jobTitleId,
      finalSkillIds,
      userSelectedSkillIds,
      jdSkillIds,
      difficulty: assessment.difficulty,
      experienceLevel: assessment.experienceLevel,
      requestedCount: assessment.requestedCount,
      kind: isCodingAssessment ? "CODING" : "MCQ",
    });

    const libraryQuestions = selection.selectedQuestions;
    let remainingCount = selection.remainingCount;

    // 2. Prepare AI questions if remainingCount > 0
    interface PreparedQuestion {
      source: "LIBRARY" | "AI";
      libraryQuestionId?: string | null;
      codingQuestionId?: string | null;
      skillId: string;
      snapshot: any;
    }

    const allPrepared: PreparedQuestion[] = libraryQuestions.map((lq) => {
      if (isCodingAssessment) {
        return {
          source: "LIBRARY",
          codingQuestionId: lq.libraryQuestionId,
          libraryQuestionId: null,
          skillId: lq.skillId,
          snapshot: {
            title: lq.title,
            problemStatement: lq.problemStatement,
            difficulty: lq.difficulty,
            language: lq.language,
            functionName: lq.functionName,
            starterCode: lq.starterCode,
            constraints: lq.constraints,
            testCases: lq.testCases,
          },
        };
      }
      return {
        source: "LIBRARY",
        codingQuestionId: null,
        libraryQuestionId: lq.libraryQuestionId,
        skillId: lq.skillId,
        snapshot: {
          text: lq.questionText,
          difficulty: lq.difficulty,
          explanation: lq.explanation,
          options: (lq.options || []).map((opt) => ({
            key: opt.key,
            text: opt.text,
            isCorrect: opt.isCorrect,
          })),
        },
      };
    });

    if (remainingCount > 0) {
      // Check AI rate limit (Amendment 5)
      const rateLimitCheck = await checkUserAiRateLimit(user.id);
      if (!rateLimitCheck.allowed) {
        return rateLimitResponse(
          rateLimitCheck.resetTimeMs,
          rateLimitCheck.message ||
            "AI generation rate limit exceeded. Please wait before generating additional questions."
        );
      }

      // Calculate allocation across skills with largest shortfall (Amendment 3)
      let targetSkillIdsForAi = finalSkillIds;
      if (assessment.flow === "GENERAL") {
        const areaSkills = await prisma.skill.findMany({
          where: { areaOfInterestId: assessment.areaOfInterestId, ...liveSkill },
          select: { id: true },
        });
        targetSkillIdsForAi = areaSkills.map((s) => s.id);
        if (targetSkillIdsForAi.length === 0) {
          const anySkill = await prisma.skill.findFirst({
            where: liveSkill,
            select: { id: true },
          });
          if (anySkill) targetSkillIdsForAi = [anySkill.id];
        }
      }

      const allocations = calculateAiSkillAllocation(
        remainingCount,
        targetSkillIdsForAi,
        selection.libraryQuestionsBySkill
      );

      const targetSkillObjects = await prisma.skill.findMany({
        where: { id: { in: allocations.map((a) => a.skillId) }, ...liveSkill },
        select: { id: true, name: true },
      });
      const skillMap = new Map(targetSkillObjects.map((s) => [s.id, s.name]));
      let lastAiError: string | null = null;

      if (isCodingAssessment) {
        // --- CODING MODE AI GENERATION ---
        const codingSkillsTarget = allocations.map((a) => ({
          id: a.skillId,
          name: skillMap.get(a.skillId) || "General",
        }));

        let codingAttempts = 0;
        while (
          allPrepared.length < assessment.requestedCount &&
          codingAttempts < MAX_SHORTFALL_RETRY_ROUNDS &&
          Date.now() - routeStartTime < MAX_AI_TIME_BUDGET_MS
        ) {
          codingAttempts++;
          const missingCount = assessment.requestedCount - allPrepared.length;
          // Batch at most 3 challenges per call
          const batchCount = Math.min(missingCount, 3);
          try {
            const aiRes = await aiClient.generateCodingChallenges({
              count: batchCount,
              difficulty: assessment.difficulty,
              experienceLevel: assessment.experienceLevel,
              jobTitle: assessment.jobTitle?.name,
              skills: codingSkillsTarget,
              existingTitles: allPrepared.map((q) => q.snapshot.title || ""),
            });

            for (const ch of aiRes.challenges) {
              if (allPrepared.length >= assessment.requestedCount) break;
              allPrepared.push({
                source: "AI",
                codingQuestionId: null,
                libraryQuestionId: null,
                skillId: ch.skillId,
                snapshot: {
                  title: ch.title,
                  problemStatement: ch.problemStatement,
                  difficulty: assessment.difficulty,
                  language: ch.language,
                  functionName: ch.functionName,
                  starterCode: ch.starterCode,
                  constraints: ch.constraints || null,
                  testCases: ch.testCases,
                  referenceSolution: ch.referenceSolution, // server snapshot only
                },
              });
            }
          } catch (err: any) {
            console.error("AI coding challenge generation batch error:", err);
            break;
          }
        }
      } else {
        // --- MCQ MODE AI GENERATION ---
        const batches: { count: number; skills: { id: string; name: string }[] }[] = [];
        let currentBatchCount = 0;
        let currentBatchSkills: { id: string; name: string }[] = [];

        for (const alloc of allocations) {
          const sName = skillMap.get(alloc.skillId) || "General";
          for (let i = 0; i < alloc.count; i++) {
            currentBatchSkills.push({ id: alloc.skillId, name: sName });
            currentBatchCount++;
            if (currentBatchCount === 10) {
              batches.push({ count: currentBatchCount, skills: currentBatchSkills });
              currentBatchCount = 0;
              currentBatchSkills = [];
            }
          }
        }
        if (currentBatchCount > 0) {
          batches.push({ count: currentBatchCount, skills: currentBatchSkills });
        }

        const existingTexts = allPrepared.map((q) => q.snapshot.text);

        const maxParallelEnv = process.env.AI_MAX_PARALLEL
          ? parseInt(process.env.AI_MAX_PARALLEL, 10)
          : 2;
        const maxParallel = Math.max(1, maxParallelEnv);
        const generatedAiQuestions: any[] = [];

        if (maxParallel === 1) {
          // Sequential batch execution in free tier mode to minimize request rate spikes
          for (const batch of batches) {
            try {
              const res = await aiClient.generateQuestions({
                count: batch.count,
                difficulty: assessment.difficulty,
                experienceLevel: assessment.experienceLevel,
                jobTitle: assessment.jobTitle?.name,
                skills: batch.skills,
                existingQuestionTexts: existingTexts,
              });
              generatedAiQuestions.push(...res.questions);
            } catch (err: any) {
              console.error("AI question generation batch error:", err);
              lastAiError = err?.message || "AI generation service error";
              if (lastAiError && lastAiError.includes("daily free AI quota")) {
                break;
              }
            }
          }
        } else {
          const batchPromises = batches.map(async (batch) => {
            try {
              const res = await aiClient.generateQuestions({
                count: batch.count,
                difficulty: assessment.difficulty,
                experienceLevel: assessment.experienceLevel,
                jobTitle: assessment.jobTitle?.name,
                skills: batch.skills,
                existingQuestionTexts: existingTexts,
              });
              return res.questions;
            } catch (err: any) {
              console.error("AI question generation batch error:", err);
              lastAiError = err?.message || "AI generation service error";
              return [];
            }
          });

          const batchResults = await Promise.all(batchPromises);
          generatedAiQuestions.push(...batchResults.flat());
        }

        for (const gq of generatedAiQuestions) {
          if (allPrepared.length >= assessment.requestedCount) break;
          const shuffledOptions = shuffleAiQuestionOptions(gq.options);

          allPrepared.push({
            source: "AI",
            codingQuestionId: null,
            libraryQuestionId: null,
            skillId: gq.skillId,
            snapshot: {
              text: gq.question,
              difficulty: assessment.difficulty,
              explanation: gq.explanation || null,
              options: shuffledOptions,
            },
          });
        }

        // Bounded retry for shortfall (at most 3 rounds, time budget < maxDuration)
        let retryAttempts = 0;
        while (
          allPrepared.length < assessment.requestedCount &&
          retryAttempts < MAX_SHORTFALL_RETRY_ROUNDS &&
          Date.now() - routeStartTime < MAX_AI_TIME_BUDGET_MS
        ) {
          if (lastAiError && lastAiError.includes("daily free AI quota")) {
            break;
          }
          retryAttempts++;
          const shortfall = assessment.requestedCount - allPrepared.length;
          const batchCount = Math.min(shortfall, 10);
          const retryAllocations = calculateAiSkillAllocation(
            batchCount,
            targetSkillIdsForAi,
            {}
          );
          const retrySkills: { id: string; name: string }[] = [];
          for (const alloc of retryAllocations) {
            const sName = skillMap.get(alloc.skillId) || "General";
            for (let i = 0; i < alloc.count; i++) {
              retrySkills.push({ id: alloc.skillId, name: sName });
            }
          }
          try {
            const res = await aiClient.generateQuestions({
              count: Math.min(retrySkills.length, 10),
              difficulty: assessment.difficulty,
              experienceLevel: assessment.experienceLevel,
              jobTitle: assessment.jobTitle?.name,
              skills: retrySkills.slice(0, 10),
              existingQuestionTexts: allPrepared.map((q) => q.snapshot.text),
            });
            for (const gq of res.questions) {
              if (allPrepared.length >= assessment.requestedCount) break;
              const shuffledOptions = shuffleAiQuestionOptions(gq.options);
              allPrepared.push({
                source: "AI",
                codingQuestionId: null,
                libraryQuestionId: null,
                skillId: gq.skillId,
                snapshot: {
                  text: gq.question,
                  difficulty: assessment.difficulty,
                  explanation: gq.explanation || null,
                  options: shuffledOptions,
                },
              });
            }
          } catch (err: any) {
            console.error("Shortfall retry error:", err);
            lastAiError = err?.message || "AI generation service error";
            break;
          }
        }
      }

      // Question count guarantee: must reach requested count
      if (allPrepared.length < assessment.requestedCount) {
        if (lastAiError && lastAiError.includes("daily free AI quota")) {
          return NextResponse.json(
            {
              error: "The daily free AI quota is used up. It resets at 5:30 AM IST. Library-only assessments still work.",
            },
            { status: 429 }
          );
        }

        // Return 502 with clear message, assessment remains in CONFIGURING
        const reasonMsg = lastAiError
          ? ` (${lastAiError})`
          : "";
        return NextResponse.json(
          {
            error: `Unable to generate the requested ${assessment.requestedCount} questions (generated ${allPrepared.length})${reasonMsg}. Please try again.`,
          },
          { status: 502 }
        );
      }
    }

    // 3. Atomic Database Transition (Amendment 1)
    const nextStatus = assessment.previewEnabled ? "PREVIEW" : "GENERATED";

    await prisma.$transaction(async (tx) => {
      // Conditional status update: must change exactly 1 row
      const updateResult = await tx.assessment.updateMany({
        where: {
          id: assessment.id,
          userId: user.id,
          status: "CONFIGURING",
        },
        data: {
          status: nextStatus,
        },
      });

      if (updateResult.count !== 1) {
        throw new Error("Concurrent operation: assessment has already been generated.");
      }

      // Insert snapshot rows
      await tx.assessmentQuestion.createMany({
        data: allPrepared.slice(0, assessment.requestedCount).map((q, idx) => ({
          id: generateId("aq"),
          assessmentId: assessment.id,
          sequence: idx + 1,
          kind: isCodingAssessment ? "CODING" : "MCQ",
          source: q.source,
          libraryQuestionId: isCodingAssessment ? null : (q.libraryQuestionId || null),
          codingQuestionId: isCodingAssessment ? (q.codingQuestionId || null) : null,
          skillId: q.skillId,
          snapshot: q.snapshot,
        })),
      });
    });

    // 4. Return sanitized DTOs
    const createdQuestions = await prisma.assessmentQuestion.findMany({
      where: { assessmentId: assessment.id },
      include: { skill: true },
      orderBy: { sequence: "asc" },
    });

    const libraryCount = createdQuestions.filter((q) => q.source === "LIBRARY").length;
    const aiCount = createdQuestions.filter((q) => q.source === "AI").length;

    return NextResponse.json({
      success: true,
      status: nextStatus,
      previewEnabled: assessment.previewEnabled,
      libraryCount,
      aiCount,
      totalCount: createdQuestions.length,
      questions: createdQuestions.map(buildQuestionPreviewDTO),
    });
  } catch (err: any) {
    if (typeof err?.message === "string" && err.message.includes("Concurrent")) {
      return NextResponse.json(
        { error: "Assessment was modified concurrently. Please refresh and try again." },
        { status: 409 }
      );
    }
    return candidateServerError(err, "POST /api/assessments/[id]/generate", "Failed to generate assessment questions");
  }
}
