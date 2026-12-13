import { Prisma, PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import type { AdminUser } from "@/lib/admin/auth";
import { can } from "@/lib/admin/permissions";
import { writeAudit } from "@/lib/admin/audit";
import { AdminApiError } from "@/lib/admin/api";
import { revalidateCatalog } from "@/lib/catalog/cache";
import {
  ADMIN_JD_ORIGIN_LABELS,
  EXPERIENCE_BAND_LABELS,
} from "@/lib/labels";
import {
  AdminAiCallError,
  adminGenerateJd,
} from "@/lib/ai-client";
import {
  enforceAdminAiBudgetAndRateLimit,
  getAdminAiBudgetStatus,
  reconcileAdminAiUsage,
} from "@/lib/admin/aiBudget";
import {
  bandToExperienceLevel,
  normalizeJdContent,
  normalizeJdTitle,
  sanitizeUntrustedJdText,
} from "@/lib/admin/validations/jobDescriptions";
import type {
  AdminJdAuditEntryDTO,
  AdminJdOrigin,
  AdminJdReadinessDTO,
  AdminJdReadinessIssueDTO,
  AdminJobDescriptionDTO,
  AdminJobDescriptionDetailDTO,
  AdminJobDescriptionListGroup,
  AdminPublishStatus,
  ExperienceBand,
  ExperienceLevel,
} from "@/lib/admin/dto/jobDescriptions";

type TxClient = Prisma.TransactionClient;
type AnyDb = PrismaClient | TxClient;

const BANDS: ExperienceBand[] = ["0-2", "2-5", "5+"];

function assertCan(
  allowed: boolean,
  message = "You do not have permission to perform this action"
) {
  if (!allowed) {
    throw new AdminApiError(message, 403);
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

function parseBand(
  band: string | null | undefined,
  level?: string | null
): ExperienceBand {
  if (band === "0-2" || band === "2-5" || band === "5+") return band;
  if (level === "JUNIOR") return "0-2";
  if (level === "SENIOR") return "5+";
  return "2-5";
}

function parseLevel(
  level: string | null | undefined,
  band: ExperienceBand
): ExperienceLevel {
  if (level === "JUNIOR" || level === "MID" || level === "SENIOR") return level;
  return bandToExperienceLevel(band);
}

function parseOrigin(raw: string | null | undefined): AdminJdOrigin {
  return raw === "AI" ? "AI" : "MANUAL";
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
      "This job description was modified by another admin. Please reload and try again.",
      409,
      { latest }
    );
  }
}

type JdWithRelations = {
  id: string;
  jobTitleId: string;
  title: string;
  content: string;
  experienceLevel: string | null;
  experience_band: string | null;
  origin: string | null;
  isDefault: boolean;
  active: boolean;
  publish_status: string;
  createdByUserId: string | null;
  created_by: string | null;
  updated_by: string | null;
  updated_at: Date | null;
  published_at: Date | null;
  published_by: string | null;
  archived_at: Date | null;
  createdAt: Date;
  jobTitle: {
    id: string;
    name: string;
    slug: string;
    publish_status: string;
    active: boolean;
    areaOfInterest: {
      id: string;
      name: string;
      publish_status: string;
      active: boolean;
      category: {
        id: string;
        name: string;
        publish_status: string;
        active: boolean;
      };
    };
  };
  jdSkills: Array<{
    skill: {
      id: string;
      name: string;
      slug: string;
      groupName: string | null;
      publish_status: string;
      active: boolean;
    };
  }>;
};

async function mapJdDtos(
  db: AnyDb,
  rows: JdWithRelations[],
  labels: Map<string, string>
): Promise<AdminJobDescriptionDTO[]> {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);

  const assessmentCounts = await db.assessment.groupBy({
    by: ["jobDescriptionId"],
    where: { jobDescriptionId: { in: ids } },
    _count: { _all: true },
  });
  const countMap = new Map<string, number>();
  for (const row of assessmentCounts) {
    if (row.jobDescriptionId) countMap.set(row.jobDescriptionId, row._count._all);
  }

  return rows.map((row) => {
    const band = parseBand(row.experience_band, row.experienceLevel);
    const level = parseLevel(row.experienceLevel, band);
    const origin = parseOrigin(row.origin);
    return {
      id: row.id,
      jobTitleId: row.jobTitleId,
      jobTitleName: row.jobTitle.name,
      jobTitleSlug: row.jobTitle.slug,
      jobTitlePublishStatus: parsePublishStatus(row.jobTitle.publish_status),
      jobTitleActive: row.jobTitle.active,
      areaId: row.jobTitle.areaOfInterest.id,
      areaName: row.jobTitle.areaOfInterest.name,
      areaPublishStatus: parsePublishStatus(
        row.jobTitle.areaOfInterest.publish_status
      ),
      areaActive: row.jobTitle.areaOfInterest.active,
      categoryId: row.jobTitle.areaOfInterest.category.id,
      categoryName: row.jobTitle.areaOfInterest.category.name,
      categoryPublishStatus: parsePublishStatus(
        row.jobTitle.areaOfInterest.category.publish_status
      ),
      categoryActive: row.jobTitle.areaOfInterest.category.active,
      title: row.title,
      content: row.content,
      experienceBand: band,
      experienceBandLabel: EXPERIENCE_BAND_LABELS[band],
      experienceLevel: level,
      origin,
      originLabel: ADMIN_JD_ORIGIN_LABELS[origin],
      isDefault: row.isDefault,
      publishStatus: parsePublishStatus(row.publish_status),
      active: row.active,
      createdBy: row.created_by,
      createdByLabel: formatUserLabel(row.created_by, labels),
      updatedBy: row.updated_by,
      updatedByLabel: formatUserLabel(row.updated_by, labels),
      updatedAt: row.updated_at ? row.updated_at.toISOString() : null,
      publishedAt: row.published_at ? row.published_at.toISOString() : null,
      publishedBy: row.published_by,
      archivedAt: row.archived_at ? row.archived_at.toISOString() : null,
      createdAt: row.createdAt.toISOString(),
      skills: row.jdSkills
        .map((js) => ({
          id: js.skill.id,
          name: js.skill.name,
          slug: js.skill.slug,
          groupName: js.skill.groupName,
          publishStatus: parsePublishStatus(js.skill.publish_status),
          active: js.skill.active,
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      assessmentsUsedCount: countMap.get(row.id) ?? 0,
    };
  });
}

const JD_INCLUDE = {
  jobTitle: {
    include: {
      areaOfInterest: {
        include: {
          category: true,
        },
      },
    },
  },
  jdSkills: {
    include: {
      skill: {
        select: {
          id: true,
          name: true,
          slug: true,
          groupName: true,
          publish_status: true,
          active: true,
        },
      },
    },
  },
} satisfies Prisma.JobDescriptionInclude;

async function fetchLibraryJdOr404(
  db: AnyDb,
  jdId: string
): Promise<JdWithRelations> {
  const row = await db.jobDescription.findFirst({
    where: { id: jdId, createdByUserId: null },
    include: JD_INCLUDE,
  });
  if (!row) {
    throw new AdminApiError("Job description not found", 404);
  }
  return row as JdWithRelations;
}

async function buildJdDto(
  db: AnyDb,
  jdId: string
): Promise<AdminJobDescriptionDTO> {
  const row = await fetchLibraryJdOr404(db, jdId);
  const labels = await resolveUserLabels(db, [row.created_by, row.updated_by]);
  const [dto] = await mapJdDtos(db, [row], labels);
  return dto;
}

async function computeJdReadiness(
  db: AnyDb,
  row: JdWithRelations
): Promise<AdminJdReadinessDTO> {
  const issues: AdminJdReadinessIssueDTO[] = [];
  const jt = row.jobTitle;
  const area = jt.areaOfInterest;
  const cat = area.category;

  if (
    !jt.active ||
    jt.publish_status !== "LIVE" ||
    !area.active ||
    area.publish_status !== "LIVE" ||
    !cat.active ||
    cat.publish_status !== "LIVE"
  ) {
    issues.push({
      code: "PARENT_NOT_LIVE",
      severity: "BLOCKER",
      message: `Job title "${jt.name}" and its parent area and category must be Live before publishing.`,
    });
  }

  const skillCount = row.jdSkills.filter(
    (s) => s.skill.active && s.skill.publish_status === "LIVE"
  ).length;
  if (row.jdSkills.length === 0) {
    issues.push({
      code: "NO_SKILLS",
      severity: "WARNING",
      message:
        "No skills attached. Candidates will fall back to the job title's core skills.",
    });
  } else if (skillCount < 3) {
    issues.push({
      code: "FEW_SKILLS",
      severity: "WARNING",
      message: `Only ${skillCount} live skill(s) attached. Attaching at least 3 live skills improves question matching.`,
    });
  }

  if (row.content.trim().length < 300) {
    issues.push({
      code: "SHORT_CONTENT",
      severity: "WARNING",
      message: "Very short content (under 300 characters).",
    });
  }

  const band = parseBand(row.experience_band, row.experienceLevel);
  const normalizedTarget = row.content.toLowerCase().replace(/\s+/g, " ").trim();
  const siblingLive = await db.jobDescription.findMany({
    where: {
      jobTitleId: row.jobTitleId,
      createdByUserId: null,
      id: { not: row.id },
      publish_status: "LIVE",
      active: true,
      experience_band: band,
    },
    select: { title: true, content: true },
  });

  const duplicateContentMatch = siblingLive.find((sib) => {
    const sibNorm = sib.content.toLowerCase().replace(/\s+/g, " ").trim();
    return (
      sibNorm === normalizedTarget ||
      (normalizedTarget.length >= 100 &&
        (sibNorm.includes(normalizedTarget.slice(0, 120)) ||
          normalizedTarget.includes(sibNorm.slice(0, 120))))
    );
  });

  if (duplicateContentMatch) {
    issues.push({
      code: "NEAR_IDENTICAL_CONTENT",
      severity: "WARNING",
      message: `Another Live JD for this title and band ("${duplicateContentMatch.title}") has identical or near-identical content.`,
    });
  }

  return {
    canPublish: !issues.some((i) => i.severity === "BLOCKER"),
    issues,
  };
}

async function loadJdAudit(
  db: AnyDb,
  entityId: string
): Promise<AdminJdAuditEntryDTO[]> {
  const rows = await db.admin_audit_log.findMany({
    where: { entity_type: "JOB_DESCRIPTION", entity_id: entityId },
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

export async function listJobDescriptions(
  admin: AdminUser,
  jobTitleId: string,
  options: { includeArchived?: boolean; importJobId?: string } = {},
  db: AnyDb = prisma
): Promise<AdminJobDescriptionListGroup[]> {
  assertCan(can(admin.role, "view"));

  const rows = (await db.jobDescription.findMany({
    where: {
      jobTitleId,
      createdByUserId: null,
      ...(options.includeArchived ? {} : { active: true }),
      ...(options.importJobId ? { import_job_id: options.importJobId } : {}),
    },
    include: JD_INCLUDE,
    orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
  })) as JdWithRelations[];

  const userIds: Array<string | null> = [];
  for (const r of rows) userIds.push(r.created_by, r.updated_by);
  const labels = await resolveUserLabels(db, userIds);
  const dtos = await mapJdDtos(db, rows, labels);

  return BANDS.map((band) => ({
    band,
    bandLabel: EXPERIENCE_BAND_LABELS[band],
    items: dtos.filter((d) => d.experienceBand === band),
  }));
}

export async function getJobDescriptionDetail(
  admin: AdminUser,
  jdId: string,
  db: AnyDb = prisma
): Promise<AdminJobDescriptionDetailDTO> {
  assertCan(can(admin.role, "view"));
  const row = await fetchLibraryJdOr404(db, jdId);
  const labels = await resolveUserLabels(db, [row.created_by, row.updated_by]);
  const [dtos, readiness, audit] = await Promise.all([
    mapJdDtos(db, [row], labels),
    computeJdReadiness(db, row),
    can(admin.role, "view_audit")
      ? loadJdAudit(db, jdId)
      : Promise.resolve([]),
  ]);
  return { jd: dtos[0], readiness, audit };
}

export async function getJobDescriptionReadiness(
  admin: AdminUser,
  jdId: string,
  db: AnyDb = prisma
): Promise<AdminJdReadinessDTO> {
  assertCan(can(admin.role, "view"));
  const row = await fetchLibraryJdOr404(db, jdId);
  return computeJdReadiness(db, row);
}

export async function createJobDescription(
  admin: AdminUser,
  jobTitleId: string,
  input: {
    title: string;
    content: string;
    experienceBand: ExperienceBand;
    origin?: AdminJdOrigin;
    skillIds?: string[];
  },
  db: AnyDb = prisma
): Promise<AdminJobDescriptionDTO> {
  assertCan(can(admin.role, "create"));

  const cleanTitle = normalizeJdTitle(input.title);
  const cleanContent = normalizeJdContent(input.content);
  const experienceLevel = bandToExperienceLevel(input.experienceBand);
  const origin: AdminJdOrigin = input.origin === "AI" ? "AI" : "MANUAL";
  const uniqueSkillIds = Array.from(new Set(input.skillIds ?? [])).slice(0, 30);

  const { result: createdId, committed } = await runInTx(db, async (tx) => {
    const jt = await tx.jobTitle.findUnique({
      where: { id: jobTitleId },
      select: { id: true, active: true },
    });
    if (!jt || !jt.active) {
      throw new AdminApiError(
        "Parent job title does not exist or is archived.",
        400
      );
    }

    if (uniqueSkillIds.length > 0) {
      const skills = await tx.skill.findMany({
        where: { id: { in: uniqueSkillIds } },
        select: { id: true, name: true, active: true },
      });
      if (skills.length !== uniqueSkillIds.length) {
        throw new AdminApiError("One or more selected skills were not found.", 404);
      }
      const archived = skills.find((s) => !s.active);
      if (archived) {
        throw new AdminApiError(
          `Archived skill "${archived.name}" cannot be attached.`,
          400
        );
      }
    }

    const now = new Date();
    const id = `jd-${randomUUID()}`;
    const created = await tx.jobDescription.create({
      data: {
        id,
        jobTitleId,
        title: cleanTitle,
        content: cleanContent,
        source: "LIBRARY",
        experience_band: input.experienceBand,
        experienceLevel,
        origin,
        isDefault: false,
        active: true,
        publish_status: "DRAFT",
        createdByUserId: null,
        created_by: admin.userId,
        updated_by: admin.userId,
        updated_at: now,
        ...(uniqueSkillIds.length > 0
          ? {
              jdSkills: {
                createMany: {
                  data: uniqueSkillIds.map((skillId) => ({
                    id: `jds-${randomUUID()}`,
                    skillId,
                  })),
                  skipDuplicates: true,
                },
              },
            }
          : {}),
      },
    });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "JOB_DESCRIPTION_CREATE",
      entityType: "JOB_DESCRIPTION",
      entityId: created.id,
      before: null,
      after: created,
    });

    return created.id;
  });

  if (committed) {
    revalidateCatalog(["catalog:jds"]);
  }
  return buildJdDto(db, createdId);
}

export async function updateJobDescription(
  admin: AdminUser,
  jdId: string,
  input: {
    title?: string;
    content?: string;
    experienceBand?: ExperienceBand;
    expectedUpdatedAt: string | null;
  },
  db: AnyDb = prisma
): Promise<AdminJobDescriptionDTO> {
  const cleanTitle =
    input.title !== undefined ? normalizeJdTitle(input.title) : undefined;
  const cleanContent =
    input.content !== undefined ? normalizeJdContent(input.content) : undefined;

  const { committed } = await runInTx(db, async (tx) => {
    const existing = await fetchLibraryJdOr404(tx, jdId);

    const canUpdate =
      can(admin.role, "edit_any") ||
      can(admin.role, "edit_own_draft", {
        createdBy: existing.created_by,
        publishStatus: existing.publish_status,
        adminUserId: admin.userId,
      });
    assertCan(canUpdate);

    const latest = await buildJdDto(tx, jdId);
    checkOptimisticLock(input.expectedUpdatedAt, existing.updated_at, latest);

    const nextBand =
      input.experienceBand ??
      parseBand(existing.experience_band, existing.experienceLevel);
    const nextLevel = bandToExperienceLevel(nextBand);

    const updated = await tx.jobDescription.update({
      where: { id: jdId },
      data: {
        title: cleanTitle ?? existing.title,
        content: cleanContent ?? existing.content,
        experience_band: nextBand,
        experienceLevel: nextLevel,
        updated_by: admin.userId,
        updated_at: new Date(),
      },
    });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "JOB_DESCRIPTION_UPDATE",
      entityType: "JOB_DESCRIPTION",
      entityId: jdId,
      before: existing,
      after: updated,
    });
  });

  if (committed) {
    revalidateCatalog(["catalog:jds"]);
  }
  return buildJdDto(db, jdId);
}

export async function changeJobDescriptionStatus(
  admin: AdminUser,
  jdId: string,
  input: {
    action: "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE";
    expectedUpdatedAt: string | null;
    confirmName?: string;
  },
  db: AnyDb = prisma
): Promise<AdminJobDescriptionDTO> {
  if (input.action === "PUBLISH") assertCan(can(admin.role, "publish"));
  else if (input.action === "UNPUBLISH") assertCan(can(admin.role, "unpublish"));
  else assertCan(can(admin.role, "archive"));

  const { committed } = await runInTx(db, async (tx) => {
    const existing = await fetchLibraryJdOr404(tx, jdId);
    const latest = await buildJdDto(tx, jdId);
    checkOptimisticLock(input.expectedUpdatedAt, existing.updated_at, latest);

    if (
      (input.action === "UNPUBLISH" || input.action === "ARCHIVE") &&
      existing.active &&
      existing.publish_status === "LIVE"
    ) {
      if ((input.confirmName ?? "").trim() !== existing.title) {
        throw new AdminApiError(
          `Confirmation title does not match "${existing.title}".`,
          400
        );
      }
    }

    const now = new Date();
    let data: Prisma.JobDescriptionUpdateInput;

    switch (input.action) {
      case "PUBLISH": {
        if (!existing.active) {
          throw new AdminApiError(
            "Archived job descriptions must be restored before publishing.",
            400
          );
        }
        const readiness = await computeJdReadiness(tx, existing);
        if (!readiness.canPublish) {
          const blocker = readiness.issues.find((i) => i.severity === "BLOCKER");
          throw new AdminApiError(
            blocker?.message || "Job description cannot be published yet.",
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
      }

      case "UNPUBLISH":
        if (!existing.active) {
          throw new AdminApiError(
            "Archived job description cannot be unpublished.",
            400
          );
        }
        data = {
          publish_status: "DRAFT",
          isDefault: false,
          updated_by: admin.userId,
          updated_at: now,
        };
        break;

      case "ARCHIVE":
        data = {
          active: false,
          publish_status: "DRAFT",
          isDefault: false,
          archived_at: now,
          updated_by: admin.userId,
          updated_at: now,
        };
        break;

      case "RESTORE":
        if (!existing.jobTitle.active) {
          throw new AdminApiError(
            `Cannot restore "${existing.title}" because its parent job title "${existing.jobTitle.name}" is archived.`,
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

    const updated = await tx.jobDescription.update({
      where: { id: jdId },
      data,
    });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: `JOB_DESCRIPTION_${input.action}`,
      entityType: "JOB_DESCRIPTION",
      entityId: jdId,
      before: existing,
      after: updated,
    });
  });

  if (committed) {
    revalidateCatalog(["catalog:jds"]);
  }
  return buildJdDto(db, jdId);
}

export async function setDefaultJobDescription(
  admin: AdminUser,
  jdId: string,
  input: { expectedUpdatedAt: string | null },
  db: AnyDb = prisma
): Promise<AdminJobDescriptionDTO> {
  assertCan(can(admin.role, "publish"));

  const { committed } = await runInTx(db, async (tx) => {
    const existing = await fetchLibraryJdOr404(tx, jdId);
    const latest = await buildJdDto(tx, jdId);
    checkOptimisticLock(input.expectedUpdatedAt, existing.updated_at, latest);

    if (!existing.active || existing.publish_status !== "LIVE") {
      throw new AdminApiError(
        "Only a Live job description can be set as the default.",
        400
      );
    }

    const now = new Date();
    await tx.jobDescription.updateMany({
      where: {
        jobTitleId: existing.jobTitleId,
        createdByUserId: null,
        isDefault: true,
        id: { not: jdId },
      },
      data: {
        isDefault: false,
        updated_by: admin.userId,
        updated_at: now,
      },
    });

    const updated = await tx.jobDescription.update({
      where: { id: jdId },
      data: {
        isDefault: true,
        updated_by: admin.userId,
        updated_at: now,
      },
    });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "JOB_DESCRIPTION_SET_DEFAULT",
      entityType: "JOB_DESCRIPTION",
      entityId: jdId,
      before: { isDefault: existing.isDefault },
      after: { isDefault: updated.isDefault },
    });
  });

  if (committed) {
    revalidateCatalog(["catalog:jds"]);
  }
  return buildJdDto(db, jdId);
}

export async function duplicateJobDescription(
  admin: AdminUser,
  jdId: string,
  db: AnyDb = prisma
): Promise<AdminJobDescriptionDTO> {
  assertCan(can(admin.role, "create"));

  const { result: newId, committed } = await runInTx(db, async (tx) => {
    const existing = await fetchLibraryJdOr404(tx, jdId);
    if (!existing.jobTitle.active) {
      throw new AdminApiError(
        "Cannot duplicate a job description under an archived job title.",
        400
      );
    }

    const suffix = " (Copy)";
    const base = existing.title.slice(0, 120 - suffix.length).trim();
    const copyTitle = `${base}${suffix}`;

    const band = parseBand(existing.experience_band, existing.experienceLevel);
    const level = bandToExperienceLevel(band);
    const nonArchivedSkills = existing.jdSkills
      .filter((js) => js.skill.active)
      .map((js) => js.skill.id)
      .slice(0, 30);

    const now = new Date();
    const created = await tx.jobDescription.create({
      data: {
        id: `jd-${randomUUID()}`,
        jobTitleId: existing.jobTitleId,
        title: copyTitle,
        content: existing.content,
        source: "LIBRARY",
        experience_band: band,
        experienceLevel: level,
        origin: "MANUAL",
        isDefault: false,
        active: true,
        publish_status: "DRAFT",
        createdByUserId: null,
        created_by: admin.userId,
        updated_by: admin.userId,
        updated_at: now,
        ...(nonArchivedSkills.length > 0
          ? {
              jdSkills: {
                createMany: {
                  data: nonArchivedSkills.map((skillId) => ({
                    id: `jds-${randomUUID()}`,
                    skillId,
                  })),
                  skipDuplicates: true,
                },
              },
            }
          : {}),
      },
    });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "JOB_DESCRIPTION_DUPLICATE",
      entityType: "JOB_DESCRIPTION",
      entityId: created.id,
      before: { sourceJdId: existing.id },
      after: created,
    });

    return created.id;
  });

  if (committed) {
    revalidateCatalog(["catalog:jds"]);
  }
  return buildJdDto(db, newId);
}

export async function deleteJobDescription(
  admin: AdminUser,
  jdId: string,
  db: AnyDb = prisma
): Promise<{ deleted: true; id: string }> {
  const { committed } = await runInTx(db, async (tx) => {
    const existing = await fetchLibraryJdOr404(tx, jdId);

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
        "Only never-published draft job descriptions can be deleted. Archive it instead.",
        400
      );
    }

    const asmtCount = await tx.assessment.count({
      where: { jobDescriptionId: jdId },
    });
    if (asmtCount > 0) {
      throw new AdminApiError(
        "Cannot delete this job description because existing assessments reference it. Archive it instead.",
        400
      );
    }

    await tx.jobDescription.delete({ where: { id: jdId } });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "JOB_DESCRIPTION_DELETE",
      entityType: "JOB_DESCRIPTION",
      entityId: jdId,
      before: existing,
      after: null,
    });
  });

  if (committed) {
    revalidateCatalog(["catalog:jds"]);
  }
  return { deleted: true, id: jdId };
}

