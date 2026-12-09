import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AdminUser } from "@/lib/admin/auth";
import { can } from "@/lib/admin/permissions";
import { writeAudit } from "@/lib/admin/audit";
import { AdminApiError } from "@/lib/admin/api";
import { revalidateCatalog } from "@/lib/catalog/cache";
import { liveMcqQuestion } from "@/lib/catalog/visibility";
import {
  isPrismaUniqueError,
  normalizeCatalogDescription,
  normalizeCatalogName,
  resolveUniqueSlugAndId,
} from "@/lib/admin/slug";
import type {
  AdminAreaDTO,
  AdminAuditEntryDTO,
  AdminCatalogImpactDTO,
  AdminCategoryDTO,
  AdminCategoryKind,
  AdminPublishStatus,
} from "@/lib/admin/dto/catalog";

export interface CatalogListFilters {
  search?: string;
  kind?: string;
  status?: string;
  showArchived?: boolean;
  myDrafts?: boolean;
}

type TxClient = Prisma.TransactionClient;
type AnyDb = PrismaClient | TxClient;

function assertCan(
  allowed: boolean,
  message = "You do not have permission to perform this action"
) {
  if (!allowed) {
    throw new AdminApiError(message, 403);
  }
}

function getDerivedClassification(kind: string): "ROLE_BASED" | "GENERAL" {
  return kind === "TOPIC_TRACK" ? "GENERAL" : "ROLE_BASED";
}

function parseCategoryKind(raw: string | null | undefined): AdminCategoryKind {
  return raw === "TOPIC_TRACK" ? "TOPIC_TRACK" : "JOB_TRACK";
}

function parsePublishStatus(raw: string | null | undefined): AdminPublishStatus {
  return raw === "LIVE" ? "LIVE" : "DRAFT";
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

  for (const p of profileRows) {
    map.set(p.id, p.email);
  }
  for (const a of adminRows) {
    map.set(a.user_id, a.name?.trim() || a.email);
  }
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
  latest: unknown,
  entityLabel: string
) {
  const actualIso = actualUpdatedAt ? actualUpdatedAt.toISOString() : null;
  if (expectedUpdatedAt !== actualIso) {
    throw new AdminApiError(
      `This ${entityLabel} was modified by another admin. Please reload and try again.`,
      409,
      { latest }
    );
  }
}

function clampDisplayOrder(value: number): number {
  return Math.max(0, Math.min(9999, Math.trunc(value)));
}

async function mapAreaDtos(
  db: AnyDb,
  areas: Array<{
    id: string;
    categoryId: string;
    name: string;
    slug: string;
    assessmentClassification: string;
    description: string | null;
    displayOrder: number;
    publish_status: string;
    active: boolean;
    created_by: string | null;
    updated_by: string | null;
    updated_at: Date | null;
    published_at: Date | null;
    published_by: string | null;
    archived_at: Date | null;
    category?: {
      name: string;
      kind: string;
      publish_status: string;
      active: boolean;
    };
  }>,
  userLabels: Map<string, string>
): Promise<AdminAreaDTO[]> {
  if (areas.length === 0) return [];
  const areaIds = areas.map((a) => a.id);

  const [
    totalJobTitles,
    liveJobTitles,
    totalQuestionAreas,
    liveQuestionAreas,
    totalSkills,
  ] = await Promise.all([
    db.jobTitle.groupBy({
      by: ["areaOfInterestId"],
      where: { areaOfInterestId: { in: areaIds } },
      _count: { _all: true },
    }),
    db.jobTitle.groupBy({
      by: ["areaOfInterestId"],
      where: {
        areaOfInterestId: { in: areaIds },
        publish_status: "LIVE",
        active: true,
      },
      _count: { _all: true },
    }),
    db.question_areas.groupBy({
      by: ["area_of_interest_id"],
      where: { area_of_interest_id: { in: areaIds } },
      _count: { _all: true },
    }),
    db.question_areas.groupBy({
      by: ["area_of_interest_id"],
      where: {
        area_of_interest_id: { in: areaIds },
        questions: { is: liveMcqQuestion },
      },
      _count: { _all: true },
    }),
    db.skill.groupBy({
      by: ["areaOfInterestId"],
      where: { areaOfInterestId: { in: areaIds } },
      _count: { _all: true },
    }),
  ]);

  const mapCount = (
    rows: Array<{ _count: { _all: number } } & Record<string, unknown>>,
    key: string
  ) => {
    const m = new Map<string, number>();
    for (const r of rows) {
      const k = r[key];
      if (typeof k === "string") m.set(k, r._count._all);
    }
    return m;
  };

  const jtMap = mapCount(totalJobTitles, "areaOfInterestId");
  const liveJtMap = mapCount(liveJobTitles, "areaOfInterestId");
  const qaMap = mapCount(totalQuestionAreas, "area_of_interest_id");
  const liveQaMap = mapCount(liveQuestionAreas, "area_of_interest_id");
  const skillMap = mapCount(totalSkills, "areaOfInterestId");

  return areas.map((area) => ({
    id: area.id,
    categoryId: area.categoryId,
    categoryName: area.category?.name,
    categoryKind: area.category ? parseCategoryKind(area.category.kind) : undefined,
    categoryPublishStatus: area.category
      ? parsePublishStatus(area.category.publish_status)
      : undefined,
    categoryActive: area.category?.active,
    name: area.name,
    slug: area.slug,
    assessmentClassification:
      area.assessmentClassification === "GENERAL" ? "GENERAL" : "ROLE_BASED",
    description: area.description,
    displayOrder: area.displayOrder,
    publishStatus: parsePublishStatus(area.publish_status),
    active: area.active,
    createdBy: area.created_by,
    createdByLabel: formatUserLabel(area.created_by, userLabels),
    updatedBy: area.updated_by,
    updatedByLabel: formatUserLabel(area.updated_by, userLabels),
    updatedAt: area.updated_at ? area.updated_at.toISOString() : null,
    publishedAt: area.published_at ? area.published_at.toISOString() : null,
    publishedBy: area.published_by,
    archivedAt: area.archived_at ? area.archived_at.toISOString() : null,
    jobTitlesCount: jtMap.get(area.id) ?? 0,
    liveJobTitlesCount: liveJtMap.get(area.id) ?? 0,
    questionsCount: qaMap.get(area.id) ?? 0,
    liveQuestionsCount: liveQaMap.get(area.id) ?? 0,
    skillsCount: skillMap.get(area.id) ?? 0,
  }));
}

