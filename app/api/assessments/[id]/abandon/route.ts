import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { canAbandon } from "@/lib/assessment-state";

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
    });

    if (!assessment || assessment.userId !== user.id) {
      return NextResponse.json({ error: "Assessment not found" }, { status: 404 });
    }

    if (!canAbandon(assessment.status)) {
      return NextResponse.json(
        { error: `Assessment in status '${assessment.status}' cannot be abandoned` },
        { status: 400 }
      );
    }

    // Atomic update to ABANDONED (Amendment 9)
    await prisma.assessment.update({
      where: { id: assessment.id },
      data: {
        status: "ABANDONED",
      },
    });

    return NextResponse.json({
      success: true,
      status: "ABANDONED",
    });
  } catch (err: any) {
    console.error("Error abandoning assessment:", err);
    return NextResponse.json(
      { error: err?.message || "Failed to abandon assessment" },
      { status: 500 }
    );
  }
}
