import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AdminUser } from "@/lib/admin/auth";
import { can } from "@/lib/admin/permissions";
import { writeAudit } from "@/lib/admin/audit";
import { AdminApiError } from "@/lib/admin/api";
import { revalidateCatalog } from "@/lib/catalog/cache";
import { isVisible, liveSkill } from "@/lib/catalog/visibility";
import {
  compactSkillKey,
  normalizeSkillName,
  resolveSkillAlias,
} from "@/lib/skills/normalize";
import {
  isPrismaUniqueError,
  normalizeCatalogDescription,
  normalizeSkillDisplayName,
  normalizeSkillGroup,
  resolveUniqueSlugAndId,
} from "@/lib/admin/slug";
import { ListSkillsQuerySchema } from "@/lib/admin/validations/skills";
import type {
  AdminPublishStatus,
  AdminSkillAuditEntryDTO,
  AdminSkillDTO,
  AdminSkillDetailDTO,
  AdminSkillImpactDTO,
  AdminSkillListResult,
  SimilarSkillMatchDTO,
  SimilarSkillsCheckResult,
} from "@/lib/admin/dto/skills";

type TxClient = Prisma.TransactionClient;
type AnyDb = PrismaClient | TxClient;

const ACTIVE_ASSESSMENT_STATUSES = [
  "CONFIGURING",
  "PREVIEW",
  "GENERATED",
  "IN_PROGRESS",
];

function assertCan(
  allowed: boolean,
  message = "You do not have permission to perform this action"
) {
  if (!allowed) {
    throw new AdminApiError(message, 403);
  }
}

function parsePublishStatus(raw: string | null | undefined): AdminPublishStatus {
  return raw === "LIVE" ? "LIVE" : "DRAFT";
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const temp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = temp;
    }
  }
  return dp[n];
}

async function runInTx<T>(
  db: AnyDb,
  fn: (tx: TxClient) => Promise<T>
): Promise<{ result: T; committed: boolean }> {
  if ("$transaction" in db && typeof db.$transaction === "function") {
    const result = await db.$transaction(fn);
    return { result, committed: true };
  }
  const result = await fn(db as TxClient);
  return { result, committed: false };
}

async function resolveUserLabels(
  db: AnyDb,
  ids: Array<string | null | undefined>
): Promise<Map<string, string>> {
  const uniqueIds = Array.from(
    new Set(ids.filter((id): id is string => Boolean(id)))
  );
  const map = new Map<string, string>();
  if (uniqueIds.length === 0) return map;

  const [adminRows, profileRows] = await Promise.all([
    db.admins.findMany({
      where: { user_id: { in: uniqueIds } },
      select: { user_id: true, name: true, email: true },
    }),
    db.profile.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, email: true },
    }),
  ]);

  for (const p of profileRows) map.set(p.id, p.email);
  for (const a of adminRows) map.set(a.user_id, a.name?.trim() || a.email);
  return map;
}

function formatUserLabel(
  userId: string | null | undefined,
  labels: Map<string, string>
): string {
  if (!userId) return "System (seed data)";
  return labels.get(userId) ?? userId;
}

function checkOptimisticLock(
  expectedUpdatedAt: string | null,
  actualUpdatedAt: Date | null,
  latest: unknown
) {
  const actualIso = actualUpdatedAt ? actualUpdatedAt.toISOString() : null;
  if (expectedUpdatedAt !== actualIso) {
    throw new AdminApiError(
      "This skill was modified by another admin. Please reload and try again.",
      409,
      { latest }
    );
  }
}

type SkillWithArea = {
  id: string;
  name: string;
  normalizedName: string;
  slug: string;
  groupName: string | null;
  areaOfInterestId: string | null;
  description: string | null;
  active: boolean;
  publish_status: string;
  created_by: string | null;
  updated_by: string | null;
  updated_at: Date | null;
  published_at: Date | null;
  published_by: string | null;
  archived_at: Date | null;
  areaOfInterest: { id: string; name: string } | null;
};

