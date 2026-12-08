import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { validateLiveSetupChain } from "@/lib/catalog/queries";
import { FinalSkillsGroupedDTO } from "@/lib/dto/jd.dto";
import { SkillDTO } from "@/lib/dto/catalog.dto";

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

  const assessmentSkills = await prisma.assessmentSkill.findMany({
    where: { assessmentId: assessment.id },
    include: { skill: true },
  });

  if (assessment.status === "CONFIGURING") {
    const valid = await validateLiveSetupChain({
      categoryId: assessment.categoryId,
      areaOfInterestId: assessment.areaOfInterestId,
      jobTitleId: assessment.jobTitleId,
      skillIds: assessmentSkills.map((as) => as.skillId),
    });
    if (!valid.ok) {
      return NextResponse.json(
        { error: "This role is no longer available" },
        { status: 400 }
      );
    }
  }

  const mapToSkillDTO = (s: {
    id: string;
    name: string;
    normalizedName: string;
    slug: string;
    groupName: string | null;
    description: string | null;
  }): SkillDTO => ({
    id: s.id,
    name: s.name,
    normalizedName: s.normalizedName,
    slug: s.slug,
    groupName: s.groupName,
    description: s.description,
  });

  const userSelectedSkills: SkillDTO[] = [];
  const jdSkills: SkillDTO[] = [];
  const fallbackSkills: SkillDTO[] = [];
  const allSkillsMap = new Map<string, SkillDTO>();

  for (const as of assessmentSkills) {
    const dto = mapToSkillDTO(as.skill);
    allSkillsMap.set(dto.id, dto);

    if (as.origin === "USER_SELECTED") {
      userSelectedSkills.push(dto);
    } else if (as.origin === "JD") {
      jdSkills.push(dto);
    } else if (as.origin === "JOB_TITLE") {
      fallbackSkills.push(dto);
    }
  }

  const groupedDto: FinalSkillsGroupedDTO = {
    userSelectedSkills,
    jdSkills,
    fallbackSkills,
    allSkills: Array.from(allSkillsMap.values()),
    usedFallback: fallbackSkills.length > 0 && jdSkills.length === 0,
  };

  return NextResponse.json(groupedDto);
}