async function buildCategoryDto(
  db: AnyDb,
  categoryId: string
): Promise<AdminCategoryDTO> {
  const cat = await db.category.findUnique({
    where: { id: categoryId },
    include: {
      areasOfInterest: {
        orderBy: [{ displayOrder: "asc" }, { id: "asc" }],
      },
    },
  });
  if (!cat) {
    throw new AdminApiError("Category not found", 404);
  }

  const userIds: Array<string | null> = [cat.created_by, cat.updated_by];
  for (const a of cat.areasOfInterest) {
    userIds.push(a.created_by, a.updated_by);
  }
  const labels = await resolveUserLabels(db, userIds);
  const areaDtos = await mapAreaDtos(
    db,
    cat.areasOfInterest.map((a) => ({
      ...a,
      category: {
        name: cat.name,
        kind: cat.kind,
        publish_status: cat.publish_status,
        active: cat.active,
      },
    })),
    labels
  );

  const liveAreasCount = cat.areasOfInterest.filter(
    (a) => a.active && a.publish_status === "LIVE"
  ).length;
  const draftAreasCount = cat.areasOfInterest.filter(
    (a) => a.active && a.publish_status === "DRAFT"
  ).length;

  return {
    id: cat.id,
    name: cat.name,
    slug: cat.slug,
    description: cat.description,
    displayOrder: cat.displayOrder,
    kind: parseCategoryKind(cat.kind),
    publishStatus: parsePublishStatus(cat.publish_status),
    active: cat.active,
    createdBy: cat.created_by,
    createdByLabel: formatUserLabel(cat.created_by, labels),
    updatedBy: cat.updated_by,
    updatedByLabel: formatUserLabel(cat.updated_by, labels),
    updatedAt: cat.updated_at ? cat.updated_at.toISOString() : null,
    publishedAt: cat.published_at ? cat.published_at.toISOString() : null,
    publishedBy: cat.published_by,
    archivedAt: cat.archived_at ? cat.archived_at.toISOString() : null,
    areasCount: cat.areasOfInterest.length,
    liveAreasCount,
    draftAreasCount,
    areas: areaDtos,
  };
}

async function buildAreaDto(db: AnyDb, areaId: string): Promise<AdminAreaDTO> {
  const area = await db.areaOfInterest.findUnique({
    where: { id: areaId },
    include: {
      category: {
        select: {
          name: true,
          kind: true,
          publish_status: true,
          active: true,
        },
      },
    },
  });
  if (!area) {
    throw new AdminApiError("Area not found", 404);
  }
  const labels = await resolveUserLabels(db, [area.created_by, area.updated_by]);
  const [dto] = await mapAreaDtos(db, [area], labels);
  return dto;
}

async function getCategoryImpactInternal(
  db: AnyDb,
  categoryId: string,
  itemName: string
): Promise<AdminCatalogImpactDTO> {
  const [
    childAreasCount,
    liveChildAreasCount,
    jobTitlesCount,
    liveJobTitlesCount,
    liveQuestionsCount,
    libraryJdsCount,
    activeAssessmentsCount,
  ] = await Promise.all([
    db.areaOfInterest.count({ where: { categoryId } }),
    db.areaOfInterest.count({
      where: { categoryId, active: true, publish_status: "LIVE" },
    }),
    db.jobTitle.count({
      where: { areaOfInterest: { categoryId } },
    }),
    db.jobTitle.count({
      where: {
        areaOfInterest: { categoryId },
        active: true,
        publish_status: "LIVE",
      },
    }),
    db.question_areas.count({
      where: {
        areas_of_interest: { categoryId },
        questions: { is: liveMcqQuestion },
      },
    }),
    db.jobDescription.count({
      where: {
        createdByUserId: null,
        jobTitle: { areaOfInterest: { categoryId } },
      },
    }),
    db.assessment.count({
      where: {
        categoryId,
        status: { in: ["CONFIGURING", "PREVIEW", "GENERATED", "IN_PROGRESS"] },
      },
    }),
  ]);

  return {
    childAreasCount,
    liveChildAreasCount,
    jobTitlesCount,
    liveJobTitlesCount,
    liveQuestionsCount,
    libraryJdsCount,
    activeAssessmentsCount,
    requiresConfirmName: liveChildAreasCount > 0,
    itemName,
  };
}

