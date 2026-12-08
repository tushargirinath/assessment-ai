import { unstable_cache } from "next/cache";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { CATALOG_CACHE_TAGS } from "@/lib/catalog/cache";
import { getLiveCategories } from "@/lib/catalog/queries";
import { CategoryDTO } from "@/lib/dto/catalog.dto";
import { AssessmentClassification } from "@/lib/constants";

const getCachedCategories = unstable_cache(
  async () => getLiveCategories(),
  ["catalog-categories"],
  {
    revalidate: 60,
    tags: [CATALOG_CACHE_TAGS.categories, CATALOG_CACHE_TAGS.areas],
  }
);

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const categories = await getCachedCategories();

  const dtoArray: CategoryDTO[] = categories.map((cat) => ({
    id: cat.id,
    name: cat.name,
    slug: cat.slug,
    description: cat.description,
    displayOrder: cat.displayOrder,
    areas: cat.areasOfInterest.map((area) => ({
      id: area.id,
      categoryId: area.categoryId,
      name: area.name,
      slug: area.slug,
      assessmentClassification:
        area.assessmentClassification as AssessmentClassification,
      description: area.description,
      displayOrder: area.displayOrder,
    })),
  }));

  return NextResponse.json(
    { categories: dtoArray },
    {
      headers: {
        "Cache-Control": "private, no-store",
      },
    }
  );
}
