import { Prisma, PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import type { AdminUser } from "@/lib/admin/auth";
import { can } from "@/lib/admin/permissions";
import { writeAudit } from "@/lib/admin/audit";
import { AdminApiError } from "@/lib/admin/api";
import { revalidateCatalog } from "@/lib/catalog/cache";
import type {
  AdminJobTitleSkillDTO,
  AdminJobTitleSkillsResult,
} from "@/lib/admin/dto/skills";

type TxClient = Prisma.TransactionClient;
type AnyDb = PrismaClient | TxClient;

const MAX_SKILLS_PER_JOB_TITLE = 40;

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

function assertJobTitleEditableByAdmin(
  admin: AdminUser,
  jobTitle: { created_by: string | null; publish_status: string }
) {
  const allowed =
    can(admin.role, "edit_any") ||
    can(admin.role, "edit_own_draft", {
      createdBy: jobTitle.created_by,
      publishStatus: jobTitle.publish_status,
      adminUserId: admin.userId,
    });
  assertCan(
    allowed,
    "You do not have permission to edit skills on this job title."
  );
}

function buildJobTitleSkillWarnings(
  jobTitle: { assessmentFlow: string; publish_status: string },
  items: AdminJobTitleSkillDTO[]
): string[] {
  const warnings: string[] = [];
  const draftSkills = items.filter(
    (i) => i.skillActive && i.skillPublishStatus === "DRAFT"
  );
  if (draftSkills.length > 0 && jobTitle.publish_status === "LIVE") {
    warnings.push(
      `${draftSkills.length} assigned skill(s) are still Draft; candidates cannot see them until they are Live.`
    );
  }

  const liveCount = items.filter(
    (i) => i.skillActive && i.skillPublishStatus === "LIVE"
  ).length;
  if (
    (jobTitle.assessmentFlow === "BASIC_SKILLS_MCQ" ||
      jobTitle.assessmentFlow === "CODING") &&
    liveCount < 3
  ) {
    warnings.push(
      `Only ${liveCount} live skill(s) assigned. Skills-focused and coding titles work best with at least 3 live skills.`
    );
  }
  if (items.length > 0 && !items.some((i) => i.isCore)) {
    warnings.push("No core skills are marked for this job title.");
  }
  return warnings;
}

async function loadJobTitleSkillsInternal(
  db: AnyDb,
  jobTitleId: string
): Promise<AdminJobTitleSkillsResult> {
  const jt = await db.jobTitle.findUnique({
    where: { id: jobTitleId },
    select: {
      id: true,
      assessmentFlow: true,
      publish_status: true,
      updated_at: true,
    },
  });
  if (!jt) {
    throw new AdminApiError("Job title not found", 404);
  }

  const rows = await db.jobTitleSkill.findMany({
    where: { jobTitleId },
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
    orderBy: [
      { isCore: "desc" },
      { weight: "desc" },
      { skill: { name: "asc" } },
    ],
  });

  const items: AdminJobTitleSkillDTO[] = rows.map((r) => ({
    id: r.id,
    jobTitleId: r.jobTitleId,
    skillId: r.skillId,
    skillName: r.skill.name,
    skillSlug: r.skill.slug,
    skillGroupName: r.skill.groupName,
    skillPublishStatus: r.skill.publish_status === "LIVE" ? "LIVE" : "DRAFT",
    skillActive: r.skill.active,
    isCore: r.isCore,
    weight: Number(r.weight).toFixed(2),
  }));

  return {
    jobTitleId: jt.id,
    jobTitleUpdatedAt: jt.updated_at ? jt.updated_at.toISOString() : null,
    items,
    warnings: buildJobTitleSkillWarnings(jt, items),
  };
}

function checkJobTitleLock(
  expectedUpdatedAt: string | null,
  actualUpdatedAt: Date | null,
  latest: AdminJobTitleSkillsResult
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

export async function getJobTitleSkills(
  admin: AdminUser,
  jobTitleId: string,
  db: AnyDb = prisma
): Promise<AdminJobTitleSkillsResult> {
  assertCan(can(admin.role, "view"));
  return loadJobTitleSkillsInternal(db, jobTitleId);
}

export async function addSkillsToJobTitle(
  admin: AdminUser,
  jobTitleId: string,
  input: { skillIds: string[]; expectedUpdatedAt: string | null },
  db: AnyDb = prisma
): Promise<AdminJobTitleSkillsResult> {
  const uniqueIds = Array.from(new Set(input.skillIds));

  const { result, committed } = await runInTx(db, async (tx) => {
    const jt = await tx.jobTitle.findUnique({
      where: { id: jobTitleId },
      select: {
        id: true,
        created_by: true,
        publish_status: true,
        updated_at: true,
      },
    });
    if (!jt) {
      throw new AdminApiError("Job title not found", 404);
    }

    assertJobTitleEditableByAdmin(admin, jt);

    const beforeResult = await loadJobTitleSkillsInternal(tx, jobTitleId);
    checkJobTitleLock(input.expectedUpdatedAt, jt.updated_at, beforeResult);

    const targetSkills = await tx.skill.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, name: true, active: true },
    });
    if (targetSkills.length !== uniqueIds.length) {
      throw new AdminApiError("One or more selected skills were not found.", 404);
    }
    const archived = targetSkills.filter((s) => !s.active);
    if (archived.length > 0) {
      throw new AdminApiError(
        `Archived skill "${archived[0].name}" cannot be added to a job title.`,
        400
      );
    }

    const existingIds = new Set(beforeResult.items.map((i) => i.skillId));
    const toInsert = uniqueIds.filter((id) => !existingIds.has(id));

    if (beforeResult.items.length + toInsert.length > MAX_SKILLS_PER_JOB_TITLE) {
      throw new AdminApiError(
        `A job title can have at most ${MAX_SKILLS_PER_JOB_TITLE} skills.`,
        400
      );
    }

    if (toInsert.length > 0) {
      await tx.jobTitleSkill.createMany({
        data: toInsert.map((skillId) => ({
          id: `jts-${randomUUID()}`,
          jobTitleId,
          skillId,
          weight: new Prisma.Decimal("1.00"),
          isCore: false,
        })),
        skipDuplicates: true,
      });

      await tx.jobTitle.update({
        where: { id: jobTitleId },
        data: {
          updated_by: admin.userId,
          updated_at: new Date(),
        },
      });
    }

    const afterResult = await loadJobTitleSkillsInternal(tx, jobTitleId);

    if (toInsert.length > 0) {
      await writeAudit(tx, {
        adminUserId: admin.userId,
        action: "JOB_TITLE_SKILLS_UPDATE",
        entityType: "JOB_TITLE",
        entityId: jobTitleId,
        before: beforeResult.items,
        after: afterResult.items,
      });
    }

    return afterResult;
  });

  if (committed) {
    revalidateCatalog();
  }
  return result;
}

