import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { canStart } from "@/lib/assessment-state";
import { checkUserStartRateLimit, rateLimitResponse } from "@/lib/rate-limit";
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

    const rl = await checkUserStartRateLimit(user.id);
    if (!rl.allowed) {
      return rateLimitResponse(rl.resetTimeMs);
    }

    const { id } = await params;

    const assessment = await prisma.assessment.findUnique({
      where: { id },
    });

    if (!assessment || assessment.userId !== user.id) {
      return NextResponse.json({ error: "Assessment not found" }, { status: 404 });
    }

    // Idempotency: if already in progress, return success
    if (assessment.status === "IN_PROGRESS") {
      return NextResponse.json({
        success: true,
        status: "IN_PROGRESS",
        startedAt: assessment.startedAt?.toISOString() || new Date().toISOString(),
      });
    }

    if (!canStart(assessment.status)) {
      return NextResponse.json(
        { error: `Assessment cannot be started from status '${assessment.status}'` },
        { status: 400 }
      );
    }

    const now = new Date();

    // Atomic update (Amendment 1)
    const updateResult = await prisma.assessment.updateMany({
      where: {
        id: assessment.id,
        userId: user.id,
        status: { in: ["PREVIEW", "GENERATED"] },
      },
      data: {
        status: "IN_PROGRESS",
        startedAt: now,
      },
    });

    if (updateResult.count !== 1) {
      return NextResponse.json(
        { error: "Assessment could not be started or was modified concurrently" },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      status: "IN_PROGRESS",
      startedAt: now.toISOString(),
    });
  } catch (err) {
    return candidateServerError(err, "POST /api/assessments/[id]/start", "Failed to start assessment");
  }
}
