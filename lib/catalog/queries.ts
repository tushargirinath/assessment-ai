import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  candidateJdWhere,
  liveArea,
  liveCatalogArea,
  liveCatalogCategory,
  liveCategory,
  liveJobTitle,
  liveSkill,
} from "./visibility";

export type DbClient = PrismaClient | Prisma.TransactionClient;

export async function getLiveCategories(db: DbClient = prisma) {
  return db.category.findMany({
    where: liveCatalogCategory,
    orderBy: { displayOrder: "asc" },
    include: {
      areasOfInterest: {
        where: liveCatalogArea,
        orderBy: { displayOrder: "asc" },
      },
    },
  });
}

export async function getLiveAreaBySlug(slug: string, db: DbClient = prisma) {
  return db.areaOfInterest.findFirst({
    where: {
      slug,
      ...liveCatalogArea,
    },
    include: {
      jobTitles: {
        where: liveJobTitle,
        orderBy: { name: "asc" },
      },
    },
  });
}

export async function getLiveJobTitleBySlug(slug: string, db: DbClient = prisma) {
  return db.jobTitle.findFirst({
    where: {
      slug,
      ...liveJobTitle,
    },
  });
}

export async function searchLiveSkills(
  params: { query?: string; jobTitleId?: string | null },
  db: DbClient = prisma
) {
  const q = (params.query || "").trim();
  const jobTitleId = params.jobTitleId || null;

  let prioritizedSkillIds = new Set<string>();
  if (jobTitleId) {
    const jts = await db.jobTitleSkill.findMany({
      where: {
        jobTitleId,
        jobTitle: { is: liveJobTitle },
        skill: { is: liveSkill },
      },
      select: { skillId: true },
    });
    prioritizedSkillIds = new Set(jts.map((item) => item.skillId));
  }

  const skills = await db.skill.findMany({
    where: {
      ...liveSkill,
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

  const sorted = [...skills].sort((a, b) => {
    const aPri = prioritizedSkillIds.has(a.id) ? 1 : 0;
    const bPri = prioritizedSkillIds.has(b.id) ? 1 : 0;
    if (aPri !== bPri) return bPri - aPri;
    return a.name.localeCompare(b.name);
  });

  return sorted.slice(0, 20);
}

export async function getCandidateJdsForJobTitle(
  params: { userId: string; jobTitleId: string },
  db: DbClient = prisma
) {
  return db.jobDescription.findMany({
    where: {
      jobTitleId: params.jobTitleId,
      ...candidateJdWhere(params.userId),
    },
    include: {
      jdSkills: {
        where: {
          skill: { is: liveSkill },
        },
        include: { skill: true },
      },
    },
  });
}

export async function getCandidateJdById(
  params: { userId: string; jdId: string },
  db: DbClient = prisma
) {
  return db.jobDescription.findFirst({
    where: {
      id: params.jdId,
      ...candidateJdWhere(params.userId),
    },
    include: {
      jdSkills: {
        where: {
          skill: { is: liveSkill },
        },
        include: { skill: true },
      },
    },
  });
}

export async function validateLiveSetupChain(
  params: {
    categoryId: string;
    areaOfInterestId: string;
    jobTitleId?: string | null;
    skillIds?: string[];
  },
  db: DbClient = prisma
): Promise<{
  ok: boolean;
  category: Awaited<ReturnType<typeof db.category.findFirst>>;
  area: Awaited<ReturnType<typeof db.areaOfInterest.findFirst>>;
  jobTitle: Awaited<ReturnType<typeof db.jobTitle.findFirst>>;
  validSkillCount: number;
}> {
  const uniqueSkills = Array.from(new Set(params.skillIds || []));

  const [category, area, jobTitle, validSkillCount] = await Promise.all([
    db.category.findFirst({
      where: { id: params.categoryId, ...liveCategory },
    }),
    db.areaOfInterest.findFirst({
      where: {
        id: params.areaOfInterestId,
        categoryId: params.categoryId,
        ...liveArea,
      },
    }),
    params.jobTitleId
      ? db.jobTitle.findFirst({
          where: {
            id: params.jobTitleId,
            areaOfInterestId: params.areaOfInterestId,
            ...liveJobTitle,
          },
        })
      : Promise.resolve(null),
    uniqueSkills.length > 0
      ? db.skill.count({
          where: {
            id: { in: uniqueSkills },
            ...liveSkill,
          },
        })
      : Promise.resolve(0),
  ]);

  const ok =
    Boolean(category) &&
    Boolean(area) &&
    (!params.jobTitleId || Boolean(jobTitle)) &&
    validSkillCount === uniqueSkills.length;

  return {
    ok,
    category,
    area,
    jobTitle,
    validSkillCount,
  };
}