async function getAreaImpactInternal(
  db: AnyDb,
  areaId: string,
  itemName: string
): Promise<AdminCatalogImpactDTO> {
  const [
    jobTitlesCount,
    liveJobTitlesCount,
    liveQuestionsCount,
    libraryJdsCount,
    activeAssessmentsCount,
  ] = await Promise.all([
    db.jobTitle.count({ where: { areaOfInterestId: areaId } }),
    db.jobTitle.count({
      where: { areaOfInterestId: areaId, active: true, publish_status: "LIVE" },
    }),
    db.question_areas.count({
      where: {
        area_of_interest_id: areaId,
        questions: { is: liveMcqQuestion },
      },
    }),
    db.jobDescription.count({
      where: {
        createdByUserId: null,
        jobTitle: { areaOfInterestId: areaId },
      },
    }),
    db.assessment.count({
      where: {
        areaOfInterestId: areaId,
        status: { in: ["CONFIGURING", "PREVIEW", "GENERATED", "IN_PROGRESS"] },
      },
    }),
  ]);

  return {
    childAreasCount: 0,
    liveChildAreasCount: 0,
    jobTitlesCount,
    liveJobTitlesCount,
    liveQuestionsCount,
    libraryJdsCount,
    activeAssessmentsCount,
    requiresConfirmName: liveJobTitlesCount > 0 || liveQuestionsCount > 0,
    itemName,
  };
}

export async function listCategoriesWithAreas(
  admin: AdminUser,
  filters: CatalogListFilters = {},
  db: PrismaClient = prisma
): Promise<AdminCategoryDTO[]> {
  assertCan(can(admin.role, "view"));

  const showArchived = Boolean(filters.showArchived);
  const search = filters.search?.trim().toLowerCase() ?? "";
  const kindFilter =
    filters.kind === "JOB_TRACK" || filters.kind === "TOPIC_TRACK"
      ? filters.kind
      : null;
  const statusFilter =
    filters.status === "DRAFT" || filters.status === "LIVE"
      ? filters.status
      : null;
  const myDrafts = Boolean(filters.myDrafts);

  const categories = await db.category.findMany({
    where: {
      ...(showArchived ? {} : { active: true }),
      ...(kindFilter ? { kind: kindFilter } : {}),
    },
    orderBy: [{ displayOrder: "asc" }, { id: "asc" }],
    include: {
      areasOfInterest: {
        where: showArchived ? {} : { active: true },
        orderBy: [{ displayOrder: "asc" }, { id: "asc" }],
      },
    },
  });

  const userIds: Array<string | null> = [];
  for (const cat of categories) {
    userIds.push(cat.created_by, cat.updated_by);
    for (const a of cat.areasOfInterest) {
      userIds.push(a.created_by, a.updated_by);
    }
  }
  const labels = await resolveUserLabels(db, userIds);

  const allAreasInput = categories.flatMap((cat) =>
    cat.areasOfInterest.map((a) => ({
      ...a,
      category: {
        name: cat.name,
        kind: cat.kind,
        publish_status: cat.publish_status,
        active: cat.active,
      },
    }))
  );
  const allAreaDtos = await mapAreaDtos(db, allAreasInput, labels);
  const areasByCategory = new Map<string, AdminAreaDTO[]>();
  for (const dto of allAreaDtos) {
    const list = areasByCategory.get(dto.categoryId) ?? [];
    list.push(dto);
    areasByCategory.set(dto.categoryId, list);
  }

  const results: AdminCategoryDTO[] = [];

  for (const cat of categories) {
    const rawAreas = areasByCategory.get(cat.id) ?? [];
    const liveAreasCount = cat.areasOfInterest.filter(
      (a) => a.active && a.publish_status === "LIVE"
    ).length;
    const draftAreasCount = cat.areasOfInterest.filter(
      (a) => a.active && a.publish_status === "DRAFT"
    ).length;

    const catMatchesFilter =
      (!statusFilter || cat.publish_status === statusFilter) &&
      (!myDrafts ||
        (cat.publish_status === "DRAFT" && cat.created_by === admin.userId)) &&
      (!search ||
        cat.name.toLowerCase().includes(search) ||
        cat.slug.toLowerCase().includes(search));

    const matchingAreas = rawAreas.filter((area) => {
      if (statusFilter && area.publishStatus !== statusFilter) return false;
      if (
        myDrafts &&
        !(area.publishStatus === "DRAFT" && area.createdBy === admin.userId)
      ) {
        return false;
      }
      if (
        search &&
        !area.name.toLowerCase().includes(search) &&
        !area.slug.toLowerCase().includes(search)
      ) {
        return false;
      }
      return true;
    });

    const areasToInclude =
      search || statusFilter || myDrafts
        ? catMatchesFilter && matchingAreas.length === 0 && !search
          ? rawAreas
          : matchingAreas
        : rawAreas;

    if (!catMatchesFilter && matchingAreas.length === 0) {
      continue;
    }

    results.push({
      id: cat.id,
      name: cat.name,
      slug: cat.slug,
      description: cat.description,
      displayOrder: cat.displayOrder,
      kind: parseCategoryKind(cat.kind),
      publishStatus: parsePublishStatus(cat.publish_status),
      active: cat.active,
      createdBy: cat.created_by,
      createdByLabel: formatUserLabel(cat.created_by, labels),
      updatedBy: cat.updated_by,
      updatedByLabel: formatUserLabel(cat.updated_by, labels),
      updatedAt: cat.updated_at ? cat.updated_at.toISOString() : null,
      publishedAt: cat.published_at ? cat.published_at.toISOString() : null,
      publishedBy: cat.published_by,
      archivedAt: cat.archived_at ? cat.archived_at.toISOString() : null,
      areasCount: cat.areasOfInterest.length,
      liveAreasCount,
      draftAreasCount,
      areas: areasToInclude,
    });
  }

  return results;
}