async function mapSkillDtos(
  db: AnyDb,
  rows: SkillWithArea[],
  userLabels: Map<string, string>
): Promise<AdminSkillDTO[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);

  const [jtCounts, qCounts, cqCounts, libJdCounts] = await Promise.all([
    db.jobTitleSkill.groupBy({
      by: ["skillId"],
      where: { skillId: { in: ids } },
      _count: { _all: true },
    }),
    db.questionSkill.groupBy({
      by: ["skillId"],
      where: { skillId: { in: ids } },
      _count: { _all: true },
    }),
    db.codingQuestionSkill.groupBy({
      by: ["skillId"],
      where: { skillId: { in: ids } },
      _count: { _all: true },
    }),
    db.jdSkill.groupBy({
      by: ["skillId"],
      where: {
        skillId: { in: ids },
        jobDescription: { createdByUserId: null },
      },
      _count: { _all: true },
    }),
  ]);

  const toMap = (
    items: Array<{ skillId: string; _count: { _all: number } }>
  ) => {
    const m = new Map<string, number>();
    for (const item of items) m.set(item.skillId, item._count._all);
    return m;
  };

  const jtMap = toMap(jtCounts);
  const qMap = toMap(qCounts);
  const cqMap = toMap(cqCounts);
  const jdMap = toMap(libJdCounts);

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    normalizedName: row.normalizedName,
    slug: row.slug,
    groupName: row.groupName,
    areaOfInterestId: row.areaOfInterestId,
    areaName: row.areaOfInterest?.name ?? null,
    description: row.description,
    publishStatus: parsePublishStatus(row.publish_status),
    active: row.active,
    createdBy: row.created_by,
    createdByLabel: formatUserLabel(row.created_by, userLabels),
    updatedBy: row.updated_by,
    updatedByLabel: formatUserLabel(row.updated_by, userLabels),
    updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
    publishedAt: row.published_at ? row.published_at.toISOString() : null,
    publishedBy: row.published_by,
    archivedAt: row.archived_at ? row.archived_at.toISOString() : null,
    jobTitlesCount: jtMap.get(row.id) ?? 0,
    questionsCount: (qMap.get(row.id) ?? 0) + (cqMap.get(row.id) ?? 0),
    libraryJdsCount: jdMap.get(row.id) ?? 0,
  }));
}

async function buildSkillDto(db: AnyDb, id: string): Promise<AdminSkillDTO> {
  const row = await db.skill.findUnique({
    where: { id },
    include: { areaOfInterest: { select: { id: true, name: true } } },
  });
  if (!row) {
    throw new AdminApiError("Skill not found", 404);
  }
  const labels = await resolveUserLabels(db, [row.created_by, row.updated_by]);
  const [dto] = await mapSkillDtos(db, [row], labels);
  return dto;
}

