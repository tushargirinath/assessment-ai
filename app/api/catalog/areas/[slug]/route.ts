import { unstable_cache } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { CATALOG_CACHE_TAGS } from "@/lib/catalog/cache";
import { getLiveAreaBySlug } from "@/lib/catalog/queries";
import { AreaOfInterestDTO } from "@/lib/dto/catalog.dto";
import { AssessmentClassification, AssessmentFlow } from "@/lib/constants";

function getCachedArea(slug: string) {
  return unstable_cache(
    async () => getLiveAreaBySlug(slug),
    ["catalog-area", slug],
    {
      revalidate: 60,
      tags: [
        CATALOG_CACHE_TAGS.categories,
        CATALOG_CACHE_TAGS.areas,
        CATALOG_CACHE_TAGS.jobTitles,
      ],
    }
  )();
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ slug: string }> }
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { slug } = await params;
  const area = await getCachedArea(slug);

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
        "Cache-Control": "private, no-store",
      },
    }
  );
}
