import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { finalizeAssessment } from "@/lib/assessment-finalizer";
import { getOrGenerateAssessmentReport } from "@/lib/report-service";
import { checkUserSubmitRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { candidateServerError } from "@/lib/api-error";

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rl = await checkUserSubmitRateLimit(user.id);
    if (!rl.allowed) {
      return rateLimitResponse(rl.resetTimeMs);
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
      console.warn("Async report pre-warming notice:", err instanceof Error ? err.name : "Error")
    );

    return NextResponse.json({
      success: true,
      result: resultDto,
    });
  } catch (err) {
    return candidateServerError(err, "POST /api/assessments/[id]/submit", "Failed to submit assessment");
  }
}