async function computeSkillImpact(
  db: AnyDb,
  row: { id: string; name: string; publish_status: string; active: boolean }
): Promise<AdminSkillImpactDTO> {
  const [
    jobTitlesCount,
    jobTitleLinks,
    libraryJdsCount,
    candidateJdsCount,
    mcqQuestionsCount,
    codingQuestionsCount,
    ineligibleMcqQuestionsCount,
    ineligibleCodingQuestionsCount,
    activeAssessmentsCount,
    completedAssessmentsCount,
  ] = await Promise.all([
    db.jobTitleSkill.count({ where: { skillId: row.id } }),
    db.jobTitleSkill.findMany({
      where: { skillId: row.id },
      take: 20,
      orderBy: { jobTitle: { name: "asc" } },
      select: { jobTitle: { select: { id: true, name: true } } },
    }),
    db.jdSkill.count({
      where: { skillId: row.id, jobDescription: { createdByUserId: null } },
    }),
    db.jdSkill.count({
      where: {
        skillId: row.id,
        jobDescription: { createdByUserId: { not: null } },
      },
    }),
    db.questionSkill.count({ where: { skillId: row.id } }),
    db.codingQuestionSkill.count({ where: { skillId: row.id } }),
    // LIVE MCQ questions where this is their ONLY LIVE skill
    db.question.count({
      where: {
        ...isVisible,
        questionSkills: {
          some: { skillId: row.id },
          none: {
            skillId: { not: row.id },
            skill: { is: liveSkill },
          },
        },
      },
    }),
    // LIVE Coding questions where this is their ONLY LIVE skill
    db.codingQuestion.count({
      where: {
        ...isVisible,
        codingQuestionSkills: {
          some: { skillId: row.id },
          none: {
            skillId: { not: row.id },
            skill: { is: liveSkill },
          },
        },
      },
    }),
    db.assessment.count({
      where: {
        status: { in: ACTIVE_ASSESSMENT_STATUSES },
        assessmentSkills: { some: { skillId: row.id } },
      },
    }),
    db.assessment.count({
      where: {
        status: "COMPLETED",
        assessmentSkills: { some: { skillId: row.id } },
      },
    }),
  ]);

  return {
    jobTitlesCount,
    jobTitlesSample: jobTitleLinks.map((l) => ({
      id: l.jobTitle.id,
      name: l.jobTitle.name,
    })),
    libraryJdsCount,
    candidateJdsCount,
    mcqQuestionsCount,
    codingQuestionsCount,
    ineligibleMcqQuestionsCount,
    ineligibleCodingQuestionsCount,
    activeAssessmentsCount,
    completedAssessmentsCount,
    requiresConfirmName: row.active && row.publish_status === "LIVE",
    itemName: row.name,
  };
}

async function checkDuplicateAndSimilarInternal(
  db: AnyDb,
  rawName: string,
  excludeId?: string
): Promise<SimilarSkillsCheckResult> {
  const clean = rawName.trim().replace(/\s+/g, " ");
  if (!clean) {
    return { duplicateError: null, similar: [] };
  }

  const targetNorm = normalizeSkillName(clean);
  const targetAlias = resolveSkillAlias(clean);
  const targetCompact = compactSkillKey(clean);

  const allSkills = await db.skill.findMany({
    select: {
      id: true,
      name: true,
      normalizedName: true,
      publish_status: true,
      active: true,
    },
    orderBy: { name: "asc" },
  });

  for (const s of allSkills) {
    if (excludeId && s.id === excludeId) continue;

    const existingRecomputedNorm = normalizeSkillName(s.name);
    const existingAlias = resolveSkillAlias(s.name);
    const existingCompact = compactSkillKey(s.name);

    const isExactMatch =
      s.normalizedName === targetNorm ||
      existingRecomputedNorm === targetNorm ||
      s.normalizedName === targetAlias ||
      existingRecomputedNorm === targetAlias ||
      existingAlias === targetAlias ||
      (targetCompact.length > 0 && existingCompact === targetCompact);

    if (isExactMatch) {
      const msg = !s.active
        ? `A skill matching "${s.name}" exists in archive. Restore the archived skill instead.`
        : `A skill matching "${s.name}" already exists.`;
      return { duplicateError: msg, similar: [] };
    }
  }

  // Amendment 3: similarity warning ONLY when name has at least 5 characters
  if (clean.length < 5) {
    return { duplicateError: null, similar: [] };
  }

  const similar: SimilarSkillMatchDTO[] = [];
  for (const s of allSkills) {
    if (excludeId && s.id === excludeId) continue;
    const skCompact = compactSkillKey(s.name);
    if (!skCompact) continue;

    let reason: "EDIT_DISTANCE" | "SUBSTRING" | null = null;
    if (levenshtein(targetCompact, skCompact) <= 2) {
      reason = "EDIT_DISTANCE";
    } else if (
      targetCompact.length >= 4 &&
      skCompact.length >= 4 &&
      (targetCompact.includes(skCompact) || skCompact.includes(targetCompact))
    ) {
      reason = "SUBSTRING";
    }

    if (reason) {
      similar.push({
        id: s.id,
        name: s.name,
        normalizedName: s.normalizedName,
        publishStatus: parsePublishStatus(s.publish_status),
        active: s.active,
        reason,
      });
    }
  }

  return { duplicateError: null, similar: similar.slice(0, 10) };
}