export async function getCategoryDetail(
  admin: AdminUser,
  id: string,
  db: PrismaClient = prisma
): Promise<{
  category: AdminCategoryDTO;
  impact: AdminCatalogImpactDTO;
  audit: AdminAuditEntryDTO[];
}> {
  assertCan(can(admin.role, "view"));
  const category = await buildCategoryDto(db, id);
  const impact = await getCategoryImpactInternal(db, id, category.name);
  const audit = can(admin.role, "view_audit")
    ? await loadAuditEntries(db, "CATEGORY", id)
    : [];
  return { category, impact, audit };
}

export async function getAreaDetail(
  admin: AdminUser,
  id: string,
  db: PrismaClient = prisma
): Promise<{
  area: AdminAreaDTO;
  impact: AdminCatalogImpactDTO;
  audit: AdminAuditEntryDTO[];
}> {
  assertCan(can(admin.role, "view"));
  const area = await buildAreaDto(db, id);
  const impact = await getAreaImpactInternal(db, id, area.name);
  const audit = can(admin.role, "view_audit")
    ? await loadAuditEntries(db, "AREA", id)
    : [];
  return { area, impact, audit };
}

async function loadAuditEntries(
  db: AnyDb,
  entityType: "CATEGORY" | "AREA",
  entityId: string
): Promise<AdminAuditEntryDTO[]> {
  const rows = await db.admin_audit_log.findMany({
    where: { entity_type: entityType, entity_id: entityId },
    orderBy: { created_at: "desc" },
    take: 50,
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

export async function getCategoryImpact(
  admin: AdminUser,
  id: string,
  db: PrismaClient = prisma
): Promise<AdminCatalogImpactDTO> {
  assertCan(can(admin.role, "view"));
  const cat = await db.category.findUnique({
    where: { id },
    select: { id: true, name: true },
  });
  if (!cat) {
    throw new AdminApiError("Category not found", 404);
  }
  return getCategoryImpactInternal(db, cat.id, cat.name);
}

export async function getAreaImpact(
  admin: AdminUser,
  id: string,
  db: PrismaClient = prisma
): Promise<AdminCatalogImpactDTO> {
  assertCan(can(admin.role, "view"));
  const area = await db.areaOfInterest.findUnique({
    where: { id },
    select: { id: true, name: true },
  });
  if (!area) {
    throw new AdminApiError("Area not found", 404);
  }
  return getAreaImpactInternal(db, area.id, area.name);
}

async function assertUniqueCategoryName(
  tx: TxClient,
  name: string,
  excludeId?: string
) {
  const existing = await tx.category.findFirst({
    where: {
      name: { equals: name, mode: "insensitive" },
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true, active: true, name: true },
  });
  if (existing) {
    if (!existing.active) {
      throw new AdminApiError(
        `A category named "${existing.name}" exists in archive. Restore the archived category instead.`,
        409
      );
    }
    throw new AdminApiError(
      `A category named "${existing.name}" already exists.`,
      409
    );
  }
}

async function assertUniqueAreaName(
  tx: TxClient,
  categoryId: string,
  name: string,
  excludeId?: string
) {
  const existing = await tx.areaOfInterest.findFirst({
    where: {
      categoryId,
      name: { equals: name, mode: "insensitive" },
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true, active: true, name: true },
  });
  if (existing) {
    if (!existing.active) {
      throw new AdminApiError(
        `An area named "${existing.name}" exists in archive in this category. Restore the archived area instead.`,
        409
      );
    }
    throw new AdminApiError(
      `An area named "${existing.name}" already exists in this category.`,
      409
    );
  }
}

export async function createCategory(
  admin: AdminUser,
  input: {
    name: string;
    slug?: string;
    description?: string | null;
    displayOrder?: number;
    kind: AdminCategoryKind;
  },
  db: PrismaClient = prisma
): Promise<AdminCategoryDTO> {
  assertCan(can(admin.role, "create"));

  const cleanName = normalizeCatalogName(input.name);
  const cleanDescription = normalizeCatalogDescription(input.description);

  let createdId: string | null = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      createdId = await db.$transaction(async (tx) => {
        await assertUniqueCategoryName(tx, cleanName);

        const maxRow = await tx.category.aggregate({
          _max: { displayOrder: true },
        });
        const nextOrder = clampDisplayOrder(
          input.displayOrder ?? (maxRow._max.displayOrder ?? -1) + 1
        );

        const { slug, id } = await resolveUniqueSlugAndId(
          tx,
          "category",
          input.slug || cleanName,
          "cat"
        );

        const now = new Date();
        const created = await tx.category.create({
          data: {
            id,
            name: cleanName,
            slug,
            description: cleanDescription,
            displayOrder: nextOrder,
            kind: input.kind,
            publish_status: "DRAFT",
            active: true,
            created_by: admin.userId,
            updated_by: admin.userId,
            updated_at: now,
          },
        });

        await writeAudit(tx, {
          adminUserId: admin.userId,
          action: "CATEGORY_CREATE",
          entityType: "CATEGORY",
          entityId: created.id,
          before: null,
          after: created,
        });

        return created.id;
      });
      break;
    } catch (err) {
      if (isPrismaUniqueError(err) && attempt < 2) {
        continue;
      }
      if (isPrismaUniqueError(err)) {
        throw new AdminApiError(
          "A category with this slug or name already exists.",
          409
        );
      }
      throw err;
    }
  }

  revalidateCatalog(["catalog:categories"]);
  return buildCategoryDto(db, createdId!);
}

export async function updateCategory(
  admin: AdminUser,
  id: string,
  input: {
    name?: string;
    slug?: string;
    description?: string | null;
    displayOrder?: number;
    kind?: AdminCategoryKind;
    expectedUpdatedAt: string | null;
  },
  db: PrismaClient = prisma
): Promise<AdminCategoryDTO> {
  const cleanName =
    input.name !== undefined ? normalizeCatalogName(input.name) : undefined;
  const cleanDescription =
    input.description !== undefined
      ? normalizeCatalogDescription(input.description)
      : undefined;

  await db.$transaction(async (tx) => {
    const existing = await tx.category.findUnique({ where: { id } });
    if (!existing) {
      throw new AdminApiError("Category not found", 404);
    }

    const canUpdate =
      can(admin.role, "edit_any") ||
      can(admin.role, "edit_own_draft", {
        createdBy: existing.created_by,
        publishStatus: existing.publish_status,
        adminUserId: admin.userId,
      });
    assertCan(canUpdate);

    const latestDto = await buildCategoryDto(tx, id);
    checkOptimisticLock(
      input.expectedUpdatedAt,
      existing.updated_at,
      latestDto,
      "category"
    );

    if (input.kind && input.kind !== existing.kind) {
      const childAreasCount = await tx.areaOfInterest.count({
        where: { categoryId: id },
      });
      if (childAreasCount > 0) {
        throw new AdminApiError(
          "Category kind cannot be changed after an area has been added to it.",
          400
        );
      }
    }

    let nextSlug = existing.slug;
    if (input.slug && input.slug !== existing.slug) {
      if (existing.published_at !== null) {
        throw new AdminApiError(
          "Slug cannot be changed after a category has been published.",
          400
        );
      }
      const resolved = await resolveUniqueSlugAndId(
        tx,
        "category",
        input.slug,
        "cat",
        id
      );
      nextSlug = resolved.slug;
    }

    if (cleanName && cleanName.toLowerCase() !== existing.name.toLowerCase()) {
      await assertUniqueCategoryName(tx, cleanName, id);
    } else if (cleanName && cleanName !== existing.name) {
      await assertUniqueCategoryName(tx, cleanName, id);
    }

    const updated = await tx.category.update({
      where: { id },
      data: {
        name: cleanName ?? existing.name,
        slug: nextSlug,
        description:
          cleanDescription !== undefined ? cleanDescription : existing.description,
        displayOrder:
          input.displayOrder !== undefined
            ? clampDisplayOrder(input.displayOrder)
            : existing.displayOrder,
        kind: input.kind ?? existing.kind,
        updated_by: admin.userId,
        updated_at: new Date(),
      },
    });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "CATEGORY_UPDATE",
      entityType: "CATEGORY",
      entityId: id,
      before: existing,
      after: updated,
    });
  });

  revalidateCatalog();
  return buildCategoryDto(db, id);
}

