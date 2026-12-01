import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AssessmentResultDTO, SkillScoreDTO } from "@/lib/dto/question.dto";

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
        assessmentQuestions: true,
      },
    });

    if (!assessment || assessment.userId !== user.id) {
      return NextResponse.json({ error: "Assessment not found" }, { status: 404 });
    }

    if (assessment.status !== "COMPLETED") {
      return NextResponse.json(
        { error: `Results are only available once the assessment is COMPLETED (status: ${assessment.status})` },
        { status: 400 }
      );
    }

    const rawScores = (assessment.skillScores as any) || [];
    const skillScores: SkillScoreDTO[] = Array.isArray(rawScores)
      ? rawScores
      : Object.values(rawScores);

    const resultDto: AssessmentResultDTO = {
      id: assessment.id,
      score: Number(assessment.score || 0),
      total: assessment.total || assessment.assessmentQuestions.length,
      percentage: Number(assessment.percentage || 0),
      completedAt: assessment.completedAt?.toISOString() || new Date().toISOString(),
      skillScores,
    };

    return NextResponse.json({
      success: true,
      result: resultDto,
    });
  } catch (err: any) {
    console.error("Error retrieving assessment results:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to retrieve results" },
      { status: 500 }
    );
  }
}
