import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { JobTitleDTO } from "@/lib/dto/catalog.dto";
import { AssessmentFlow } from "@/lib/constants";

export const revalidate = 3600;

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { slug } = await params;

  const jobTitle = await prisma.jobTitle.findUnique({
    where: { slug, active: true },
  });

  if (!jobTitle) {
    return NextResponse.json({ error: "Job title not found" }, { status: 404 });
  }

  const dto: JobTitleDTO = {
    id: jobTitle.id,
    areaOfInterestId: jobTitle.areaOfInterestId,
    name: jobTitle.name,
    slug: jobTitle.slug,
    assessmentFlow: jobTitle.assessmentFlow as AssessmentFlow,
    supportsCodingMode: jobTitle.supportsCodingMode,
    description: jobTitle.description,
  };

  return NextResponse.json(
    { jobTitle: dto },
    {
      headers: {
        "Cache-Control": "private, s-maxage=3600, stale-while-revalidate=86400",
      },
    }
  );
}
