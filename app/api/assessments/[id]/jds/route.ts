import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { JobDescriptionDTO } from "@/lib/dto/jd.dto";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id } = await params;

  const assessment = await prisma.assessment.findUnique({
    where: { id },
  });

  if (!assessment || assessment.userId !== user.id) {
    return NextResponse.json({ error: "Assessment not found" }, { status: 404 });
  }

  if (assessment.flow === "GENERAL" || !assessment.jobTitleId) {
    return NextResponse.json(
      { error: "General assessments do not use Job Descriptions" },
      { status: 400 }
    );
  }

  // Fetch JDs for this job title:
  // - source = 'LIBRARY' OR created_by_user_id = user.id
  // NEVER return other users' pasted or generated JDs
  const rawJds = await prisma.jobDescription.findMany({
    where: {
      jobTitleId: assessment.jobTitleId,
      active: true,
      OR: [
        { source: "LIBRARY" },
        { createdByUserId: user.id },
      ],
    },
    include: {
      jdSkills: {
        include: { skill: true },
      },
    },
  });

  // Sort: isDefault first, then matching experienceLevel, then by createdAt desc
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

  const dtoArray: JobDescriptionDTO[] = sortedJds.map((jd) => ({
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

  return NextResponse.json({
    jds: dtoArray,
    defaultJdId: dtoArray.find((j) => j.isDefault)?.id || (dtoArray.length > 0 ? dtoArray[0].id : null),
  });
}
