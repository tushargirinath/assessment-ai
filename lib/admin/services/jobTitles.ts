import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AdminUser } from "@/lib/admin/auth";
import { can } from "@/lib/admin/permissions";
import { writeAudit } from "@/lib/admin/audit";
import { AdminApiError } from "@/lib/admin/api";
import { revalidateCatalog } from "@/lib/catalog/cache";
import {
  isVisible,
  liveCodingQuestion,
  liveMcqQuestion,
  liveSkill,
} from "@/lib/catalog/visibility";
import {
  isPrismaUniqueError,
  normalizeCatalogDescription,
  normalizeCatalogName,
  resolveUniqueSlugAndId,
} from "@/lib/admin/slug";
import { getFlowLabel } from "@/lib/labels";
import { ListJobTitlesQuerySchema } from "@/lib/admin/validations/jobTitles";
import type {
  AdminJobTitleAuditEntryDTO,
  AdminJobTitleDTO,
  AdminJobTitleDetailDTO,
  AdminJobTitleImpactDTO,
  AdminJobTitleListResult,
  AdminJobTitleReadinessDTO,
  AdminJobTitleReadinessIssueDTO,
  AdminPublishStatus,
  JobTitleAssessmentFlow,
} from "@/lib/admin/dto/jobTitles";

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

function parseFlow(raw: string | null | undefined): JobTitleAssessmentFlow {
  if (raw === "BASIC_SKILLS_MCQ" || raw === "CODING") {
    return raw;
  }
  return "BASIC_MCQ";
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
  latest: unknown
) {
  const actualIso = actualUpdatedAt ? actualUpdatedAt.toISOString() : null;
  if (expectedUpdatedAt !== actualIso) {
    throw new AdminApiError(
      "This job title was modified by another admin. Please reload and try again.",
      409,
      { latest }
    );
  }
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

type JobTitleWithParent = {
  id: string;
  areaOfInterestId: string;
  name: string;
  slug: string;
  assessmentFlow: string;
  description: string | null;
  supportsCodingMode: boolean;
  active: boolean;
  publish_status: string;
  created_by: string | null;
  updated_by: string | null;
  updated_at: Date | null;
  published_at: Date | null;
  published_by: string | null;
  archived_at: Date | null;
  areaOfInterest: {
    id: string;
    name: string;
    slug: string;
    publish_status: string;
    active: boolean;
    category: {
      id: string;
      name: string;
      slug: string;
      publish_status: string;
      active: boolean;
    };
  };
};

async function mapJobTitleDtos(
  db: AnyDb,
  rows: JobTitleWithParent[],
  userLabels: Map<string, string>
): Promise<AdminJobTitleDTO[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);

  const [skillCounts, libJdCounts, qLinkCounts, cqLinkCounts] = await Promise.all([
    db.jobTitleSkill.groupBy({
      by: ["jobTitleId"],
      where: { jobTitleId: { in: ids } },
      _count: { _all: true },
    }),
    db.jobDescription.groupBy({
      by: ["jobTitleId"],
      where: { jobTitleId: { in: ids }, createdByUserId: null },
      _count: { _all: true },
    }),
    db.question_job_titles.groupBy({
      by: ["job_title_id"],
      where: { job_title_id: { in: ids } },
      _count: { _all: true },
    }),
    db.coding_question_job_titles.groupBy({
      by: ["job_title_id"],
      where: { job_title_id: { in: ids } },
      _count: { _all: true },
    }),
  ]);

  const toMap = (
    items: Array<{ _count: { _all: number } } & Record<string, unknown>>,
    key: string
  ) => {
    const m = new Map<string, number>();
    for (const item of items) {
      const k = item[key];
      if (typeof k === "string") m.set(k, item._count._all);
    }
    return m;
  };

  const skillMap = toMap(skillCounts, "jobTitleId");
  const jdMap = toMap(libJdCounts, "jobTitleId");
  const qMap = toMap(qLinkCounts, "job_title_id");
  const cqMap = toMap(cqLinkCounts, "job_title_id");

  return rows.map((row) => {
    const flow = parseFlow(row.assessmentFlow);
    return {
      id: row.id,
      areaOfInterestId: row.areaOfInterestId,
      areaName: row.areaOfInterest.name,
      areaSlug: row.areaOfInterest.slug,
      areaPublishStatus: parsePublishStatus(row.areaOfInterest.publish_status),
      areaActive: row.areaOfInterest.active,
      categoryId: row.areaOfInterest.category.id,
      categoryName: row.areaOfInterest.category.name,
      categorySlug: row.areaOfInterest.category.slug,
      categoryPublishStatus: parsePublishStatus(
        row.areaOfInterest.category.publish_status
      ),
      categoryActive: row.areaOfInterest.category.active,
      name: row.name,
      slug: row.slug,
      assessmentFlow: flow,
      assessmentFlowLabel: getFlowLabel(flow),
      description: row.description,
      supportsCodingMode: row.supportsCodingMode,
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
      skillsCount: skillMap.get(row.id) ?? 0,
      libraryJdsCount: jdMap.get(row.id) ?? 0,
      questionCoverageCount:
        (qMap.get(row.id) ?? 0) + (cqMap.get(row.id) ?? 0),
    };
  });
}

