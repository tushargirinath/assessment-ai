import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  buildQuestionPreviewDTO,
  buildCodingQuestionTakeDTO,
  TakeAssessmentResponseDTO,
  McqQuestionPreviewDTO,
  CodingQuestionTakeDTO,
} from "@/lib/dto/question.dto";
import { finalizeAssessment, isAssessmentExpired } from "@/lib/assessment-finalizer";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;

    const assessment = await prisma.assessment.findUnique({
      where: { id },
      include: {
        assessmentQuestions: {
          include: { skill: true },
          orderBy: { sequence: "asc" },
        },
      },
    });

    if (!assessment || assessment.userId !== user.id) {
      return NextResponse.json({ error: "Assessment not found" }, { status: 404 });
    }

    // Check if time limit has expired (deadline + 10s grace period)
    if (isAssessmentExpired(assessment)) {
      await finalizeAssessment(assessment.id, user.id);
      return NextResponse.json(
        {
          error: "Assessment time limit has expired and assessment has been submitted.",
          expired: true,
        },
        { status: 400 }
      );
    }

    // Amendment 6: Resume support only allowed while status is IN_PROGRESS
    if (assessment.status !== "IN_PROGRESS") {
      return NextResponse.json(
        { error: `Assessment is not currently in progress (status: ${assessment.status})` },
        { status: 400 }
      );
    }

    // Fetch existing user answers
    const userAnswers = await prisma.userAnswer.findMany({
      where: {
        userId: user.id,
        assessmentQuestionId: {
          in: assessment.assessmentQuestions.map((q) => q.id),
        },
      },
    });

    const isCodingAssessment = assessment.mode === "CODING";
    const savedAnswers: Record<string, string> = {};
    const markedForReviewMap: Record<string, boolean> = {};
    const userAnswerMap = new Map<string, typeof userAnswers[0]>();

    for (const ans of userAnswers) {
      userAnswerMap.set(ans.assessmentQuestionId, ans);
      if (ans.submittedCode) {
        savedAnswers[ans.assessmentQuestionId] = ans.submittedCode;
      } else if (ans.selectedOptionKey) {
        savedAnswers[ans.assessmentQuestionId] = ans.selectedOptionKey;
      }
    }

    const formattedQuestions: (McqQuestionPreviewDTO | CodingQuestionTakeDTO)[] = assessment.assessmentQuestions.map((q) => {
      markedForReviewMap[q.id] = q.markedForReview;
      if (isCodingAssessment || q.kind === "CODING") {
        const ua = userAnswerMap.get(q.id);
        const subResult = ua && ua.passedTests !== null && ua.failedTests !== null
          ? {
              passedCount: ua.passedTests,
              failedCount: ua.failedTests,
              total: ua.passedTests + ua.failedTests,
              isCorrect: ua.isCorrect,
            }
          : null;
        return buildCodingQuestionTakeDTO(q, ua?.submittedCode, subResult, q.markedForReview);
      }
      return buildQuestionPreviewDTO(q) as McqQuestionPreviewDTO;
    });

    const serverNow = new Date().toISOString();
    let deadlineAt: string | null = null;
    if (assessment.timeLimitSeconds && assessment.startedAt) {
      deadlineAt = new Date(
        assessment.startedAt.getTime() + assessment.timeLimitSeconds * 1000
      ).toISOString();
    }

    const responseDto: TakeAssessmentResponseDTO = {
      assessment: {
        id: assessment.id,
        flow: assessment.flow,
        mode: assessment.mode,
        difficulty: assessment.difficulty,
        requestedCount: assessment.requestedCount,
        startedAt: assessment.startedAt?.toISOString() || null,
        timeLimitSeconds: assessment.timeLimitSeconds,
        deadlineAt,
        serverNow,
      },
      questions: formattedQuestions,
      savedAnswers,
      markedForReview: markedForReviewMap,
    };

    return NextResponse.json(responseDto);
  } catch (err: any) {
    console.error("Error retrieving assessment for taking:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
