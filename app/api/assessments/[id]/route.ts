import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { checkUserAbandonDeleteRateLimit, rateLimitResponse } from "@/lib/rate-limit";

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const rl = await checkUserAbandonDeleteRateLimit(user.id);
  if (!rl.allowed) {
    return rateLimitResponse(rl.resetTimeMs);
  }

  const { id } = await params;

  // Verify ownership: Return 404 if not found or not owned by user
  const assessment = await prisma.assessment.findUnique({
    where: { id },
    select: { id: true, userId: true, status: true },
  });

  if (!assessment || assessment.userId !== user.id) {
    return NextResponse.json({ error: "Assessment not found" }, { status: 404 });
  }

  // CRITICAL: Deleting an assessment must never clear the user_question_history table.
  // The 30-day anti-repetition rule requires that questions attempted in this assessment
  // remain recorded so they are not repeated in future assessments within 30 days.
  // We explicitly delete user_answers, assessment_questions, assessment_skills,
  // and the assessment row in a single atomic transaction.
  await prisma.$transaction(async (tx) => {
    // 1. Find all question IDs for this assessment to delete associated user_answers
    const questions = await tx.assessmentQuestion.findMany({
      where: { assessmentId: id },
      select: { id: true },
    });
    const questionIds = questions.map((q) => q.id);

    // 2. Delete user answers
    if (questionIds.length > 0) {
      await tx.userAnswer.deleteMany({
        where: { assessmentQuestionId: { in: questionIds } },
      });
    }

    // 3. Delete assessment questions
    await tx.assessmentQuestion.deleteMany({
      where: { assessmentId: id },
    });

    // 4. Delete assessment skills
    await tx.assessmentSkill.deleteMany({
      where: { assessmentId: id },
    });

    // 5. Delete assessment record
    await tx.assessment.delete({
      where: { id },
    });
  });

  return new NextResponse(null, { status: 204 });
}