export async function findSimilarSkills(
  admin: AdminUser,
  name: string,
  excludeId?: string,
  db: AnyDb = prisma
): Promise<SimilarSkillsCheckResult> {
  assertCan(can(admin.role, "view"));
  return checkDuplicateAndSimilarInternal(db, name, excludeId);
}

export async function listSkillGroups(
  admin: AdminUser,
  db: AnyDb = prisma
): Promise<string[]> {
  assertCan(can(admin.role, "view"));
  const rows = await db.skill.findMany({
    where: { groupName: { not: null } },
    distinct: ["groupName"],
    select: { groupName: true },
    orderBy: { groupName: "asc" },
  });
  return rows
    .map((r) => r.groupName)
    .filter((g): g is string => Boolean(g));
}

export async function listSkills(
  admin: AdminUser,
  rawFilters: Record<string, unknown> = {},
  db: AnyDb = prisma
): Promise<AdminSkillListResult> {
  assertCan(can(admin.role, "view"));

  const parsed = ListSkillsQuerySchema.safeParse(rawFilters);
  if (!parsed.success) {
    throw new AdminApiError(
      parsed.error.issues[0]?.message || "Invalid query parameters",
      400
    );
  }
  const filters = parsed.data;

  const usageWhere: Prisma.SkillWhereInput =
    filters.usage === "used"
      ? {
          OR: [
            { jobTitleSkills: { some: {} } },
            { questionSkills: { some: {} } },
            { codingQuestionSkills: { some: {} } },
            { jdSkills: { some: {} } },
          ],
        }
      : filters.usage === "unused"
      ? {
          jobTitleSkills: { none: {} },
          questionSkills: { none: {} },
          codingQuestionSkills: { none: {} },
          jdSkills: { none: {} },
        }
      : {};

  const where: Prisma.SkillWhereInput = {
    ...(filters.includeArchived ? {} : { active: true }),
    ...(filters.status ? { publish_status: filters.status } : {}),
    ...(filters.group ? { groupName: filters.group } : {}),
    ...(filters.areaId ? { areaOfInterestId: filters.areaId } : {}),
    ...(filters.mine
      ? { publish_status: "DRAFT", created_by: admin.userId }
      : {}),
    ...(filters.search
      ? {
          OR: [
            { name: { contains: filters.search, mode: "insensitive" } },
            { normalizedName: { contains: filters.search, mode: "insensitive" } },
            { slug: { contains: filters.search, mode: "insensitive" } },
          ],
        }
      : {}),
    ...usageWhere,
  };

  const skip = (filters.page - 1) * filters.pageSize;

  const [total, rows] = await Promise.all([
    db.skill.count({ where }),
    db.skill.findMany({
      where,
      orderBy: [{ name: "asc" }, { id: "asc" }],
      skip,
      take: filters.pageSize,
      include: { areaOfInterest: { select: { id: true, name: true } } },
    }),
  ]);

  const userIds: Array<string | null> = [];
  for (const r of rows) userIds.push(r.created_by, r.updated_by);
  const labels = await resolveUserLabels(db, userIds);
  const items = await mapSkillDtos(db, rows, labels);

  return {
    items,
    total,
    page: filters.page,
    pageSize: filters.pageSize,
    totalPages: Math.max(1, Math.ceil(total / filters.pageSize)),
  };
}

