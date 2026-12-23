import { unstable_cache } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { CATALOG_CACHE_TAGS } from "@/lib/catalog/cache";
import { getLiveJobTitleBySlug } from "@/lib/catalog/queries";
import { isRoleCodingAvailable } from "@/lib/catalog/coding-availability";
import { JobTitleDTO } from "@/lib/dto/catalog.dto";
import { AssessmentFlow } from "@/lib/constants";

function getCachedJobTitle(slug: string) {
  return unstable_cache(
    async () => getLiveJobTitleBySlug(slug),
    ["catalog-job-title", slug],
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
  const jobTitle = await getCachedJobTitle(slug);

  if (!jobTitle) {
    return NextResponse.json({ error: "Job title not found" }, { status: 404 });
  }

  const codingAvailable = jobTitle.supportsCodingMode
    ? await isRoleCodingAvailable(jobTitle.id)
    : false;

  const dto: JobTitleDTO = {
    id: jobTitle.id,
    areaOfInterestId: jobTitle.areaOfInterestId,
    name: jobTitle.name,
    slug: jobTitle.slug,
    assessmentFlow: jobTitle.assessmentFlow as AssessmentFlow,
    supportsCodingMode: jobTitle.supportsCodingMode,
    codingAvailable,
    description: jobTitle.description,
  };

  return NextResponse.json(
    { jobTitle: dto },
    {
      headers: {
        "Cache-Control": "private, no-store",
      },
    }
  );
}