export async function generateAdminJdDraft(
  admin: AdminUser,
  input: {
    jobTitleId: string;
    experienceBand: ExperienceBand;
    focusNote?: string;
  },
  db: PrismaClient = prisma
) {
  assertCan(can(admin.role, "ai_generate"));

  const jt = await db.jobTitle.findUnique({
    where: { id: input.jobTitleId },
    include: { areaOfInterest: { select: { name: true } } },
  });
  if (!jt || !jt.active) {
    throw new AdminApiError("Job title not found or archived.", 404);
  }

  const level = bandToExperienceLevel(input.experienceBand);
  const areaLabel = input.focusNote
    ? `${jt.areaOfInterest.name} (${input.focusNote})`.slice(0, 150)
    : jt.areaOfInterest.name;

  const reservation = await enforceAdminAiBudgetAndRateLimit(
    admin.userId,
    1,
    db
  );

  let actualMade = 1;
  try {
    const generated = await adminGenerateJd({
      jobTitle: jt.name,
      area: areaLabel,
      experienceLevel: level,
    });
    actualMade = generated.llmRequestsMade;
    await reconcileAdminAiUsage(
      admin.userId,
      reservation.dateUtc,
      1,
      actualMade,
      db
    );

    const sanitizedTitle = sanitizeUntrustedJdText(generated.title).slice(0, 120);
    const sanitizedContent = sanitizeUntrustedJdText(generated.content).slice(0, 8000);
    if (sanitizedTitle.length < 2 || sanitizedContent.length < 100) {
      throw new AdminApiError(
        "The AI service returned incomplete job description text. Please try again.",
        502
      );
    }

    const budget = await getAdminAiBudgetStatus(admin.userId, db);
    return {
      title: sanitizedTitle,
      content: sanitizedContent,
      experienceBand: input.experienceBand,
      experienceLevel: level,
      budget,
    };
  } catch (err) {
    if (err instanceof AdminAiCallError && err.llmRequestsMade !== undefined) {
      await reconcileAdminAiUsage(
        admin.userId,
        reservation.dateUtc,
        1,
        err.llmRequestsMade,
        db
      );
    }
    if (err instanceof AdminApiError) throw err;
    if (err instanceof AdminAiCallError) {
      throw new AdminApiError(err.message, err.statusCode);
    }
    throw new AdminApiError(
      "Unable to generate job description right now. Please try again.",
      502
    );
  }
}