export async function getSkillDetail(
  admin: AdminUser,
  id: string,
  db: AnyDb = prisma
): Promise<AdminSkillDetailDTO> {
  assertCan(can(admin.role, "view"));
  const row = await db.skill.findUnique({
    where: { id },
    include: { areaOfInterest: { select: { id: true, name: true } } },
  });
  if (!row) {
    throw new AdminApiError("Skill not found", 404);
  }

  const labels = await resolveUserLabels(db, [row.created_by, row.updated_by]);
  const [dtos, impact, audit] = await Promise.all([
    mapSkillDtos(db, [row], labels),
    computeSkillImpact(db, row),
    can(admin.role, "view_audit")
      ? loadSkillAudit(db, id)
      : Promise.resolve([]),
  ]);

  return {
    skill: dtos[0],
    impact,
    audit,
  };
}

async function loadSkillAudit(
  db: AnyDb,
  entityId: string
): Promise<AdminSkillAuditEntryDTO[]> {
  const rows = await db.admin_audit_log.findMany({
    where: { entity_type: "SKILL", entity_id: entityId },
    orderBy: { created_at: "desc" },
    take: 20,
  });
  const labels = await resolveUserLabels(
    db,
    rows.map((r) => r.admin_user_id)
  );
  return rows.map((r) => ({
    id: r.id,
    adminUserId: r.admin_user_id,
    adminLabel: formatUserLabel(r.admin_user_id, labels),
    action: r.action,
    entityType: r.entity_type,
    entityId: r.entity_id,
    before: r.before,
    after: r.after,
    createdAt: r.created_at.toISOString(),
  }));
}

export async function getSkillImpact(
  admin: AdminUser,
  id: string,
  db: AnyDb = prisma
): Promise<AdminSkillImpactDTO> {
  assertCan(can(admin.role, "view"));
  const row = await db.skill.findUnique({
    where: { id },
    select: { id: true, name: true, publish_status: true, active: true },
  });
  if (!row) {
    throw new AdminApiError("Skill not found", 404);
  }
  return computeSkillImpact(db, row);
}

export async function createSkill(
  admin: AdminUser,
  input: {
    name: string;
    slug?: string;
    groupName?: string | null;
    areaOfInterestId?: string | null;
    description?: string | null;
  },
  db: AnyDb = prisma
): Promise<AdminSkillDTO> {
  assertCan(can(admin.role, "create"));

  const cleanName = normalizeSkillDisplayName(input.name);
  const cleanGroup = normalizeSkillGroup(input.groupName);
  const cleanDescription = normalizeCatalogDescription(input.description);
  const areaId = input.areaOfInterestId || null;

  let createdId: string | null = null;
  let shouldRevalidate = false;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const txOut = await runInTx(db, async (tx) => {
        if (areaId) {
          const area = await tx.areaOfInterest.findUnique({
            where: { id: areaId },
            select: { id: true, active: true },
          });
          if (!area || !area.active) {
            throw new AdminApiError(
              "Selected area does not exist or is archived.",
              400
            );
          }
        }

        const dupCheck = await checkDuplicateAndSimilarInternal(tx, cleanName);
        if (dupCheck.duplicateError) {
          throw new AdminApiError(dupCheck.duplicateError, 409);
        }

        const { slug, id } = await resolveUniqueSlugAndId(
          tx,
          "skill",
          input.slug || cleanName,
          "skill"
        );

        const now = new Date();
        const created = await tx.skill.create({
          data: {
            id,
            name: cleanName,
            normalizedName: normalizeSkillName(cleanName),
            slug,
            groupName: cleanGroup,
            areaOfInterestId: areaId,
            description: cleanDescription,
            publish_status: "DRAFT",
            active: true,
            created_by: admin.userId,
            updated_by: admin.userId,
            updated_at: now,
          },
        });

        await writeAudit(tx, {
          adminUserId: admin.userId,
          action: "SKILL_CREATE",
          entityType: "SKILL",
          entityId: created.id,
          before: null,
          after: created,
        });

        return created.id;
      });
      createdId = txOut.result;
      shouldRevalidate = txOut.committed;
      break;
    } catch (err) {
      if (isPrismaUniqueError(err) && attempt < 2) {
        continue;
      }
      if (isPrismaUniqueError(err)) {
        throw new AdminApiError(
          "A skill with this name or slug already exists.",
          409
        );
      }
      throw err;
    }
  }

  if (shouldRevalidate) {
    revalidateCatalog(["catalog:skills"]);
  }
  return buildSkillDto(db, createdId!);
}