export async function updateJobTitleSkill(
  admin: AdminUser,
  jobTitleId: string,
  skillId: string,
  input: {
    isCore?: boolean;
    weight?: string;
    expectedUpdatedAt: string | null;
  },
  db: AnyDb = prisma
): Promise<AdminJobTitleSkillsResult> {
  const { result, committed } = await runInTx(db, async (tx) => {
    const jt = await tx.jobTitle.findUnique({
      where: { id: jobTitleId },
      select: {
        id: true,
        created_by: true,
        publish_status: true,
        updated_at: true,
      },
    });
    if (!jt) {
      throw new AdminApiError("Job title not found", 404);
    }

    assertJobTitleEditableByAdmin(admin, jt);

    const beforeResult = await loadJobTitleSkillsInternal(tx, jobTitleId);
    checkJobTitleLock(input.expectedUpdatedAt, jt.updated_at, beforeResult);

    const link = await tx.jobTitleSkill.findUnique({
      where: { jobTitleId_skillId: { jobTitleId, skillId } },
    });
    if (!link) {
      throw new AdminApiError("Skill link not found on this job title.", 404);
    }

    await tx.jobTitleSkill.update({
      where: { id: link.id },
      data: {
        ...(input.isCore !== undefined ? { isCore: input.isCore } : {}),
        ...(input.weight !== undefined
          ? { weight: new Prisma.Decimal(input.weight) }
          : {}),
      },
    });

    await tx.jobTitle.update({
      where: { id: jobTitleId },
      data: {
        updated_by: admin.userId,
        updated_at: new Date(),
      },
    });

    const afterResult = await loadJobTitleSkillsInternal(tx, jobTitleId);

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "JOB_TITLE_SKILLS_UPDATE",
      entityType: "JOB_TITLE",
      entityId: jobTitleId,
      before: beforeResult.items,
      after: afterResult.items,
    });

    return afterResult;
  });

  if (committed) {
    revalidateCatalog();
  }
  return result;
}

export async function removeSkillFromJobTitle(
  admin: AdminUser,
  jobTitleId: string,
  skillId: string,
  input: { expectedUpdatedAt: string | null },
  db: AnyDb = prisma
): Promise<AdminJobTitleSkillsResult> {
  const { result, committed } = await runInTx(db, async (tx) => {
    const jt = await tx.jobTitle.findUnique({
      where: { id: jobTitleId },
      select: {
        id: true,
        created_by: true,
        publish_status: true,
        updated_at: true,
      },
    });
    if (!jt) {
      throw new AdminApiError("Job title not found", 404);
    }

    assertJobTitleEditableByAdmin(admin, jt);

    const beforeResult = await loadJobTitleSkillsInternal(tx, jobTitleId);
    checkJobTitleLock(input.expectedUpdatedAt, jt.updated_at, beforeResult);

    const link = await tx.jobTitleSkill.findUnique({
      where: { jobTitleId_skillId: { jobTitleId, skillId } },
    });
    if (!link) {
      throw new AdminApiError("Skill link not found on this job title.", 404);
    }

    await tx.jobTitleSkill.delete({ where: { id: link.id } });

    await tx.jobTitle.update({
      where: { id: jobTitleId },
      data: {
        updated_by: admin.userId,
        updated_at: new Date(),
      },
    });

    const afterResult = await loadJobTitleSkillsInternal(tx, jobTitleId);

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "JOB_TITLE_SKILLS_UPDATE",
      entityType: "JOB_TITLE",
      entityId: jobTitleId,
      before: beforeResult.items,
      after: afterResult.items,
    });

    return afterResult;
  });

  if (committed) {
    revalidateCatalog();
  }
  return result;
}
