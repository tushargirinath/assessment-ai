import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { TopBar } from "@/components/layout/top-bar";
import { buildQuestionPreviewDTO } from "@/lib/dto/question.dto";
import { PreviewClient } from "./preview-client";

export const dynamic = "force-dynamic";

export default async function AssessmentPreviewPage({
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
      category: true,
      areaOfInterest: true,
      jobTitle: true,
      assessmentQuestions: {
        include: { skill: true },
        orderBy: { sequence: "asc" },
      },
    },
  });

  if (!assessment || assessment.userId !== user.id) {
    notFound();
  }

  // If already in progress, redirect directly to take
  if (assessment.status === "IN_PROGRESS") {
    redirect(`/assessments/${id}/take`);
  }

  // If already completed, redirect directly to result
  if (assessment.status === "COMPLETED") {
    redirect(`/assessments/${id}/result`);
  }

  // If not generated, redirect to generate
  if (assessment.status === "CONFIGURING") {
    redirect(`/assessments/${id}/generate`);
  }

  const questionsDto = assessment.assessmentQuestions.map(buildQuestionPreviewDTO);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <TopBar userEmail={user.email} />

      <main className="flex-1 mx-auto max-w-[1280px] w-full px-4 sm:px-6 lg:px-8 py-8">
        <PreviewClient
          assessment={{
            id: assessment.id,
            flow: assessment.flow,
            jobTitleName: assessment.jobTitle?.name,
            areaName: assessment.areaOfInterest.name,
            difficulty: assessment.difficulty,
            requestedCount: assessment.requestedCount,
          }}
          initialQuestions={questionsDto}
        />
      </main>
    </div>
  );
}