export async function changeCategoryStatus(
  admin: AdminUser,
  id: string,
  input: {
    action: "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE";
    alsoDraftAreas?: boolean;
    expectedUpdatedAt: string | null;
    confirmName?: string;
  },
  db: PrismaClient = prisma
): Promise<AdminCategoryDTO> {
  if (input.action === "PUBLISH") {
    assertCan(can(admin.role, "publish"));
  } else if (input.action === "UNPUBLISH") {
    assertCan(can(admin.role, "unpublish"));
  } else {
    assertCan(can(admin.role, "archive"));
  }

  await db.$transaction(async (tx) => {
    const existing = await tx.category.findUnique({ where: { id } });
    if (!existing) {
      throw new AdminApiError("Category not found", 404);
    }

    const latestDto = await buildCategoryDto(tx, id);
    checkOptimisticLock(
      input.expectedUpdatedAt,
      existing.updated_at,
      latestDto,
      "category"
    );

    const impact = await getCategoryImpactInternal(tx, id, existing.name);
    if (
      (input.action === "UNPUBLISH" || input.action === "ARCHIVE") &&
      impact.requiresConfirmName
    ) {
      if ((input.confirmName ?? "").trim() !== existing.name) {
        throw new AdminApiError(
          `Confirmation name does not match "${existing.name}".`,
          400
        );
      }
    }

    const now = new Date();
    let data: Prisma.CategoryUpdateInput;

    switch (input.action) {
      case "PUBLISH":
        if (!existing.active) {
          throw new AdminApiError(
            "Archived categories must be restored before publishing.",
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
          throw new AdminApiError("Archived category cannot be unpublished.", 400);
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

    const updated = await tx.category.update({
      where: { id },
      data,
    });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: `CATEGORY_${input.action}`,
      entityType: "CATEGORY",
      entityId: id,
      before: existing,
      after: updated,
    });

    if (input.action === "PUBLISH" && input.alsoDraftAreas) {
      const draftAreas = await tx.areaOfInterest.findMany({
        where: { categoryId: id, active: true, publish_status: "DRAFT" },
      });
      for (const area of draftAreas) {
        const updatedArea = await tx.areaOfInterest.update({
          where: { id: area.id },
          data: {
            publish_status: "LIVE",
            published_at: area.published_at ?? now,
            published_by: area.published_by ?? admin.userId,
            updated_by: admin.userId,
            updated_at: now,
          },
        });
        await writeAudit(tx, {
          adminUserId: admin.userId,
          action: "AREA_PUBLISH",
          entityType: "AREA",
          entityId: area.id,
          before: area,
          after: updatedArea,
        });
      }
    }
  });

  revalidateCatalog();
  return buildCategoryDto(db, id);
}

export async function deleteCategory(
  admin: AdminUser,
  id: string,
  db: PrismaClient = prisma
): Promise<{ deleted: true; id: string }> {
  assertCan(can(admin.role, "archive"));

  await db.$transaction(async (tx) => {
    const existing = await tx.category.findUnique({ where: { id } });
    if (!existing) {
      throw new AdminApiError("Category not found", 404);
    }

    const [childAreasCount, assessmentsCount] = await Promise.all([
      tx.areaOfInterest.count({ where: { categoryId: id } }),
      tx.assessment.count({ where: { categoryId: id } }),
    ]);

    if (childAreasCount > 0 || assessmentsCount > 0) {
      throw new AdminApiError(
        "Cannot delete category because it still has areas (including archived) or assessments. Archive it instead.",
        400
      );
    }

    await tx.category.delete({ where: { id } });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "CATEGORY_DELETE",
      entityType: "CATEGORY",
      entityId: id,
      before: existing,
      after: null,
    });
  });

  revalidateCatalog();
  return { deleted: true, id };
}

