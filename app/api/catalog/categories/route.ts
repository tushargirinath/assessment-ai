import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { CategoryDTO } from "@/lib/dto/catalog.dto";
import { AssessmentClassification } from "@/lib/constants";

export const revalidate = 3600;

export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const categories = await prisma.category.findMany({
    where: { active: true },
    orderBy: { displayOrder: "asc" },
    include: {
      areasOfInterest: {
        where: { active: true },
        orderBy: { displayOrder: "asc" },
      },
    },
  });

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
        "Cache-Control": "private, s-maxage=3600, stale-while-revalidate=86400",
      },
    }
  );
}