export async function updateSkill(
  admin: AdminUser,
  id: string,
  input: {
    name?: string;
    slug?: string;
    groupName?: string | null;
    areaOfInterestId?: string | null;
    description?: string | null;
    expectedUpdatedAt: string | null;
  },
  db: AnyDb = prisma
): Promise<AdminSkillDTO> {
  const cleanName =
    input.name !== undefined ? normalizeSkillDisplayName(input.name) : undefined;
  const cleanGroup =
    input.groupName !== undefined
      ? normalizeSkillGroup(input.groupName)
      : undefined;
  const cleanDescription =
    input.description !== undefined
      ? normalizeCatalogDescription(input.description)
      : undefined;

  const { committed } = await runInTx(db, async (tx) => {
    const existing = await tx.skill.findUnique({ where: { id } });
    if (!existing) {
      throw new AdminApiError("Skill not found", 404);
    }

    const canUpdate =
      can(admin.role, "edit_any") ||
      can(admin.role, "edit_own_draft", {
        createdBy: existing.created_by,
        publishStatus: existing.publish_status,
        adminUserId: admin.userId,
      });
    assertCan(canUpdate);

    const latestDto = await buildSkillDto(tx, id);
    checkOptimisticLock(input.expectedUpdatedAt, existing.updated_at, latestDto);

    if (input.areaOfInterestId !== undefined && input.areaOfInterestId !== null) {
      const area = await tx.areaOfInterest.findUnique({
        where: { id: input.areaOfInterestId },
        select: { id: true, active: true },
      });
      if (!area || !area.active) {
        throw new AdminApiError(
          "Selected area does not exist or is archived.",
          400
        );
      }
    }

    let nextSlug = existing.slug;
    if (input.slug && input.slug !== existing.slug) {
      if (existing.published_at !== null) {
        throw new AdminApiError(
          "Slug cannot be changed after a skill has been published.",
          400
        );
      }
      const resolved = await resolveUniqueSlugAndId(
        tx,
        "skill",
        input.slug,
        "skill",
        id
      );
      nextSlug = resolved.slug;
    }

    let nextNorm = existing.normalizedName;
    if (cleanName && cleanName !== existing.name) {
      const dupCheck = await checkDuplicateAndSimilarInternal(tx, cleanName, id);
      if (dupCheck.duplicateError) {
        throw new AdminApiError(dupCheck.duplicateError, 409);
      }
      nextNorm = normalizeSkillName(cleanName);
    }

    const updated = await tx.skill.update({
      where: { id },
      data: {
        name: cleanName ?? existing.name,
        normalizedName: nextNorm,
        slug: nextSlug,
        groupName: cleanGroup !== undefined ? cleanGroup : existing.groupName,
        areaOfInterestId:
          input.areaOfInterestId !== undefined
            ? input.areaOfInterestId
            : existing.areaOfInterestId,
        description:
          cleanDescription !== undefined ? cleanDescription : existing.description,
        updated_by: admin.userId,
        updated_at: new Date(),
      },
    });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "SKILL_UPDATE",
      entityType: "SKILL",
      entityId: id,
      before: existing,
      after: updated,
    });
  });

  if (committed) {
    revalidateCatalog();
  }
  return buildSkillDto(db, id);
}

