import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { searchLiveSkills } from "@/lib/catalog/queries";
import { SkillDTO } from "@/lib/dto/catalog.dto";

export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const q = (searchParams.get("q") || "").trim();
  const jobTitleId = searchParams.get("jobTitleId");

  const top20 = await searchLiveSkills({ query: q, jobTitleId });

  const dtos: SkillDTO[] = top20.map((s) => ({
    id: s.id,
    name: s.name,
    normalizedName: s.normalizedName,
    slug: s.slug,
    groupName: s.groupName,
    description: s.description,
  }));

  return NextResponse.json({ skills: dtos });
}
