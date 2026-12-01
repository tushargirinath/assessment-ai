import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { finalizeAssessment } from "@/lib/assessment-finalizer";
import { getOrGenerateAssessmentReport } from "@/lib/report-service";

export async function POST(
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
      select: { id: true, userId: true, status: true },
    });

    if (!assessment || assessment.userId !== user.id) {
      return NextResponse.json({ error: "Assessment not found" }, { status: 404 });
    }

    if (assessment.status !== "IN_PROGRESS" && assessment.status !== "COMPLETED") {
      return NextResponse.json(
        { error: `Cannot submit assessment when status is '${assessment.status}'` },
        { status: 400 }
      );
    }

    const resultDto = await finalizeAssessment(id, user.id);

    // Warm report generation asynchronously so it is ready by the time result page renders
    getOrGenerateAssessmentReport(id, user.id).catch((err) =>
      console.warn("Async report pre-warming notice:", err?.message || err)
    );

    return NextResponse.json({
      success: true,
      result: resultDto,
    });
  } catch (err: any) {
    console.error("Error submitting assessment:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to submit assessment" },
      { status: 500 }
    );
  }
}
