import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { aiClient } from "@/lib/ai-client";
import {
  checkUserAiRateLimit,
  checkUserReplaceRateLimit,
  rateLimitResponse,
} from "@/lib/rate-limit";
import { candidateServerError } from "@/lib/api-error";
import { selectQuestions, shuffleAiQuestionOptions } from "@/lib/selection/selectQuestions";
import { canReplace } from "@/lib/assessment-state";
import { buildQuestionPreviewDTO } from "@/lib/dto/question.dto";

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; qid: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const replaceRl = await checkUserReplaceRateLimit(user.id);
    if (!replaceRl.allowed) {
      return rateLimitResponse(replaceRl.resetTimeMs);
    }

    const { id, qid } = await params;

    const assessment = await prisma.assessment.findUnique({
      where: { id },
      include: {
        jobTitle: true,
        assessmentSkills: {
          include: { skill: true },
        },
        assessmentQuestions: {
          include: { skill: true },
        },
      },
    });

    if (!assessment || assessment.userId !== user.id) {
      return NextResponse.json({ error: "Assessment not found" }, { status: 404 });
    }

    if (!canReplace(assessment.status)) {
      return NextResponse.json(
        { error: `Question replacement is only allowed while assessment is in PREVIEW (current: ${assessment.status})` },
        { status: 400 }
      );
    }

    const targetQuestion = assessment.assessmentQuestions.find((aq) => aq.id === qid);
    if (!targetQuestion) {
      return NextResponse.json({ error: "Question not found in this assessment" }, { status: 404 });
    }

    const isCodingAssessment = assessment.mode === "CODING";

    // Exclude all library questions currently in this assessment
    const excludedIds = assessment.assessmentQuestions
      .map((aq) => (isCodingAssessment ? aq.codingQuestionId : aq.libraryQuestionId))
      .filter((lid): lid is string => Boolean(lid));

    // Try finding a replacement from the library first (matching same skill)
    const selection = await selectQuestions({
      userId: user.id,
      flow: assessment.flow as any,
      categoryId: assessment.categoryId,
      areaId: assessment.areaOfInterestId,
      jobTitleId: assessment.jobTitleId,
      finalSkillIds: [targetQuestion.skillId],
      difficulty: assessment.difficulty,
      experienceLevel: assessment.experienceLevel,
      requestedCount: 1,
      excludedQuestionIds: excludedIds,
      kind: isCodingAssessment ? "CODING" : "MCQ",
    });

    let replacementData: {
      source: "LIBRARY" | "AI";
      libraryQuestionId: string | null;
      codingQuestionId?: string | null;
      skillId: string;
      snapshot: any;
    };

    if (selection.selectedQuestions.length > 0) {
      const lq = selection.selectedQuestions[0];
      if (isCodingAssessment) {
        replacementData = {
          source: "LIBRARY",
          libraryQuestionId: null,
          codingQuestionId: lq.libraryQuestionId,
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
      } else {
        replacementData = {
          source: "LIBRARY",
          libraryQuestionId: lq.libraryQuestionId,
          codingQuestionId: null,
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
      }
    } else {
      // Need AI replacement. Check rate limit first (Amendment 5)
      const rateLimitCheck = await checkUserAiRateLimit(user.id);
      if (!rateLimitCheck.allowed) {
        // Fallback: check if ANY other final skill has an eligible library question
        const allFinalSkillIds = assessment.assessmentSkills.map((as) => as.skillId);
        const fallbackSelection = await selectQuestions({
          userId: user.id,
          flow: assessment.flow as any,
          categoryId: assessment.categoryId,
          areaId: assessment.areaOfInterestId,
          jobTitleId: assessment.jobTitleId,
          finalSkillIds: allFinalSkillIds,
          difficulty: assessment.difficulty,
          experienceLevel: assessment.experienceLevel,
          requestedCount: 1,
          excludedQuestionIds: excludedIds,
          kind: isCodingAssessment ? "CODING" : "MCQ",
        });

        if (fallbackSelection.selectedQuestions.length > 0) {
          const flq = fallbackSelection.selectedQuestions[0];
          if (isCodingAssessment) {
            replacementData = {
              source: "LIBRARY",
              libraryQuestionId: null,
              codingQuestionId: flq.libraryQuestionId,
              skillId: flq.skillId,
              snapshot: {
                title: flq.title,
                problemStatement: flq.problemStatement,
                difficulty: flq.difficulty,
                language: flq.language,
                functionName: flq.functionName,
                starterCode: flq.starterCode,
                constraints: flq.constraints,
                testCases: flq.testCases,
              },
            };
          } else {
            replacementData = {
              source: "LIBRARY",
              libraryQuestionId: flq.libraryQuestionId,
              codingQuestionId: null,
              skillId: flq.skillId,
              snapshot: {
                text: flq.questionText,
                difficulty: flq.difficulty,
                explanation: flq.explanation,
                options: (flq.options || []).map((opt) => ({
                  key: opt.key,
                  text: opt.text,
                  isCorrect: opt.isCorrect,
                })),
              },
            };
          }
        } else {
          return NextResponse.json(
            { error: "AI rate limit reached and no library questions are available for replacement." },
            { status: 429 }
          );
        }
      } else if (isCodingAssessment) {
        // AI Coding Challenge replacement
        const skillName = targetQuestion.skill?.name || "General";
        const aiRes = await aiClient.generateCodingChallenges({
          count: 1,
          difficulty: assessment.difficulty,
          experienceLevel: assessment.experienceLevel,
          jobTitle: assessment.jobTitle?.name,
          skills: [{ id: targetQuestion.skillId, name: skillName }],
          existingTitles: assessment.assessmentQuestions.map((aq) => {
            const snap = aq.snapshot as any;
            return snap?.title || "";
          }),
        });

        if (!aiRes.challenges || aiRes.challenges.length === 0) {
          return NextResponse.json(
            { error: "AI service was unable to generate a replacement coding challenge. Please try again." },
            { status: 502 }
          );
        }

        const generated = aiRes.challenges[0];
        replacementData = {
          source: "AI",
          libraryQuestionId: null,
          codingQuestionId: null,
          skillId: targetQuestion.skillId,
          snapshot: {
            title: generated.title,
            problemStatement: generated.problemStatement,
            difficulty: assessment.difficulty,
            language: generated.language,
            functionName: generated.functionName,
            starterCode: generated.starterCode,
            constraints: generated.constraints || null,
            testCases: generated.testCases,
            referenceSolution: generated.referenceSolution, // server snapshot only
          },
        };
      } else {
        // Generate via AI for MCQ
        const skillName = targetQuestion.skill?.name || "General";
        const existingTexts = assessment.assessmentQuestions.map((aq) => {
          const snap = aq.snapshot as any;
          return snap?.text || "";
        });

        const aiRes = await aiClient.generateQuestions({
          count: 1,
          difficulty: assessment.difficulty,
          experienceLevel: assessment.experienceLevel,
          jobTitle: assessment.jobTitle?.name,
          skills: [{ id: targetQuestion.skillId, name: skillName }],
          existingQuestionTexts: existingTexts,
        });

        if (!aiRes.questions || aiRes.questions.length === 0) {
          return NextResponse.json(
            { error: "AI service was unable to generate a replacement question. Please try again." },
            { status: 502 }
          );
        }

        const generated = aiRes.questions[0];
        const shuffled = shuffleAiQuestionOptions(generated.options);

        replacementData = {
          source: "AI",
          libraryQuestionId: null,
          codingQuestionId: null,
          skillId: targetQuestion.skillId,
          snapshot: {
            text: generated.question,
            difficulty: assessment.difficulty,
            explanation: generated.explanation || null,
            options: shuffled,
          },
        };
      }
    }

    // Update in database preserving sequence
    const updated = await prisma.assessmentQuestion.update({
      where: { id: qid },
      data: {
        source: replacementData.source,
        libraryQuestionId: isCodingAssessment ? null : replacementData.libraryQuestionId,
        codingQuestionId: isCodingAssessment ? (replacementData.codingQuestionId || null) : null,
        skillId: replacementData.skillId,
        snapshot: replacementData.snapshot,
        replacedQuestionId: qid,
      },
      include: { skill: true },
    });

    return NextResponse.json({
      success: true,
      question: buildQuestionPreviewDTO(updated),
    });
  } catch (err) {
    return candidateServerError(err, "POST /api/assessments/[id]/questions/[qid]/replace", "Failed to replace question");
  }
}
