import type { Prisma, PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import type { AdminUser } from "@/lib/admin/auth";
import { can } from "@/lib/admin/permissions";
import { writeAudit } from "@/lib/admin/audit";
import { AdminApiError } from "@/lib/admin/api";
import { revalidateCatalog } from "@/lib/catalog/cache";
import {
  compactSkillKey,
  extractSkillsDeterministic,
  normalizeSkillName,
  resolveSkillAlias,
} from "@/lib/skills/normalize";
import { normalizeSkillDisplayName } from "@/lib/admin/slug";
import { AdminAiCallError, adminAnalyzeSkills } from "@/lib/ai-client";
import {
  enforceAdminAiBudgetAndRateLimit,
  getAdminAiBudgetStatus,
  reconcileAdminAiUsage,
} from "@/lib/admin/aiBudget";
import type {
  AdminJdSkillChipDTO,
  AdminJdSuggestSkillsResult,
} from "@/lib/admin/dto/jobDescriptions";

type TxClient = Prisma.TransactionClient;
type AnyDb = PrismaClient | TxClient;

const MAX_SKILLS_PER_JD = 30;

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

function assertJdEditableByAdmin(
  admin: AdminUser,
  jd: { created_by: string | null; publish_status: string }
) {
  const allowed =
    can(admin.role, "edit_any") ||
    can(admin.role, "edit_own_draft", {
      createdBy: jd.created_by,
      publishStatus: jd.publish_status,
      adminUserId: admin.userId,
    });
  assertCan(
    allowed,
    "You do not have permission to edit skills on this job description."
  );
}

async function loadJdSkillsInternal(
  db: AnyDb,
  jdId: string
): Promise<{
  jdId: string;
  updatedAt: string | null;
  skills: AdminJdSkillChipDTO[];
}> {
  const jd = await db.jobDescription.findFirst({
    where: { id: jdId, createdByUserId: null },
    select: {
      id: true,
      updated_at: true,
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
    },
  });
  if (!jd) {
    throw new AdminApiError("Job description not found", 404);
  }

  const skills: AdminJdSkillChipDTO[] = jd.jdSkills
    .map((js) => ({
      id: js.skill.id,
      name: js.skill.name,
      slug: js.skill.slug,
      groupName: js.skill.groupName,
      publishStatus: (js.skill.publish_status === "LIVE" ? "LIVE" : "DRAFT") as
        | "LIVE"
        | "DRAFT",
      active: js.skill.active,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    jdId: jd.id,
    updatedAt: jd.updated_at ? jd.updated_at.toISOString() : null,
    skills,
  };
}

export async function getJdSkills(
  admin: AdminUser,
  jdId: string,
  db: AnyDb = prisma
) {
  assertCan(can(admin.role, "view"));
  return loadJdSkillsInternal(db, jdId);
}

export async function addSkillsToJd(
  admin: AdminUser,
  jdId: string,
  input: { skillIds: string[]; expectedUpdatedAt: string | null },
  db: AnyDb = prisma
) {
  const uniqueIds = Array.from(new Set(input.skillIds));

  const { result, committed } = await runInTx(db, async (tx) => {
    const jd = await tx.jobDescription.findFirst({
      where: { id: jdId, createdByUserId: null },
      select: {
        id: true,
        created_by: true,
        publish_status: true,
        updated_at: true,
      },
    });
    if (!jd) {
      throw new AdminApiError("Job description not found", 404);
    }

    assertJdEditableByAdmin(admin, jd);

    const before = await loadJdSkillsInternal(tx, jdId);
    const actualIso = jd.updated_at ? jd.updated_at.toISOString() : null;
    if (input.expectedUpdatedAt !== actualIso) {
      throw new AdminApiError(
        "This job description was modified by another admin. Please reload.",
        409,
        { latest: before }
      );
    }

    const skills = await tx.skill.findMany({
      where: { id: { in: uniqueIds } },
      select: { id: true, name: true, active: true },
    });
    if (skills.length !== uniqueIds.length) {
      throw new AdminApiError("One or more selected skills were not found.", 404);
    }
    const archived = skills.find((s) => !s.active);
    if (archived) {
      throw new AdminApiError(
        `Archived skill "${archived.name}" cannot be added to a job description.`,
        400
      );
    }

    const existingIds = new Set(before.skills.map((s) => s.id));
    const toInsert = uniqueIds.filter((id) => !existingIds.has(id));
    if (before.skills.length + toInsert.length > MAX_SKILLS_PER_JD) {
      throw new AdminApiError(
        `A job description can have at most ${MAX_SKILLS_PER_JD} skills.`,
        400
      );
    }

    if (toInsert.length > 0) {
      await tx.jdSkill.createMany({
        data: toInsert.map((skillId) => ({
          id: `jds-${randomUUID()}`,
          jobDescriptionId: jdId,
          skillId,
        })),
        skipDuplicates: true,
      });

      await tx.jobDescription.update({
        where: { id: jdId },
        data: { updated_by: admin.userId, updated_at: new Date() },
      });
    }

    const after = await loadJdSkillsInternal(tx, jdId);
    if (toInsert.length > 0) {
      await writeAudit(tx, {
        adminUserId: admin.userId,
        action: "JD_SKILLS_UPDATE",
        entityType: "JOB_DESCRIPTION",
        entityId: jdId,
        before: before.skills,
        after: after.skills,
      });
    }
    return after;
  });

  if (committed) {
    revalidateCatalog(["catalog:jds"]);
  }
  return result;
}

export async function removeSkillFromJd(
  admin: AdminUser,
  jdId: string,
  skillId: string,
  input: { expectedUpdatedAt: string | null },
  db: AnyDb = prisma
) {
  const { result, committed } = await runInTx(db, async (tx) => {
    const jd = await tx.jobDescription.findFirst({
      where: { id: jdId, createdByUserId: null },
      select: {
        id: true,
        created_by: true,
        publish_status: true,
        updated_at: true,
      },
    });
    if (!jd) {
      throw new AdminApiError("Job description not found", 404);
    }

    assertJdEditableByAdmin(admin, jd);

    const before = await loadJdSkillsInternal(tx, jdId);
    const actualIso = jd.updated_at ? jd.updated_at.toISOString() : null;
    if (input.expectedUpdatedAt !== actualIso) {
      throw new AdminApiError(
        "This job description was modified by another admin. Please reload.",
        409,
        { latest: before }
      );
    }

    const link = await tx.jdSkill.findUnique({
      where: { jobDescriptionId_skillId: { jobDescriptionId: jdId, skillId } },
    });
    if (!link) {
      throw new AdminApiError("Skill is not attached to this job description.", 404);
    }

    await tx.jdSkill.delete({ where: { id: link.id } });
    await tx.jobDescription.update({
      where: { id: jdId },
      data: { updated_by: admin.userId, updated_at: new Date() },
    });

    const after = await loadJdSkillsInternal(tx, jdId);
    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "JD_SKILLS_UPDATE",
      entityType: "JOB_DESCRIPTION",
      entityId: jdId,
      before: before.skills,
      after: after.skills,
    });
    return after;
  });

  if (committed) {
    revalidateCatalog(["catalog:jds"]);
  }
  return result;
}

export async function suggestJdSkills(
  admin: AdminUser,
  jdId: string,
  db: PrismaClient = prisma
): Promise<AdminJdSuggestSkillsResult> {
  assertCan(can(admin.role, "ai_generate"));

  const jd = await db.jobDescription.findFirst({
    where: { id: jdId, createdByUserId: null },
    select: {
      id: true,
      content: true,
      created_by: true,
      publish_status: true,
      jdSkills: { select: { skillId: true } },
    },
  });
  if (!jd) {
    throw new AdminApiError("Job description not found", 404);
  }

  assertJdEditableByAdmin(admin, jd);

  // Layer 1: Deterministic over ALL non-archived skills (DRAFT included, never archived)
  const nonArchivedSkills = await db.skill.findMany({
    where: { active: true },
    select: {
      id: true,
      name: true,
      normalizedName: true,
      slug: true,
      groupName: true,
      publish_status: true,
      active: true,
    },
    orderBy: { name: "asc" },
  });

  const det = extractSkillsDeterministic(jd.content, nonArchivedSkills);
  const detIdSet = new Set(det.matchedSkillIds);
  const skillById = new Map(
    nonArchivedSkills.map((s) => [
      s.id,
      {
        id: s.id,
        name: s.name,
        slug: s.slug,
        groupName: s.groupName,
        publishStatus: (s.publish_status === "LIVE" ? "LIVE" : "DRAFT") as
          | "LIVE"
          | "DRAFT",
        active: s.active,
      },
    ])
  );

  const matchedSkills: AdminJdSkillChipDTO[] = [];
  for (const id of det.matchedSkillIds) {
    const chip = skillById.get(id);
    if (chip) matchedSkills.push(chip);
  }

  // Layer 2: AI analysis (bounded to <= 400 id+name pairs and <= 8000 chars)
  const reservation = await enforceAdminAiBudgetAndRateLimit(
    admin.userId,
    1,
    db
  );

  const existingAllSkills = await db.skill.findMany({
    select: { name: true, normalizedName: true },
  });
  const existingNorms = new Set(existingAllSkills.map((s) => s.normalizedName));
  const existingRecomputed = new Set(
    existingAllSkills.map((s) => normalizeSkillName(s.name))
  );
  const existingAliases = new Set(
    existingAllSkills.map((s) => resolveSkillAlias(s.name))
  );
  const existingCompacts = new Set(
    existingAllSkills.map((s) => compactSkillKey(s.name))
  );

  const candidatePayload = nonArchivedSkills
    .slice(0, 400)
    .map((s) => ({ id: s.id, name: s.name }));

  try {
    const aiRes = await adminAnalyzeSkills({
      jdText: jd.content.slice(0, 8000),
      candidateSkills: candidatePayload,
      maxProposals: 10,
    });

    await reconcileAdminAiUsage(
      admin.userId,
      reservation.dateUtc,
      1,
      aiRes.llmRequestsMade,
      db
    );

    const aiMatchedSkills: AdminJdSkillChipDTO[] = [];
    const seenAiIds = new Set<string>();
    for (const sid of aiRes.matchedSkillIds) {
      if (detIdSet.has(sid) || seenAiIds.has(sid)) continue;
      const chip = skillById.get(sid);
      if (chip) {
        seenAiIds.add(sid);
        aiMatchedSkills.push(chip);
      }
    }

    const proposedSkills: Array<{ name: string; reason: string }> = [];
    const seenPropCompacts = new Set<string>();
    for (const prop of aiRes.proposed) {
      let cleanName: string;
      try {
        cleanName = normalizeSkillDisplayName(prop.name);
      } catch {
        continue;
      }
      if (cleanName.length < 2 || cleanName.length > 60) continue;

      const norm = normalizeSkillName(cleanName);
      const alias = resolveSkillAlias(cleanName);
      const compact = compactSkillKey(cleanName);

      if (
        existingNorms.has(norm) ||
        existingRecomputed.has(norm) ||
        existingNorms.has(alias) ||
        existingRecomputed.has(alias) ||
        existingAliases.has(alias) ||
        existingCompacts.has(compact) ||
        seenPropCompacts.has(compact)
      ) {
        continue;
      }
      seenPropCompacts.add(compact);
      proposedSkills.push({ name: cleanName, reason: prop.reason });
    }

    const budget = await getAdminAiBudgetStatus(admin.userId, db);
    return {
      matchedSkills,
      aiMatchedSkills,
      proposedSkills,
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
      "Unable to analyze skills right now. Please try again.",
      502
    );
  }
}