export async function moveCategory(
  admin: AdminUser,
  id: string,
  input: { direction: "up" | "down"; expectedUpdatedAt: string | null },
  db: PrismaClient = prisma
): Promise<AdminCategoryDTO> {
  assertCan(can(admin.role, "edit_any"));

  await db.$transaction(async (tx) => {
    const target = await tx.category.findUnique({ where: { id } });
    if (!target) {
      throw new AdminApiError("Category not found", 404);
    }

    const latestDto = await buildCategoryDto(tx, id);
    checkOptimisticLock(
      input.expectedUpdatedAt,
      target.updated_at,
      latestDto,
      "category"
    );

    const siblings = await tx.category.findMany({
      orderBy: [{ displayOrder: "asc" }, { id: "asc" }],
    });

    const idx = siblings.findIndex((s) => s.id === id);
    const swapIdx = input.direction === "up" ? idx - 1 : idx + 1;
    if (idx === -1 || swapIdx < 0 || swapIdx >= siblings.length) {
      return;
    }

    const reordered = [...siblings];
    const [movedItem] = reordered.splice(idx, 1);
    reordered.splice(swapIdx, 0, movedItem);

    const now = new Date();
    for (let i = 0; i < reordered.length; i++) {
      const row = reordered[i];
      if (row.displayOrder !== i || row.id === id || row.id === siblings[swapIdx].id) {
        const updated = await tx.category.update({
          where: { id: row.id },
          data: {
            displayOrder: i,
            updated_by: admin.userId,
            updated_at: now,
          },
        });
        if (row.id === id) {
          await writeAudit(tx, {
            adminUserId: admin.userId,
            action: "CATEGORY_MOVE",
            entityType: "CATEGORY",
            entityId: row.id,
            before: { displayOrder: row.displayOrder },
            after: { displayOrder: updated.displayOrder, direction: input.direction },
          });
        }
      }
    }
  });

  revalidateCatalog(["catalog:categories"]);
  return buildCategoryDto(db, id);
}