async function buildJobTitleDto(
  db: AnyDb,
  id: string
): Promise<AdminJobTitleDTO> {
  const row = await db.jobTitle.findUnique({
    where: { id },
    include: {
      areaOfInterest: {
        include: {
          category: true,
        },
      },
    },
  });
  if (!row) {
    throw new AdminApiError("Job title not found", 404);
  }
  const labels = await resolveUserLabels(db, [row.created_by, row.updated_by]);
  const [dto] = await mapJobTitleDtos(db, [row], labels);
  return dto;
}

async function computeReadiness(
  db: AnyDb,
  row: JobTitleWithParent,
  flowOverride?: JobTitleAssessmentFlow
): Promise<AdminJobTitleReadinessDTO> {
  const flow = flowOverride ?? parseFlow(row.assessmentFlow);
  const issues: AdminJobTitleReadinessIssueDTO[] = [];

  if (
    !row.areaOfInterest.active ||
    row.areaOfInterest.publish_status !== "LIVE" ||
    !row.areaOfInterest.category.active ||
    row.areaOfInterest.category.publish_status !== "LIVE"
  ) {
    issues.push({
      code: "PARENT_NOT_LIVE",
      severity: "BLOCKER",
      message: `Parent area "${row.areaOfInterest.name}" and its category "${row.areaOfInterest.category.name}" must be Live before publishing.`,
    });
  }

  const [
    totalSkillsCount,
    liveSkillsCount,
    liveLibraryJdsCount,
    mcqGrouped,
    codingCount,
    activeAssessmentsCount,
  ] = await Promise.all([
    db.jobTitleSkill.count({ where: { jobTitleId: row.id } }),
    db.jobTitleSkill.count({
      where: { jobTitleId: row.id, skill: { is: liveSkill } },
    }),
    db.jobDescription.count({
      where: { jobTitleId: row.id, createdByUserId: null, ...isVisible },
    }),
    db.question.groupBy({
      by: ["difficulty"],
      where: {
        ...liveMcqQuestion,
        questionSkills: {
          some: {
            skill: {
              is: {
                ...liveSkill,
                jobTitleSkills: { some: { jobTitleId: row.id } },
              },
            },
          },
        },
      },
      _count: { _all: true },
    }),
    db.codingQuestion.count({
      where: {
        ...liveCodingQuestion,
        OR: [
          { coding_question_job_titles: { some: { job_title_id: row.id } } },
          {
            codingQuestionSkills: {
              some: {
                skill: {
                  is: {
                    ...liveSkill,
                    jobTitleSkills: { some: { jobTitleId: row.id } },
                  },
                },
              },
            },
          },
        ],
      },
    }),
    db.assessment.count({
      where: {
        jobTitleId: row.id,
        status: { in: ACTIVE_ASSESSMENT_STATUSES },
      },
    }),
  ]);

  let easy = 0;
  let medium = 0;
  let hard = 0;
  for (const g of mcqGrouped) {
    const diff = g.difficulty.toUpperCase();
    if (diff === "EASY") easy += g._count._all;
    else if (diff === "MEDIUM") medium += g._count._all;
    else if (diff === "HARD") hard += g._count._all;
  }
  const mcqTotal = easy + medium + hard;

  if (totalSkillsCount === 0) {
    issues.push({
      code: "NO_SKILLS",
      severity: "WARNING",
      message:
        "No skills assigned to this job title. Candidates will rely on AI-generated or manually selected skills.",
    });
  } else if (
    (flow === "BASIC_SKILLS_MCQ" || flow === "CODING") &&
    liveSkillsCount < 3
  ) {
    issues.push({
      code: "FEW_SKILLS",
      severity: "WARNING",
      message: `Only ${liveSkillsCount} live skill(s) assigned. ${getFlowLabel(
        flow
      )} works best with at least 3 live skills.`,
    });
  }

  if (liveLibraryJdsCount === 0) {
    issues.push({
      code: "NO_LIBRARY_JD",
      severity: "WARNING",
      message:
        "No live library job description exists for this title yet. Candidates will need to paste or generate a JD.",
    });
  }

  if (mcqTotal === 0) {
    issues.push({
      code: "NO_LIVE_MCQS",
      severity: "WARNING",
      message:
        "No live MCQ questions are reachable through this title's skills yet. Candidates will rely on AI-generated questions.",
    });
  }

  if (flow === "CODING" && codingCount === 0) {
    issues.push({
      code: "NO_LIVE_CODING",
      severity: "WARNING",
      message:
        "No live coding questions are reachable for this title yet. Candidates will rely on AI-generated coding tasks or fallback questions.",
    });
  }

  return {
    flow,
    canPublish: !issues.some((i) => i.severity === "BLOCKER"),
    issues,
    mcqByDifficulty: {
      EASY: easy,
      MEDIUM: medium,
      HARD: hard,
      total: mcqTotal,
    },
    codingCount,
    activeAssessmentsCount,
  };
}