export async function changeSkillStatus(
  admin: AdminUser,
  id: string,
  input: {
    action: "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE";
    expectedUpdatedAt: string | null;
    confirmName?: string;
  },
  db: AnyDb = prisma
): Promise<AdminSkillDTO> {
  if (input.action === "PUBLISH") {
    assertCan(can(admin.role, "publish"));
  } else if (input.action === "UNPUBLISH") {
    assertCan(can(admin.role, "unpublish"));
  } else {
    assertCan(can(admin.role, "archive"));
  }

  const { committed } = await runInTx(db, async (tx) => {
    const existing = await tx.skill.findUnique({ where: { id } });
    if (!existing) {
      throw new AdminApiError("Skill not found", 404);
    }

    const latestDto = await buildSkillDto(tx, id);
    checkOptimisticLock(input.expectedUpdatedAt, existing.updated_at, latestDto);

    if (
      (input.action === "UNPUBLISH" || input.action === "ARCHIVE") &&
      existing.active &&
      existing.publish_status === "LIVE"
    ) {
      if ((input.confirmName ?? "").trim() !== existing.name) {
        throw new AdminApiError(
          `Confirmation name does not match "${existing.name}".`,
          400
        );
      }
    }

    const now = new Date();
    let data: Prisma.SkillUpdateInput;

    switch (input.action) {
      case "PUBLISH":
        if (!existing.active) {
          throw new AdminApiError(
            "Archived skills must be restored before publishing.",
            400
          );
        }
        data = {
          publish_status: "LIVE",
          published_at: existing.published_at ?? now,
          published_by: existing.published_by ?? admin.userId,
          updated_by: admin.userId,
          updated_at: now,
        };
        break;

      case "UNPUBLISH":
        if (!existing.active) {
          throw new AdminApiError("Archived skill cannot be unpublished.", 400);
        }
        data = {
          publish_status: "DRAFT",
          updated_by: admin.userId,
          updated_at: now,
        };
        break;

      case "ARCHIVE":
        data = {
          active: false,
          publish_status: "DRAFT",
          archived_at: now,
          updated_by: admin.userId,
          updated_at: now,
        };
        break;

      case "RESTORE":
        data = {
          active: true,
          publish_status: "DRAFT",
          archived_at: null,
          updated_by: admin.userId,
          updated_at: now,
        };
        break;
    }

    const updated = await tx.skill.update({
      where: { id },
      data,
    });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: `SKILL_${input.action}`,
      entityType: "SKILL",
      entityId: id,
      before: existing,
      after: updated,
    });
  });

  if (committed) {
    revalidateCatalog();
  }
  return buildSkillDto(db, id);
}

export async function deleteSkill(
  admin: AdminUser,
  id: string,
  db: AnyDb = prisma
): Promise<{ deleted: true; id: string }> {
  const { committed } = await runInTx(db, async (tx) => {
    const existing = await tx.skill.findUnique({ where: { id } });
    if (!existing) {
      throw new AdminApiError("Skill not found", 404);
    }

    const canDelete =
      can(admin.role, "edit_any") ||
      can(admin.role, "edit_own_draft", {
        createdBy: existing.created_by,
        publishStatus: existing.publish_status,
        adminUserId: admin.userId,
      });
    assertCan(canDelete);

    if (existing.published_at !== null || existing.publish_status !== "DRAFT") {
      throw new AdminApiError(
        "Only never-published draft skills can be deleted. Archive this skill instead.",
        400
      );
    }

    const [jtCount, jdCount, qCount, cqCount, asmtCount] = await Promise.all([
      tx.jobTitleSkill.count({ where: { skillId: id } }),
      tx.jdSkill.count({ where: { skillId: id } }),
      tx.questionSkill.count({ where: { skillId: id } }),
      tx.codingQuestionSkill.count({ where: { skillId: id } }),
      tx.assessmentSkill.count({ where: { skillId: id } }),
    ]);

    if (jtCount > 0 || jdCount > 0 || qCount > 0 || cqCount > 0 || asmtCount > 0) {
      throw new AdminApiError(
        "Cannot delete skill because it is referenced by job titles, job descriptions, questions, or assessments. Archive it instead.",
        400
      );
    }

    await tx.skill.delete({ where: { id } });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "SKILL_DELETE",
      entityType: "SKILL",
      entityId: id,
      before: existing,
      after: null,
    });
  });

  if (committed) {
    revalidateCatalog();
  }
  return { deleted: true, id };
}
