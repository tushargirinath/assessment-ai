import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  getCandidateJdsForJobTitle,
  validateLiveSetupChain,
} from "@/lib/catalog/queries";
import { TopBar } from "@/components/layout/top-bar";
import { ErrorState } from "@/components/ui/error-state";
import { JobDescriptionDTO } from "@/lib/dto/jd.dto";
import { JdClient } from "./jd-client";

export default async function JobDescriptionPage({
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

  // Flow 1 General Assessments do not use Job Descriptions
  if (assessment.flow === "GENERAL" || !assessment.jobTitleId || !assessment.jobTitle) {
    redirect(`/assessments/${id}/generate`);
  }

  if (assessment.status === "CONFIGURING") {
    const valid = await validateLiveSetupChain({
      categoryId: assessment.categoryId,
      areaOfInterestId: assessment.areaOfInterestId,
      jobTitleId: assessment.jobTitleId,
    });
    if (!valid.ok) {
      return (
        <div className="flex min-h-screen flex-col bg-background">
          <TopBar userEmail={user.email} />
          <main className="flex-1 mx-auto max-w-[760px] w-full px-4 py-12">
            <ErrorState
              title="This role is no longer available"
              description="The selected role or track is no longer active. Please start a new assessment."
            />
            <div className="mt-6 text-center">
              <Link
                href="/assessments/new"
                className="text-sm font-medium text-brand-600 hover:text-brand-700"
              >
                Choose another role
              </Link>
            </div>
          </main>
        </div>
      );
    }
  }

  // Fetch available library and user's JDs for this job title
  const rawJds = await getCandidateJdsForJobTitle({
    userId: user.id,
    jobTitleId: assessment.jobTitleId,
  });

  const sortedJds = [...rawJds].sort((a, b) => {
    if (a.isDefault !== b.isDefault) {
      return a.isDefault ? -1 : 1;
    }
    const aMatchExp = a.experienceLevel === assessment.experienceLevel ? 1 : 0;
    const bMatchExp = b.experienceLevel === assessment.experienceLevel ? 1 : 0;
    if (aMatchExp !== bMatchExp) {
      return bMatchExp - aMatchExp;
    }
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });

  const jdsDto: JobDescriptionDTO[] = sortedJds.map((jd) => ({
    id: jd.id,
    jobTitleId: jd.jobTitleId,
    title: jd.title,
    content: jd.content,
    source: jd.source as "LIBRARY" | "AI_GENERATED" | "USER_PASTED",
    experienceLevel: jd.experienceLevel,
    isDefault: jd.isDefault,
    createdAt: jd.createdAt.toISOString(),
    skills: jd.jdSkills.map((js) => ({
      id: js.skill.id,
      name: js.skill.name,
      normalizedName: js.skill.normalizedName,
      slug: js.skill.slug,
      groupName: js.skill.groupName,
      description: js.skill.description,
    })),
  }));

  const defaultJdId =
    jdsDto.find((j) => j.isDefault)?.id || (jdsDto.length > 0 ? jdsDto[0].id : null);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <TopBar userEmail={user.email} />

      <main className="flex-1 mx-auto max-w-[1280px] w-full px-4 sm:px-6 lg:px-8 py-8">
        <JdClient
          assessment={{
            id: assessment.id,
            flow: assessment.flow,
            mode: assessment.mode,
            categoryName: assessment.category.name,
            areaName: assessment.areaOfInterest.name,
            jobTitleName: assessment.jobTitle.name,
            experienceLevel: assessment.experienceLevel,
            requestedCount: assessment.requestedCount,
          }}
          initialJds={jdsDto}
          defaultJdId={defaultJdId}
        />
      </main>
    </div>
  );
}