async function computeImpact(
  db: AnyDb,
  row: { id: string; name: string; publish_status: string; active: boolean }
): Promise<AdminJobTitleImpactDTO> {
  const [
    libraryJdsCount,
    candidateJdsCount,
    skillsCount,
    questionLinksCount,
    codingQuestionLinksCount,
    activeAssessmentsCount,
    completedAssessmentsCount,
  ] = await Promise.all([
    db.jobDescription.count({
      where: { jobTitleId: row.id, createdByUserId: null },
    }),
    db.jobDescription.count({
      where: { jobTitleId: row.id, createdByUserId: { not: null } },
    }),
    db.jobTitleSkill.count({ where: { jobTitleId: row.id } }),
    db.question_job_titles.count({ where: { job_title_id: row.id } }),
    db.coding_question_job_titles.count({ where: { job_title_id: row.id } }),
    db.assessment.count({
      where: {
        jobTitleId: row.id,
        status: { in: ACTIVE_ASSESSMENT_STATUSES },
      },
    }),
    db.assessment.count({
      where: { jobTitleId: row.id, status: "COMPLETED" },
    }),
  ]);

  return {
    libraryJdsCount,
    candidateJdsCount,
    skillsCount,
    questionLinksCount,
    codingQuestionLinksCount,
    activeAssessmentsCount,
    completedAssessmentsCount,
    requiresConfirmName: row.active && row.publish_status === "LIVE",
    itemName: row.name,
  };
}

