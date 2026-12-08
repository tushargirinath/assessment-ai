import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { liveSkill } from "@/lib/catalog/visibility";
import { selectQuestions } from "@/lib/selection/selectQuestions";

export async function POST(request: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const {
      flow,
      categoryId,
      areaOfInterestId,
      jobTitleId,
      difficulty,
      experienceLevel,
      requestedCount = 20,
      mode = "MCQ",
      skillIds = [],
    } = body;

    if (!categoryId || !areaOfInterestId || !difficulty) {
      return NextResponse.json(
        { error: "Missing required configuration fields" },
        { status: 400 }
      );
    }

    let finalSkillIds = Array.isArray(skillIds) ? skillIds : [];
    if (finalSkillIds.length === 0 && jobTitleId) {
      const jtSkills = await prisma.jobTitleSkill.findMany({
        where: { jobTitleId, skill: { is: liveSkill } },
        select: { skillId: true },
      });
      finalSkillIds = jtSkills.map((s: { skillId: string }) => s.skillId);
    }
    if (finalSkillIds.length === 0 && areaOfInterestId) {
      const areaSkills = await prisma.skill.findMany({
        where: { areaOfInterestId, ...liveSkill },
        select: { id: true },
      });
      finalSkillIds = areaSkills.map((s: { id: string }) => s.id);
    }

    const selection = await selectQuestions({
      userId: user.id,
      flow: (flow || "GENERAL") as any,
      categoryId,
      areaId: areaOfInterestId,
      jobTitleId: jobTitleId || null,
      finalSkillIds,
      userSelectedSkillIds: finalSkillIds,
      jdSkillIds: [],
      difficulty,
      experienceLevel: experienceLevel || null,
      requestedCount: 100, // Probe max available
      kind: mode === "CODING" ? "CODING" : "MCQ",
    });

    const availableLibraryCount = selection.selectedQuestions.length;
    const libraryCount = Math.min(availableLibraryCount, requestedCount);
    const neededAiCount = Math.max(0, requestedCount - libraryCount);

    return NextResponse.json({
      availableLibraryCount,
      requestedCount,
      libraryCount,
      neededAiCount,
      canFulfillFromLibraryOnly: availableLibraryCount >= requestedCount,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Failed to check question availability" },
      { status: 500 }
    );
  }
}
