import { NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { SkillDTO } from "@/lib/dto/catalog.dto";

export async function GET(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const q = (searchParams.get("q") || "").trim();
  const jobTitleId = searchParams.get("jobTitleId");

  // Fetch job-title linked skill IDs if jobTitleId is passed
  let prioritizedSkillIds: Set<string> = new Set();
  if (jobTitleId) {
    const jts = await prisma.jobTitleSkill.findMany({
      where: { jobTitleId },
      select: { skillId: true },
    });
    prioritizedSkillIds = new Set(jts.map((item) => item.skillId));
  }

  // Query skills table strictly
  const skills = await prisma.skill.findMany({
    where: {
      active: true,
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: "insensitive" } },
              { normalizedName: { contains: q.toLowerCase(), mode: "insensitive" } },
            ],
          }
        : {}),
    },
    take: 50,
    orderBy: { name: "asc" },
  });

  // Rank job-title skills first
  const sorted = [...skills].sort((a, b) => {
    const aPri = prioritizedSkillIds.has(a.id) ? 1 : 0;
    const bPri = prioritizedSkillIds.has(b.id) ? 1 : 0;
    if (aPri !== bPri) return bPri - aPri;
    return a.name.localeCompare(b.name);
  });

  const top20 = sorted.slice(0, 20);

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
