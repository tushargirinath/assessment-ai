import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { generateId } from "@/lib/id";
import { finalizeAssessment, isAssessmentExpired } from "@/lib/assessment-finalizer";
import { checkAutosaveInMemoryRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { candidateServerError } from "@/lib/api-error";

const MAX_CODE_BYTES = 20 * 1024; // 20 KB limit (Amendment 3)

const SaveCodeSchema = z.object({
  questionId: z.string().min(1),
  code: z.string().max(MAX_CODE_BYTES, "Submitted code exceeds maximum limit of 20 KB"),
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

    const rl = checkAutosaveInMemoryRateLimit(user.id, "autosave_code");
    if (!rl.allowed) {
      return rateLimitResponse(rl.resetTimeMs);
    }

    const { id } = await params;

    const assessment = await prisma.assessment.findUnique({
      where: { id },
      select: { id: true, userId: true, status: true, startedAt: true, timeLimitSeconds: true },
    });

    // Owner-only, IN_PROGRESS state required, 404 for others
    if (!assessment || assessment.userId !== user.id) {
      return NextResponse.json({ error: "Assessment not found" }, { status: 404 });
    }

    if (isAssessmentExpired(assessment)) {
      await finalizeAssessment(assessment.id, user.id);
      return NextResponse.json(
        { error: "Time limit expired. Code saved after deadline is rejected.", expired: true },
        { status: 400 }
      );
    }

    if (assessment.status !== "IN_PROGRESS") {
      return NextResponse.json({ error: "Assessment not found" }, { status: 404 });
    }

    const body = await request.json();
    const parsed = SaveCodeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid payload" },
        { status: 400 }
      );
    }

    const { questionId, code } = parsed.data;

    // Verify question belongs to this assessment
    const aq = await prisma.assessmentQuestion.findFirst({
      where: { id: questionId, assessmentId: assessment.id },
    });

    if (!aq) {
      return NextResponse.json({ error: "Question not found" }, { status: 404 });
    }

    // Upsert draft code in user_answers
    const existing = await prisma.userAnswer.findFirst({
      where: { userId: user.id, assessmentQuestionId: aq.id },
    });

    if (existing) {
      await prisma.userAnswer.update({
        where: { id: existing.id },
        data: {
          submittedCode: code,
          submittedAt: new Date(),
        },
      });
    } else {
      await prisma.userAnswer.create({
        data: {
          id: generateId("ua"),
          assessmentQuestionId: aq.id,
          userId: user.id,
          submittedCode: code,
          isCorrect: false,
          score: 0.0,
          submittedAt: new Date(),
        },
      });
    }

    return NextResponse.json({ success: true, savedAt: new Date().toISOString() });
  } catch (err) {
    return candidateServerError(err, "PUT /api/assessments/[id]/code", "Failed to save code");
  }
}
