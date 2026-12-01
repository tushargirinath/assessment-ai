import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AreaOfInterestDTO } from "@/lib/dto/catalog.dto";
import { AssessmentClassification, AssessmentFlow } from "@/lib/constants";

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

  const area = await prisma.areaOfInterest.findUnique({
    where: { slug, active: true },
    include: {
      jobTitles: {
        where: { active: true },
        orderBy: { name: "asc" },
      },
    },
  });

  if (!area) {
    return NextResponse.json({ error: "Area not found" }, { status: 404 });
  }

  const areaDTO: AreaOfInterestDTO = {
    id: area.id,
    categoryId: area.categoryId,
    name: area.name,
    slug: area.slug,
    assessmentClassification:
      area.assessmentClassification as AssessmentClassification,
    description: area.description,
    displayOrder: area.displayOrder,
    ...(area.assessmentClassification === "ROLE_BASED"
      ? {
          jobTitles: area.jobTitles.map((jt) => ({
            id: jt.id,
            areaOfInterestId: jt.areaOfInterestId,
            name: jt.name,
            slug: jt.slug,
            assessmentFlow: jt.assessmentFlow as AssessmentFlow,
            supportsCodingMode: jt.supportsCodingMode,
            description: jt.description,
          })),
        }
      : {}),
  };

  return NextResponse.json(
    { area: areaDTO },
    {
      headers: {
        "Cache-Control": "private, s-maxage=3600, stale-while-revalidate=86400",
      },
    }
  );
}
