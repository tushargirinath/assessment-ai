import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { TopBar } from "@/components/layout/top-bar";
import { GenerateClient } from "./generate-client";

export default async function GenerateAssessmentPage({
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

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <TopBar userEmail={user.email} />

      <main className="flex-1 mx-auto max-w-[1280px] w-full px-4 sm:px-6 lg:px-8 py-8">
        <GenerateClient
          assessment={{
            id: assessment.id,
            flow: assessment.flow,
            areaName: assessment.areaOfInterest.name,
            jobTitleName: assessment.jobTitle?.name,
            difficulty: assessment.difficulty,
            requestedCount: assessment.requestedCount,
            previewEnabled: assessment.previewEnabled,
            status: assessment.status,
          }}
        />
      </main>
    </div>
  );
}
