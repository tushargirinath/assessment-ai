/**
 * Verifies Admin Prompt 6 (Skills) against the live Postgres database:
 * - Seed check (362 LIVE skills, 624 job_title_skills, every SKILL_ALIASES target exists)
 * - Rolled-back transaction with fixture admins of both roles
 * - Constant list query count for pages of 25 and 100
 */
import "dotenv/config";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import type { AdminUser } from "@/lib/admin/auth";
import {
  SKILL_ALIASES,
  extractSkillsDeterministic,
} from "@/lib/skills/normalize";
import { liveSkill } from "@/lib/catalog/visibility";
import { searchLiveSkills } from "@/lib/catalog/queries";
import { selectQuestions } from "@/lib/selection/selectQuestions";
import {
  changeSkillStatus,
  createSkill,
  findSimilarSkills,
  listSkills,
} from "@/lib/admin/services/skills";
import { addSkillsToJobTitle } from "@/lib/admin/services/jobTitleSkills";

const prisma = new PrismaClient();

function pass(label: string, detail: string) {
  console.log(`[PASS] ${label} — ${detail}`);
}

async function main() {
  const ROLLBACK_SENTINEL = new Error("ROLLBACK_SKILLS_VERIFICATION");

  try {
    await prisma.$transaction(
      async (tx) => {
        const txDb = tx as unknown as PrismaClient;

        // 1. Seed & alias integrity check (seed rows only: created_by is null)
        const seedSkills = await tx.skill.findMany({
          where: { created_by: null },
          select: {
            id: true,
            name: true,
            normalizedName: true,
            publish_status: true,
            active: true,
          },
        });
        assert.equal(seedSkills.length, 362, "Expected 362 seed skills");
        assert.equal(
          seedSkills.every((s) => s.publish_status === "LIVE" && s.active),
          true,
          "All 362 seed skills must be LIVE and active"
        );
        const jtsCount = await tx.jobTitleSkill.count({
          where: {
            id: { startsWith: "jts-" },
            skill: { created_by: null },
            jobTitle: { created_by: null },
          },
        });
        assert.equal(jtsCount, 624, "Expected 624 seed job_title_skills rows");

        const normSet = new Set(seedSkills.map((s) => s.normalizedName));
        for (const [alias, target] of Object.entries(SKILL_ALIASES)) {
          assert(
            normSet.has(target),
            `Alias "${alias}" target "${target}" missing from DB skills`
          );
        }
        pass(
          "Seed & Alias Map",
          `362 LIVE skills, 624 job_title_skills, all ${Object.keys(SKILL_ALIASES).length} alias targets resolve`
        );

        // Fixture admins & candidate
        const addUser = await tx.profile.create({
          data: { id: "verify_sk_add_user", email: "sk-add@example.com" },
        });
        const fullUser = await tx.profile.create({
          data: { id: "verify_sk_full_user", email: "sk-full@example.com" },
        });
        const candUser = await tx.profile.create({
          data: { id: "verify_sk_cand_user", email: "sk-cand@example.com" },
        });

        const addOnlyAdmin: AdminUser = {
          userId: addUser.id,
          email: addUser.email,
          name: "Add Only",
          role: "ADMIN_ADD_ONLY",
        };
        const fullAdmin: AdminUser = {
          userId: fullUser.id,
          email: fullUser.email,
          name: "Full Admin",
          role: "ADMIN_FULL",
        };

        // 2. Alias collision & compact-key duplicate refused; short-name similarity does not warn
        let aliasRefused = false;
        try {
          await createSkill(addOnlyAdmin, { name: "ReactJS" }, txDb);
        } catch {
          aliasRefused = true;
        }
        assert.equal(aliasRefused, true, "ReactJS alias collision must be refused");

        let compactRefused = false;
        try {
          await createSkill(addOnlyAdmin, { name: "Node JS!" }, txDb);
        } catch {
          compactRefused = true;
        }
        assert.equal(compactRefused, true, "Compact-key collision must be refused");

        const shortSim = await findSimilarSkills(
          addOnlyAdmin,
          "Rust",
          undefined,
          txDb
        );
        assert.equal(shortSim.similar.length, 0, "Short name (<5) must not warn");
        pass(
          "Duplicates & Similarity",
          "ReactJS alias refused, compact-key collision refused, short-name similarity silent"
        );

        // 3. Add-only creates DRAFT skill; invisible to search, extraction, final-skills, question eligibility; visible after Go Live
        const draftSkill = await createSkill(
          addOnlyAdmin,
          { name: "Ziglang Verify" },
          txDb
        );
        assert.equal(draftSkill.publishStatus, "DRAFT");

        const searchBefore = await searchLiveSkills(
          { query: "Ziglang Verify" },
          tx
        );
        assert.equal(searchBefore.length, 0);

        const extractionPoolBefore = await tx.skill.findMany({
          where: liveSkill,
          select: { id: true, name: true, normalizedName: true },
        });
        const extractedBefore = extractSkillsDeterministic(
          "Experience with Ziglang Verify required",
          extractionPoolBefore
        );
        assert.equal(
          extractedBefore.matchedSkillIds.includes(draftSkill.id),
          false
        );

        // Attach to a LIVE question as its only skill and attach to a LIVE job title
        const liveJt = await tx.jobTitle.findFirst({
          where: { publish_status: "LIVE", active: true },
          include: { areaOfInterest: true },
        });
        assert(liveJt, "Need a LIVE seed job title");

        // Add-only cannot change links on a LIVE title
        let addOnlyBlockedOnLive = false;
        try {
          await addSkillsToJobTitle(
            addOnlyAdmin,
            liveJt.id,
            {
              skillIds: [draftSkill.id],
              expectedUpdatedAt: liveJt.updated_at
                ? liveJt.updated_at.toISOString()
                : null,
            },
            txDb
          );
        } catch {
          addOnlyBlockedOnLive = true;
        }
        assert.equal(addOnlyBlockedOnLive, true);

        // Full admin can attach skill to LIVE job title
        const jtsAfterAdd = await addSkillsToJobTitle(
          fullAdmin,
          liveJt.id,
          {
            skillIds: [draftSkill.id],
            expectedUpdatedAt: liveJt.updated_at
              ? liveJt.updated_at.toISOString()
              : null,
          },
          txDb
        );
        assert(
          jtsAfterAdd.items.some((i) => i.skillId === draftSkill.id),
          "Full admin attached skill to LIVE job title"
        );

        // Final-skills fallback query (core live skills) must exclude DRAFT skill
        const liveFallbackBefore = await tx.jobTitleSkill.findMany({
          where: { jobTitleId: liveJt.id, skill: { is: liveSkill } },
        });
        assert.equal(
          liveFallbackBefore.some((l) => l.skillId === draftSkill.id),
          false
        );

        // Create LIVE MCQ whose only skill is draftSkill
        const qDraftSkill = await tx.question.create({
          data: {
            id: "q-verify-draft-sk-only",
            questionText: "Ziglang Verify question",
            difficulty: "MEDIUM",
            publish_status: "LIVE",
            active: true,
            questionSkills: {
              create: { id: "qs-verify-sk-1", skillId: draftSkill.id },
            },
            question_areas: {
              create: { area_of_interest_id: liveJt.areaOfInterestId },
            },
          },
        });

        const selBefore = await selectQuestions(
          {
            userId: candUser.id,
            flow: "BASIC_SKILLS_MCQ",
            kind: "MCQ",
            categoryId: liveJt.areaOfInterest.categoryId,
            areaId: liveJt.areaOfInterestId,
            jobTitleId: liveJt.id,
            difficulty: "MEDIUM",
            requestedCount: 5,
            finalSkillIds: [draftSkill.id],
          },
          tx
        );
        assert.equal(
          selBefore.selectedQuestions.some((q) => q.libraryQuestionId === qDraftSkill.id),
          false,
          "Question with only DRAFT skill must not be selectable"
        );

        // Go Live -> becomes visible across search, extraction, final-skills, and question selection
        const liveSkillDto = await changeSkillStatus(
          fullAdmin,
          draftSkill.id,
          { action: "PUBLISH", expectedUpdatedAt: draftSkill.updatedAt },
          txDb
        );
        assert.equal(liveSkillDto.publishStatus, "LIVE");

        const searchAfter = await searchLiveSkills(
          { query: "Ziglang Verify" },
          tx
        );
        assert.equal(searchAfter.length, 1);

        const extractionPoolAfter = await tx.skill.findMany({
          where: liveSkill,
          select: { id: true, name: true, normalizedName: true },
        });
        const extractedAfter = extractSkillsDeterministic(
          "Experience with Ziglang Verify required",
          extractionPoolAfter
        );
        assert.equal(
          extractedAfter.matchedSkillIds.includes(draftSkill.id),
          true
        );

        const selAfter = await selectQuestions(
          {
            userId: candUser.id,
            flow: "BASIC_SKILLS_MCQ",
            kind: "MCQ",
            categoryId: liveJt.areaOfInterest.categoryId,
            areaId: liveJt.areaOfInterestId,
            jobTitleId: liveJt.id,
            difficulty: "MEDIUM",
            requestedCount: 5,
            finalSkillIds: [draftSkill.id],
          },
          tx
        );
        assert.equal(
          selAfter.selectedQuestions.some((q) => q.libraryQuestionId === qDraftSkill.id),
          true,
          "Question becomes selectable once its skill is LIVE"
        );
        pass(
          "DRAFT -> LIVE Visibility & Link Permissions",
          "Hidden across search/extraction/final-skills/selection while DRAFT; visible after Go Live; add-only blocked on LIVE title"
        );

        // 4. Archive skill -> question stops being selectable while existing assessment still loads
        const asmt = await tx.assessment.create({
          data: {
            id: "asmt-verify-sk-1",
            userId: candUser.id,
            flow: "BASIC_SKILLS_MCQ",
            mode: "MCQ",
            status: "IN_PROGRESS",
            categoryId: liveJt.areaOfInterest.categoryId,
            areaOfInterestId: liveJt.areaOfInterestId,
            jobTitleId: liveJt.id,
            difficulty: "MEDIUM",
            requestedCount: 1,
            assessmentQuestions: {
              create: {
                id: "aq-verify-sk-1",
                sequence: 1,
                kind: "MCQ",
                source: "LIBRARY",
                libraryQuestionId: qDraftSkill.id,
                skillId: draftSkill.id,
                snapshot: {
                  questionText: "Ziglang Verify question",
                  options: [],
                },
              },
            },
          },
        });

        await changeSkillStatus(
          fullAdmin,
          draftSkill.id,
          {
            action: "ARCHIVE",
            expectedUpdatedAt: liveSkillDto.updatedAt,
            confirmName: draftSkill.name,
          },
          txDb
        );

        const selArchived = await selectQuestions(
          {
            userId: candUser.id,
            flow: "BASIC_SKILLS_MCQ",
            kind: "MCQ",
            categoryId: liveJt.areaOfInterest.categoryId,
            areaId: liveJt.areaOfInterestId,
            jobTitleId: liveJt.id,
            difficulty: "MEDIUM",
            requestedCount: 5,
            finalSkillIds: [draftSkill.id],
          },
          tx
        );
        assert.equal(
          selArchived.selectedQuestions.some((q) => q.libraryQuestionId === qDraftSkill.id),
          false
        );

        const loadedAsmt = await tx.assessment.findUnique({
          where: { id: asmt.id },
          include: { assessmentQuestions: true },
        });
        assert(loadedAsmt && loadedAsmt.assessmentQuestions.length === 1);
        pass(
          "Archive Ineligibility & History",
          "Archiving sole LIVE skill makes question unselectable while existing assessment still loads"
        );

        throw ROLLBACK_SENTINEL;
      },
      { timeout: 30000, maxWait: 10000 }
    );
  } catch (err) {
    if (err !== ROLLBACK_SENTINEL) throw err;
  }

  // 5. List query count check for 25 and 100 rows
  let qCount = 0;
  const loggedPrisma = new PrismaClient({
    log: [{ emit: "event", level: "query" }],
  });
  loggedPrisma.$on("query", () => {
    qCount++;
  });
  const admin: AdminUser = {
    userId: "verify-admin",
    email: "verify@example.com",
    name: "Verify",
    role: "ADMIN_FULL",
  };

  qCount = 0;
  await listSkills(admin, { page: 1, pageSize: 25 }, loggedPrisma);
  const count25 = qCount;

  qCount = 0;
  await listSkills(admin, { page: 1, pageSize: 100 }, loggedPrisma);
  const count100 = qCount;

  await loggedPrisma.$disconnect();
  assert.equal(count25, count100);
  pass("Constant Query Count", `listSkills page25=${count25}, page100=${count100}`);

  console.log("ALL ADMIN SKILLS VERIFICATIONS PASSED.");
}

main()
  .catch((err) => {
    console.error("[FAIL]", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
