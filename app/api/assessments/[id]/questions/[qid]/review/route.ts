import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";

const MarkReviewSchema = z.object({
  marked: z.boolean(),
});

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; qid: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id, qid } = await params;

    const assessment = await prisma.assessment.findUnique({
      where: { id },
      select: { id: true, userId: true, status: true },
    });

    if (!assessment || assessment.userId !== user.id) {
      return NextResponse.json({ error: "Assessment not found" }, { status: 404 });
    }

    if (assessment.status !== "IN_PROGRESS") {
      return NextResponse.json(
        { error: `Cannot update questions when assessment is in '${assessment.status}'` },
        { status: 400 }
      );
    }

    const body = await request.json();
    const parsed = MarkReviewSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }

    const aq = await prisma.assessmentQuestion.findFirst({
      where: { id: qid, assessmentId: assessment.id },
    });

    if (!aq) {
      return NextResponse.json({ error: "Question not found" }, { status: 404 });
    }

    await prisma.assessmentQuestion.update({
      where: { id: qid },
      data: { markedForReview: parsed.data.marked },
    });

    return NextResponse.json({ success: true, marked: parsed.data.marked });
  } catch (err: any) {
    console.error("Error updating review mark:", err);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
