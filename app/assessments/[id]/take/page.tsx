import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { TopBar } from "@/components/layout/top-bar";
import {
  buildQuestionPreviewDTO,
  buildCodingQuestionTakeDTO,
  McqQuestionPreviewDTO,
  CodingQuestionTakeDTO,
} from "@/lib/dto/question.dto";
import { TakeClient } from "./take-client";
import { CodingTakeClient } from "./coding-take-client";

export const dynamic = "force-dynamic";

export default async function TakeAssessmentPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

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
    notFound();
  }

  // If already completed, redirect to result
  if (assessment.status === "COMPLETED") {
    redirect(`/assessments/${id}/result`);
  }

  // If configuring, redirect to generate
  if (assessment.status === "CONFIGURING") {
    redirect(`/assessments/${id}/generate`);
  }

  // If in PREVIEW, redirect to preview
  if (assessment.status === "PREVIEW") {
    redirect(`/assessments/${id}/preview`);
  }

  // If GENERATED, transition to IN_PROGRESS
  if (assessment.status === "GENERATED") {
    await prisma.assessment.update({
      where: { id: assessment.id },
      data: {
        status: "IN_PROGRESS",
        startedAt: new Date(),
      },
    });
  }

  // Fetch existing user answers for reload/resume support (Amendment 6 & Phase 5)
  const existingAnswers = await prisma.userAnswer.findMany({
    where: {
      userId: user.id,
      assessmentQuestionId: {
        in: assessment.assessmentQuestions.map((q) => q.id),
      },
    },
  });

  const isCodingAssessment = assessment.mode === "CODING";
  const answersMap: Record<string, string> = {};
  const userAnswerMap = new Map<string, typeof existingAnswers[0]>();

  for (const ans of existingAnswers) {
    userAnswerMap.set(ans.assessmentQuestionId, ans);
    if (ans.submittedCode) {
      answersMap[ans.assessmentQuestionId] = ans.submittedCode;
    } else if (ans.selectedOptionKey) {
      answersMap[ans.assessmentQuestionId] = ans.selectedOptionKey;
    }
  }

  const now = new Date();
  const startedAt = assessment.startedAt || now;
  const deadlineAt = assessment.timeLimitSeconds
    ? new Date(startedAt.getTime() + assessment.timeLimitSeconds * 1000).toISOString()
    : null;
  const serverNow = now.toISOString();

  const initialMarkedForReview: Record<string, boolean> = {};
  for (const q of assessment.assessmentQuestions) {
    if (q.markedForReview) {
      initialMarkedForReview[q.id] = true;
    }
  }

  if (isCodingAssessment) {
    const codingQuestionsDto: CodingQuestionTakeDTO[] = assessment.assessmentQuestions.map((q) => {
      const ua = userAnswerMap.get(q.id);
      const subResult = ua && ua.passedTests !== null && ua.failedTests !== null
        ? {
            passedCount: ua.passedTests,
            failedCount: ua.failedTests,
            total: ua.passedTests + ua.failedTests,
            isCorrect: ua.isCorrect,
          }
        : null;
      return buildCodingQuestionTakeDTO(q, ua?.submittedCode, subResult);
    });

    return (
      <div className="flex min-h-screen flex-col bg-background">
        <TopBar userEmail={user.email} />

        <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <CodingTakeClient
            assessmentId={assessment.id}
            flow={assessment.flow}
            difficulty={assessment.difficulty}
            questions={codingQuestionsDto}
            initialAnswers={answersMap}
            initialMarkedForReview={initialMarkedForReview}
            deadlineAt={deadlineAt}
            serverNow={serverNow}
          />
        </main>
      </div>
    );
  }

  const mcqQuestionsDto = assessment.assessmentQuestions.map(
    (q) => buildQuestionPreviewDTO(q) as McqQuestionPreviewDTO
  );

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <TopBar userEmail={user.email} />

      <main className="flex-1 mx-auto max-w-[1280px] w-full px-4 sm:px-6 lg:px-8 py-8">
        <TakeClient
          assessmentId={assessment.id}
          flow={assessment.flow}
          difficulty={assessment.difficulty}
          questions={mcqQuestionsDto}
          initialAnswers={answersMap}
          initialMarkedForReview={initialMarkedForReview}
          deadlineAt={deadlineAt}
          serverNow={serverNow}
        />
      </main>
    </div>
  );
}