async function loadJobTitleAudit(
  db: AnyDb,
  entityId: string
): Promise<AdminJobTitleAuditEntryDTO[]> {
  const rows = await db.admin_audit_log.findMany({
    where: { entity_type: "JOB_TITLE", entity_id: entityId },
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

export async function listJobTitles(
  admin: AdminUser,
  rawFilters: Record<string, unknown> = {},
  db: AnyDb = prisma
): Promise<AdminJobTitleListResult> {
  assertCan(can(admin.role, "view"));

  const parsed = ListJobTitlesQuerySchema.safeParse(rawFilters);
  if (!parsed.success) {
    throw new AdminApiError(
      parsed.error.issues[0]?.message || "Invalid query parameters",
      400
    );
  }
  const filters = parsed.data;

  if (filters.areaId) {
    const area = await db.areaOfInterest.findUnique({
      where: { id: filters.areaId },
      select: { id: true, assessmentClassification: true },
    });
    if (!area || area.assessmentClassification !== "ROLE_BASED") {
      throw new AdminApiError("Invalid role-based area selected", 400);
    }
  }

  const where: Prisma.JobTitleWhereInput = {
    ...(filters.includeArchived ? {} : { active: true }),
    ...(filters.areaId ? { areaOfInterestId: filters.areaId } : {}),
    ...(filters.categoryId
      ? { areaOfInterest: { categoryId: filters.categoryId } }
      : {}),
    ...(filters.status ? { publish_status: filters.status } : {}),
    ...(filters.assessmentFlow
      ? { assessmentFlow: filters.assessmentFlow }
      : {}),
    ...(filters.mine
      ? { publish_status: "DRAFT", created_by: admin.userId }
      : {}),
    ...(filters.search
      ? {
          OR: [
            { name: { contains: filters.search, mode: "insensitive" } },
            { slug: { contains: filters.search, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const skip = (filters.page - 1) * filters.pageSize;

  const [total, rows] = await Promise.all([
    db.jobTitle.count({ where }),
    db.jobTitle.findMany({
      where,
      orderBy: [{ name: "asc" }, { id: "asc" }],
      skip,
      take: filters.pageSize,
      include: {
        areaOfInterest: {
          include: {
            category: true,
          },
        },
      },
    }),
  ]);

  const userIds: Array<string | null> = [];
  for (const r of rows) {
    userIds.push(r.created_by, r.updated_by);
  }
  const labels = await resolveUserLabels(db, userIds);
  const items = await mapJobTitleDtos(db, rows, labels);

  return {
    items,
    total,
    page: filters.page,
    pageSize: filters.pageSize,
    totalPages: Math.max(1, Math.ceil(total / filters.pageSize)),
  };
}

export async function getJobTitleDetail(
  admin: AdminUser,
  id: string,
  db: AnyDb = prisma
): Promise<AdminJobTitleDetailDTO> {
  assertCan(can(admin.role, "view"));
  const row = await db.jobTitle.findUnique({
    where: { id },
    include: {
      areaOfInterest: {
        include: {
          category: true,
        },
      },
    },
  });
  if (!row) {
    throw new AdminApiError("Job title not found", 404);
  }

  const labels = await resolveUserLabels(db, [row.created_by, row.updated_by]);
  const [dtos, readiness, impact, audit] = await Promise.all([
    mapJobTitleDtos(db, [row], labels),
    computeReadiness(db, row),
    computeImpact(db, row),
    can(admin.role, "view_audit")
      ? loadJobTitleAudit(db, id)
      : Promise.resolve([]),
  ]);

  return {
    jobTitle: dtos[0],
    readiness,
    impact,
    audit,
  };
}

export async function getJobTitleImpact(
  admin: AdminUser,
  id: string,
  db: AnyDb = prisma
): Promise<AdminJobTitleImpactDTO> {
  assertCan(can(admin.role, "view"));
  const row = await db.jobTitle.findUnique({
    where: { id },
    select: { id: true, name: true, publish_status: true, active: true },
  });
  if (!row) {
    throw new AdminApiError("Job title not found", 404);
  }
  return computeImpact(db, row);
}

export async function getJobTitleReadiness(
  admin: AdminUser,
  id: string,
  flowOverride?: JobTitleAssessmentFlow,
  db: AnyDb = prisma
): Promise<AdminJobTitleReadinessDTO> {
  assertCan(can(admin.role, "view"));
  const row = await db.jobTitle.findUnique({
    where: { id },
    include: {
      areaOfInterest: {
        include: { category: true },
      },
    },
  });
  if (!row) {
    throw new AdminApiError("Job title not found", 404);
  }
  return computeReadiness(db, row, flowOverride);
}

async function assertUniqueJobTitleName(
  tx: TxClient,
  areaOfInterestId: string,
  name: string,
  excludeId?: string
) {
  const existing = await tx.jobTitle.findFirst({
    where: {
      areaOfInterestId,
      name: { equals: name, mode: "insensitive" },
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true, active: true, name: true },
  });
  if (existing) {
    if (!existing.active) {
      throw new AdminApiError(
        `A job title named "${existing.name}" exists in archive in this area. Restore the archived job title instead.`,
        409
      );
    }
    throw new AdminApiError(
      `A job title named "${existing.name}" already exists in this area.`,
      409
    );
  }
}

export async function createJobTitle(
  admin: AdminUser,
  input: {
    areaOfInterestId: string;
    name: string;
    slug?: string;
    description?: string | null;
    assessmentFlow: JobTitleAssessmentFlow;
  },
  db: AnyDb = prisma
): Promise<AdminJobTitleDTO> {
  assertCan(can(admin.role, "create"));

  const cleanName = normalizeCatalogName(input.name);
  const cleanDescription = normalizeCatalogDescription(input.description);

  let createdId: string | null = null;
  let shouldRevalidate = false;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const txOut = await runInTx(db, async (tx) => {
        const area = await tx.areaOfInterest.findUnique({
          where: { id: input.areaOfInterestId },
          include: { category: true },
        });
        if (!area) {
          throw new AdminApiError("Parent area not found", 404);
        }
        if (!area.active) {
          throw new AdminApiError(
            "Cannot create a job title under an archived area.",
            400
          );
        }
        if (
          area.assessmentClassification !== "ROLE_BASED" ||
          area.category.kind !== "JOB_TRACK"
        ) {
          throw new AdminApiError(
            "Job titles can only be added to role-based areas under a Job track category.",
            400
          );
        }

        await assertUniqueJobTitleName(tx, area.id, cleanName);

        const { slug, id } = await resolveUniqueSlugAndId(
          tx,
          "jobTitle",
          input.slug || cleanName,
          "job"
        );

        const now = new Date();
        const created = await tx.jobTitle.create({
          data: {
            id,
            areaOfInterestId: area.id,
            name: cleanName,
            slug,
            assessmentFlow: input.assessmentFlow,
            supportsCodingMode: input.assessmentFlow === "CODING",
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
          action: "JOB_TITLE_CREATE",
          entityType: "JOB_TITLE",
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
          "A job title with this slug or name already exists.",
          409
        );
      }
      throw err;
    }
  }

  if (shouldRevalidate) {
    revalidateCatalog(["catalog:areas", "catalog:job-titles"]);
  }
  return buildJobTitleDto(db, createdId!);
}

export async function updateJobTitle(
  admin: AdminUser,
  id: string,
  input: {
    name?: string;
    slug?: string;
    description?: string | null;
    assessmentFlow?: JobTitleAssessmentFlow;
    expectedUpdatedAt: string | null;
  },
  db: AnyDb = prisma
): Promise<AdminJobTitleDTO> {
  const cleanName =
    input.name !== undefined ? normalizeCatalogName(input.name) : undefined;
  const cleanDescription =
    input.description !== undefined
      ? normalizeCatalogDescription(input.description)
      : undefined;

  const { committed } = await runInTx(db, async (tx) => {
    const existing = await tx.jobTitle.findUnique({ where: { id } });
    if (!existing) {
      throw new AdminApiError("Job title not found", 404);
    }

    const canUpdate =
      can(admin.role, "edit_any") ||
      can(admin.role, "edit_own_draft", {
        createdBy: existing.created_by,
        publishStatus: existing.publish_status,
        adminUserId: admin.userId,
      });
    assertCan(canUpdate);

    if (
      input.assessmentFlow !== undefined &&
      input.assessmentFlow !== existing.assessmentFlow &&
      existing.publish_status === "LIVE"
    ) {
      assertCan(
        can(admin.role, "edit_any"),
        "Only full admins can change the assessment type of a Live job title."
      );
    }

    const latestDto = await buildJobTitleDto(tx, id);
    checkOptimisticLock(input.expectedUpdatedAt, existing.updated_at, latestDto);

    let nextSlug = existing.slug;
    if (input.slug && input.slug !== existing.slug) {
      if (existing.published_at !== null) {
        throw new AdminApiError(
          "Slug cannot be changed after a job title has been published.",
          400
        );
      }
      const resolved = await resolveUniqueSlugAndId(
        tx,
        "jobTitle",
        input.slug,
        "job",
        id
      );
      nextSlug = resolved.slug;
    }

    if (cleanName && cleanName !== existing.name) {
      await assertUniqueJobTitleName(tx, existing.areaOfInterestId, cleanName, id);
    }

    const nextFlow = input.assessmentFlow ?? parseFlow(existing.assessmentFlow);
    const nextSupportsCoding = nextFlow === "CODING";

    const updated = await tx.jobTitle.update({
      where: { id },
      data: {
        name: cleanName ?? existing.name,
        slug: nextSlug,
        description:
          cleanDescription !== undefined ? cleanDescription : existing.description,
        assessmentFlow: nextFlow,
        supportsCodingMode: nextSupportsCoding,
        updated_by: admin.userId,
        updated_at: new Date(),
      },
    });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "JOB_TITLE_UPDATE",
      entityType: "JOB_TITLE",
      entityId: id,
      before: existing,
      after: updated,
    });
  });

  if (committed) {
    revalidateCatalog();
  }
  return buildJobTitleDto(db, id);
}

export async function changeJobTitleStatus(
  admin: AdminUser,
  id: string,
  input: {
    action: "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE";
    expectedUpdatedAt: string | null;
    confirmName?: string;
  },
  db: AnyDb = prisma
): Promise<AdminJobTitleDTO> {
  if (input.action === "PUBLISH") {
    assertCan(can(admin.role, "publish"));
  } else if (input.action === "UNPUBLISH") {
    assertCan(can(admin.role, "unpublish"));
  } else {
    assertCan(can(admin.role, "archive"));
  }

  const { committed } = await runInTx(db, async (tx) => {
    const existing = await tx.jobTitle.findUnique({
      where: { id },
      include: {
        areaOfInterest: {
          include: { category: true },
        },
      },
    });
    if (!existing) {
      throw new AdminApiError("Job title not found", 404);
    }

    const latestDto = await buildJobTitleDto(tx, id);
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
    let data: Prisma.JobTitleUpdateInput;

    switch (input.action) {
      case "PUBLISH":
        if (!existing.active) {
          throw new AdminApiError(
            "Archived job titles must be restored before publishing.",
            400
          );
        }
        if (
          !existing.areaOfInterest.active ||
          existing.areaOfInterest.publish_status !== "LIVE" ||
          !existing.areaOfInterest.category.active ||
          existing.areaOfInterest.category.publish_status !== "LIVE"
        ) {
          throw new AdminApiError(
            `Cannot publish "${existing.name}" because its parent area "${existing.areaOfInterest.name}" (or category "${existing.areaOfInterest.category.name}") is not Live.`,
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
          throw new AdminApiError("Archived job title cannot be unpublished.", 400);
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
        if (!existing.areaOfInterest.active) {
          throw new AdminApiError(
            `Cannot restore "${existing.name}" because its parent area "${existing.areaOfInterest.name}" is archived. Restore "${existing.areaOfInterest.name}" first.`,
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

    const updated = await tx.jobTitle.update({
      where: { id },
      data,
    });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: `JOB_TITLE_${input.action}`,
      entityType: "JOB_TITLE",
      entityId: id,
      before: existing,
      after: updated,
    });
  });

  if (committed) {
    revalidateCatalog();
  }
  return buildJobTitleDto(db, id);
}

export async function deleteJobTitle(
  admin: AdminUser,
  id: string,
  db: AnyDb = prisma
): Promise<{ deleted: true; id: string }> {
  const { committed } = await runInTx(db, async (tx) => {
    const existing = await tx.jobTitle.findUnique({ where: { id } });
    if (!existing) {
      throw new AdminApiError("Job title not found", 404);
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
        "Only never-published draft job titles can be deleted. Archive this item instead.",
        400
      );
    }

    const [
      jdsCount,
      skillsCount,
      qLinksCount,
      cqLinksCount,
      legacyQuestionsCount,
      assessmentsCount,
    ] = await Promise.all([
      tx.jobDescription.count({ where: { jobTitleId: id } }),
      tx.jobTitleSkill.count({ where: { jobTitleId: id } }),
      tx.question_job_titles.count({ where: { job_title_id: id } }),
      tx.coding_question_job_titles.count({ where: { job_title_id: id } }),
      tx.question.count({ where: { jobTitleId: id } }),
      tx.assessment.count({ where: { jobTitleId: id } }),
    ]);

    if (
      jdsCount > 0 ||
      skillsCount > 0 ||
      qLinksCount > 0 ||
      cqLinksCount > 0 ||
      legacyQuestionsCount > 0 ||
      assessmentsCount > 0
    ) {
      throw new AdminApiError(
        "Cannot delete job title because it has job descriptions, skills, question links, or assessments. Archive it instead.",
        400
      );
    }

    await tx.jobTitle.delete({ where: { id } });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "JOB_TITLE_DELETE",
      entityType: "JOB_TITLE",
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
