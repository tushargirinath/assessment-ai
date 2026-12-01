import { notFound, redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { TopBar } from "@/components/layout/top-bar";
import { SkillsClient, SkillItem } from "./skills-client";

export default async function SkillsReviewPage({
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
      jobDescription: true,
      assessmentSkills: {
        include: { skill: true },
      },
    },
  });

  if (!assessment || assessment.userId !== user.id) {
    notFound();
  }

  // General flow has no JD or skills review step
  if (assessment.flow === "GENERAL") {
    redirect(`/assessments/${id}/generate`);
  }

  const jdSkills = assessment.assessmentSkills.filter((as) => as.origin === "JD");
  const fallbackSkills = assessment.assessmentSkills.filter(
    (as) => as.origin === "JOB_TITLE"
  );
  const usedFallback = fallbackSkills.length > 0 && jdSkills.length === 0;

  // Build unique skills list
  const seenSkillIds = new Set<string>();
  const initialSkills: SkillItem[] = [];

  for (const as of assessment.assessmentSkills) {
    if (!seenSkillIds.has(as.skillId)) {
      seenSkillIds.add(as.skillId);
      initialSkills.push({
        id: as.skill.id,
        name: as.skill.name,
        origin: as.origin as any,
        description: as.skill.description,
      });
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-background font-sans">
      <TopBar userEmail={user.email} />

      <main className="flex-1 mx-auto max-w-[1280px] w-full px-4 sm:px-6 lg:px-8 py-8">
        <SkillsClient
          assessmentId={assessment.id}
          flow={assessment.flow}
          mode={assessment.mode}
          difficulty={assessment.difficulty}
          experienceLevel={assessment.experienceLevel}
          requestedCount={assessment.requestedCount}
          jobTitleName={assessment.jobTitle?.name || assessment.areaOfInterest.name}
          areaName={assessment.areaOfInterest.name}
          categoryName={assessment.category.name}
          initialSkills={initialSkills}
          jobDescriptionTitle={assessment.jobDescription?.title}
          jobDescriptionContent={assessment.jobDescription?.content}
          usedFallback={usedFallback}
        />
      </main>
    </div>
  );
}
