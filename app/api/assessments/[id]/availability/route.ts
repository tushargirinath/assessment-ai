import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { selectQuestions } from "@/lib/selection/selectQuestions";
import { candidateServerError } from "@/lib/api-error";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;

    const assessment = await prisma.assessment.findUnique({
      where: { id },
      include: {
        assessmentSkills: true,
      },
    });

    if (!assessment || assessment.userId !== user.id) {
      return NextResponse.json({ error: "Assessment not found" }, { status: 404 });
    }

    const finalSkillIds =
      assessment.flow === "GENERAL"
        ? []
        : assessment.assessmentSkills.map((as) => as.skillId);

    const userSelectedSkillIds = assessment.assessmentSkills
      .filter((as) => as.origin === "USER_SELECTED")
      .map((as) => as.skillId);

    const jdSkillIds = assessment.assessmentSkills
      .filter((as) => as.origin === "JD")
      .map((as) => as.skillId);

    const isCodingAssessment = assessment.mode === "CODING";

    // Query library availability with high requested count to discover maximum library matches
    const selection = await selectQuestions({
      userId: user.id,
      flow: assessment.flow as any,
      categoryId: assessment.categoryId,
      areaId: assessment.areaOfInterestId,
      jobTitleId: assessment.jobTitleId,
      finalSkillIds,
      userSelectedSkillIds,
      jdSkillIds,
      difficulty: assessment.difficulty,
      experienceLevel: assessment.experienceLevel,
      requestedCount: 100, // Probe max available
      kind: isCodingAssessment ? "CODING" : "MCQ",
    });

    const availableLibraryCount = selection.selectedQuestions.length;
    const libraryCount = Math.min(availableLibraryCount, assessment.requestedCount);
    const neededAiCount = Math.max(0, assessment.requestedCount - libraryCount);

    return NextResponse.json({
      availableLibraryCount,
      requestedCount: assessment.requestedCount,
      libraryCount,
      neededAiCount,
      canFulfillFromLibraryOnly: availableLibraryCount >= assessment.requestedCount,
    });
  } catch (err) {
    return candidateServerError(err, "GET /api/assessments/[id]/availability", "Failed to check question availability");
  }
}