export async function createArea(
  admin: AdminUser,
  input: {
    categoryId: string;
    name: string;
    slug?: string;
    description?: string | null;
    displayOrder?: number;
  },
  db: PrismaClient = prisma
): Promise<AdminAreaDTO> {
  assertCan(can(admin.role, "create"));

  const cleanName = normalizeCatalogName(input.name);
  const cleanDescription = normalizeCatalogDescription(input.description);

  let createdId: string | null = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      createdId = await db.$transaction(async (tx) => {
        const category = await tx.category.findUnique({
          where: { id: input.categoryId },
        });
        if (!category) {
          throw new AdminApiError("Parent category not found", 404);
        }

        await assertUniqueAreaName(tx, category.id, cleanName);

        const maxRow = await tx.areaOfInterest.aggregate({
          where: { categoryId: category.id },
          _max: { displayOrder: true },
        });
        const nextOrder = clampDisplayOrder(
          input.displayOrder ?? (maxRow._max.displayOrder ?? -1) + 1
        );

        const { slug, id } = await resolveUniqueSlugAndId(
          tx,
          "areaOfInterest",
          input.slug || cleanName,
          "area"
        );

        const now = new Date();
        const created = await tx.areaOfInterest.create({
          data: {
            id,
            categoryId: category.id,
            name: cleanName,
            slug,
            assessmentClassification: getDerivedClassification(category.kind),
            description: cleanDescription,
            displayOrder: nextOrder,
            publish_status: "DRAFT",
            active: true,
            created_by: admin.userId,
            updated_by: admin.userId,
            updated_at: now,
          },
        });

        await writeAudit(tx, {
          adminUserId: admin.userId,
          action: "AREA_CREATE",
          entityType: "AREA",
          entityId: created.id,
          before: null,
          after: created,
        });

        return created.id;
      });
      break;
    } catch (err) {
      if (isPrismaUniqueError(err) && attempt < 2) {
        continue;
      }
      if (isPrismaUniqueError(err)) {
        throw new AdminApiError(
          "An area with this slug or name already exists.",
          409
        );
      }
      throw err;
    }
  }

  revalidateCatalog();
  return buildAreaDto(db, createdId!);
}

export async function updateArea(
  admin: AdminUser,
  id: string,
  input: {
    name?: string;
    slug?: string;
    description?: string | null;
    displayOrder?: number;
    expectedUpdatedAt: string | null;
  },
  db: PrismaClient = prisma
): Promise<AdminAreaDTO> {
  const cleanName =
    input.name !== undefined ? normalizeCatalogName(input.name) : undefined;
  const cleanDescription =
    input.description !== undefined
      ? normalizeCatalogDescription(input.description)
      : undefined;

  await db.$transaction(async (tx) => {
    const existing = await tx.areaOfInterest.findUnique({
      where: { id },
      include: { category: { select: { kind: true } } },
    });
    if (!existing) {
      throw new AdminApiError("Area not found", 404);
    }

    const canUpdate =
      can(admin.role, "edit_any") ||
      can(admin.role, "edit_own_draft", {
        createdBy: existing.created_by,
        publishStatus: existing.publish_status,
        adminUserId: admin.userId,
      });
    assertCan(canUpdate);

    const latestDto = await buildAreaDto(tx, id);
    checkOptimisticLock(
      input.expectedUpdatedAt,
      existing.updated_at,
      latestDto,
      "area"
    );

    let nextSlug = existing.slug;
    if (input.slug && input.slug !== existing.slug) {
      if (existing.published_at !== null) {
        throw new AdminApiError(
          "Slug cannot be changed after an area has been published.",
          400
        );
      }
      const resolved = await resolveUniqueSlugAndId(
        tx,
        "areaOfInterest",
        input.slug,
        "area",
        id
      );
      nextSlug = resolved.slug;
    }

    if (cleanName && cleanName !== existing.name) {
      await assertUniqueAreaName(tx, existing.categoryId, cleanName, id);
    }

    const updated = await tx.areaOfInterest.update({
      where: { id },
      data: {
        name: cleanName ?? existing.name,
        slug: nextSlug,
        assessmentClassification: getDerivedClassification(existing.category.kind),
        description:
          cleanDescription !== undefined ? cleanDescription : existing.description,
        displayOrder:
          input.displayOrder !== undefined
            ? clampDisplayOrder(input.displayOrder)
            : existing.displayOrder,
        updated_by: admin.userId,
        updated_at: new Date(),
      },
    });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "AREA_UPDATE",
      entityType: "AREA",
      entityId: id,
      before: existing,
      after: updated,
    });
  });

  revalidateCatalog();
  return buildAreaDto(db, id);
}

