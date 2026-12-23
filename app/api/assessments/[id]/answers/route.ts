import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { generateId } from "@/lib/id";
import { canAnswer } from "@/lib/assessment-state";
import { finalizeAssessment, isAssessmentExpired } from "@/lib/assessment-finalizer";
import { checkAutosaveInMemoryRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { candidateServerError } from "@/lib/api-error";

const SaveAnswerSchema = z.object({
  assessmentQuestionId: z.string().min(1),
  selectedOptionKey: z.string().min(1),
});

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rl = checkAutosaveInMemoryRateLimit(user.id, "autosave_answer");
    if (!rl.allowed) {
      return rateLimitResponse(rl.resetTimeMs);
    }

    const { id } = await params;

    const assessment = await prisma.assessment.findUnique({
      where: { id },
      include: {
        assessmentQuestions: true,
      },
    });

    if (!assessment || assessment.userId !== user.id) {
      return NextResponse.json({ error: "Assessment not found" }, { status: 404 });
    }

    if (!canAnswer(assessment.status)) {
      return NextResponse.json(
        { error: `Answers cannot be submitted when assessment is in '${assessment.status}'` },
        { status: 400 }
      );
    }

    if (isAssessmentExpired(assessment)) {
      await finalizeAssessment(assessment.id, user.id);
      return NextResponse.json(
        { error: "Time limit expired. Answers submitted after deadline are rejected.", expired: true },
        { status: 400 }
      );
    }

    const body = await request.json();
    const validated = SaveAnswerSchema.parse(body);

    const question = assessment.assessmentQuestions.find(
      (aq) => aq.id === validated.assessmentQuestionId
    );

    if (!question) {
      return NextResponse.json(
        { error: "Question does not belong to this assessment" },
        { status: 400 }
      );
    }

    // Verify optionKey exists in question snapshot
    const snap = question.snapshot as any;
    const validKeys = (snap.options || []).map((o: any) => o.key);
    if (!validKeys.includes(validated.selectedOptionKey)) {
      return NextResponse.json(
        { error: `Invalid option key '${validated.selectedOptionKey}' for this question` },
        { status: 400 }
      );
    }

    // Upsert user answer row
    const existing = await prisma.userAnswer.findFirst({
      where: {
        assessmentQuestionId: validated.assessmentQuestionId,
        userId: user.id,
      },
    });

    const now = new Date();

    if (existing) {
      await prisma.userAnswer.update({
        where: { id: existing.id },
        data: {
          selectedOptionKey: validated.selectedOptionKey,
          submittedAt: now,
        },
      });
    } else {
      await prisma.userAnswer.create({
        data: {
          id: generateId("ua"),
          assessmentQuestionId: validated.assessmentQuestionId,
          userId: user.id,
          selectedOptionKey: validated.selectedOptionKey,
          isCorrect: false, // Evaluated on submit
          score: 0,
          submittedAt: now,
        },
      });
    }

    return NextResponse.json({
      success: true,
      assessmentQuestionId: validated.assessmentQuestionId,
      selectedOptionKey: validated.selectedOptionKey,
    });
  } catch (err) {
    return candidateServerError(err, "PUT /api/assessments/[id]/answers", "Failed to save answer");
  }
}
