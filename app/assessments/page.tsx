import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { TopBar } from "@/components/layout/top-bar";
import { AssessmentListClient } from "./assessment-list-client";

export default async function AssessmentsPage() {
  const user = await getCurrentUser();

  const rawAssessments = user
    ? await prisma.assessment.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          flow: true,
          status: true,
          difficulty: true,
          experienceLevel: true,
          timeLimitSeconds: true,
          requestedCount: true,
          percentage: true,
          createdAt: true,
          category: { select: { name: true } },
          areaOfInterest: { select: { name: true } },
          jobTitle: { select: { name: true } },
        },
      })
    : [];

  const assessments = rawAssessments.map((a) => ({
    ...a,
    percentage: a.percentage ? Number(a.percentage) : null,
    createdAt: a.createdAt.toISOString(),
  }));

  return (
    <div className="flex min-h-screen flex-col bg-background font-sans">
      <TopBar userEmail={user?.email} />
      <AssessmentListClient initialAssessments={assessments} />
    </div>
  );
}