export async function changeAreaStatus(
  admin: AdminUser,
  id: string,
  input: {
    action: "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE";
    expectedUpdatedAt: string | null;
    confirmName?: string;
  },
  db: PrismaClient = prisma
): Promise<AdminAreaDTO> {
  if (input.action === "PUBLISH") {
    assertCan(can(admin.role, "publish"));
  } else if (input.action === "UNPUBLISH") {
    assertCan(can(admin.role, "unpublish"));
  } else {
    assertCan(can(admin.role, "archive"));
  }

  await db.$transaction(async (tx) => {
    const existing = await tx.areaOfInterest.findUnique({
      where: { id },
      include: { category: true },
    });
    if (!existing) {
      throw new AdminApiError("Area not found", 404);
    }

    const latestDto = await buildAreaDto(tx, id);
    checkOptimisticLock(
      input.expectedUpdatedAt,
      existing.updated_at,
      latestDto,
      "area"
    );

    const impact = await getAreaImpactInternal(tx, id, existing.name);
    if (
      (input.action === "UNPUBLISH" || input.action === "ARCHIVE") &&
      impact.requiresConfirmName
    ) {
      if ((input.confirmName ?? "").trim() !== existing.name) {
        throw new AdminApiError(
          `Confirmation name does not match "${existing.name}".`,
          400
        );
      }
    }

    const now = new Date();
    let data: Prisma.AreaOfInterestUpdateInput;

    switch (input.action) {
      case "PUBLISH":
        if (!existing.active) {
          throw new AdminApiError(
            "Archived areas must be restored before publishing.",
            400
          );
        }
        if (!existing.category.active || existing.category.publish_status !== "LIVE") {
          throw new AdminApiError(
            `Cannot publish "${existing.name}" because its parent category "${existing.category.name}" is not Live.`,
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
          throw new AdminApiError("Archived area cannot be unpublished.", 400);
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
        if (!existing.category.active) {
          throw new AdminApiError(
            `Cannot restore "${existing.name}" while its parent category "${existing.category.name}" is archived.`,
            400
          );
        }
        data = {
          active: true,
          publish_status: "DRAFT",
          archived_at: null,
          updated_by: admin.userId,
          updated_at: now,
        };
        break;
    }

    const updated = await tx.areaOfInterest.update({
      where: { id },
      data,
    });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: `AREA_${input.action}`,
      entityType: "AREA",
      entityId: id,
      before: existing,
      after: updated,
    });
  });

  revalidateCatalog();
  return buildAreaDto(db, id);
}

export async function deleteArea(
  admin: AdminUser,
  id: string,
  db: PrismaClient = prisma
): Promise<{ deleted: true; id: string }> {
  assertCan(can(admin.role, "archive"));

  await db.$transaction(async (tx) => {
    const existing = await tx.areaOfInterest.findUnique({ where: { id } });
    if (!existing) {
      throw new AdminApiError("Area not found", 404);
    }

    const [
      jobTitlesCount,
      skillsCount,
      questionAreasCount,
      legacyQuestionsCount,
      libraryJdsCount,
      assessmentsCount,
    ] = await Promise.all([
      tx.jobTitle.count({ where: { areaOfInterestId: id } }),
      tx.skill.count({ where: { areaOfInterestId: id } }),
      tx.question_areas.count({ where: { area_of_interest_id: id } }),
      tx.question.count({ where: { areaOfInterestId: id } }),
      tx.jobDescription.count({
        where: {
          createdByUserId: null,
          jobTitle: { areaOfInterestId: id },
        },
      }),
      tx.assessment.count({ where: { areaOfInterestId: id } }),
    ]);

    if (
      jobTitlesCount > 0 ||
      skillsCount > 0 ||
      questionAreasCount > 0 ||
      legacyQuestionsCount > 0 ||
      libraryJdsCount > 0 ||
      assessmentsCount > 0
    ) {
      throw new AdminApiError(
        "Cannot delete area because it still has job titles, skills, questions, library job descriptions, or assessments. Archive it instead.",
        400
      );
    }

    await tx.areaOfInterest.delete({ where: { id } });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "AREA_DELETE",
      entityType: "AREA",
      entityId: id,
      before: existing,
      after: null,
    });
  });

  revalidateCatalog();
  return { deleted: true, id };
}

export async function moveArea(
  admin: AdminUser,
  id: string,
  input: { direction: "up" | "down"; expectedUpdatedAt: string | null },
  db: PrismaClient = prisma
): Promise<AdminAreaDTO> {
  assertCan(can(admin.role, "edit_any"));

  await db.$transaction(async (tx) => {
    const target = await tx.areaOfInterest.findUnique({ where: { id } });
    if (!target) {
      throw new AdminApiError("Area not found", 404);
    }

    const latestDto = await buildAreaDto(tx, id);
    checkOptimisticLock(
      input.expectedUpdatedAt,
      target.updated_at,
      latestDto,
      "area"
    );

    const siblings = await tx.areaOfInterest.findMany({
      where: { categoryId: target.categoryId },
      orderBy: [{ displayOrder: "asc" }, { id: "asc" }],
    });

    const idx = siblings.findIndex((s) => s.id === id);
    const swapIdx = input.direction === "up" ? idx - 1 : idx + 1;
    if (idx === -1 || swapIdx < 0 || swapIdx >= siblings.length) {
      return;
    }

    const reordered = [...siblings];
    const [movedItem] = reordered.splice(idx, 1);
    reordered.splice(swapIdx, 0, movedItem);

    const now = new Date();
    for (let i = 0; i < reordered.length; i++) {
      const row = reordered[i];
      if (row.displayOrder !== i || row.id === id || row.id === siblings[swapIdx].id) {
        const updated = await tx.areaOfInterest.update({
          where: { id: row.id },
          data: {
            displayOrder: i,
            updated_by: admin.userId,
            updated_at: now,
          },
        });
        if (row.id === id) {
          await writeAudit(tx, {
            adminUserId: admin.userId,
            action: "AREA_MOVE",
            entityType: "AREA",
            entityId: row.id,
            before: { displayOrder: row.displayOrder },
            after: { displayOrder: updated.displayOrder, direction: input.direction },
          });
        }
      }
    }
  });

  revalidateCatalog();
  return buildAreaDto(db, id);
}
