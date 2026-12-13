import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { prisma } from "../lib/db";
import {
  changeQuestionStatus,
  createCodingQuestion,
  createMcqQuestion,
  getQuestionImpact,
  listQuestions,
} from "../lib/admin/services/questions";
import { createSkill, changeSkillStatus } from "../lib/admin/services/skills";
import { selectQuestions } from "../lib/selection/selectQuestions";

class RollbackSentinel extends Error {
  constructor() {
    super("ROLLBACK_SENTINEL");
  }
}

function pass(name: string) {
  console.log(`PASS: ${name}`);
}

function fail(name: string, detail?: string): never {
  console.error(`FAIL: ${name}${detail ? ` - ${detail}` : ""}`);
  process.exit(1);
}

async function main() {
  // 1. Seed checks (outside tx, read-only, created_by IS NULL)
  const [seedMcqCount, seedOptionCount, seedCodingCount, seedTestCaseCount] =
    await Promise.all([
      prisma.question.count({ where: { created_by: null } }),
      prisma.questionOption.count({
        where: { question: { created_by: null } },
      }),
      prisma.codingQuestion.count({ where: { created_by: null } }),
      prisma.codingTestCase.count({
        where: { codingQuestion: { created_by: null } },
      }),
    ]);

  if (seedMcqCount === 556) pass(`seed MCQs unchanged (${seedMcqCount})`);
  else fail("seed MCQs count", `expected 556, got ${seedMcqCount}`);

  if (seedOptionCount === 2224) pass(`seed options unchanged (${seedOptionCount})`);
  else fail("seed options count", `expected 2224, got ${seedOptionCount}`);

  if (seedCodingCount === 51) pass(`seed coding questions unchanged (${seedCodingCount})`);
  else fail("seed coding count", `expected 51, got ${seedCodingCount}`);

  if (seedTestCaseCount === 255) pass(`seed coding test cases unchanged (${seedTestCaseCount})`);
  else fail("seed coding test cases count", `expected 255, got ${seedTestCaseCount}`);

  // 2. Rolled-back transaction checks
  const suffix = Date.now().toString(36);
  try {
    await prisma.$transaction(async (tx) => {
      const addUserId = `verify-q-add-${suffix}`;
      const fullUserId = `verify-q-full-${suffix}`;
      const candUserId = `verify-q-cand-${suffix}`;

      await tx.profile.createMany({
        data: [
          { id: addUserId, email: `${addUserId}@example.com` },
          { id: fullUserId, email: `${fullUserId}@example.com` },
          { id: candUserId, email: `${candUserId}@example.com` },
        ],
      });

      await tx.admins.createMany({
        data: [
          {
            id: `adm-${addUserId}`,
            user_id: addUserId,
            email: `${addUserId}@example.com`,
            role: "ADMIN_ADD_ONLY",
          },
          {
            id: `adm-${fullUserId}`,
            user_id: fullUserId,
            email: `${fullUserId}@example.com`,
            role: "ADMIN_FULL",
          },
        ],
      });

      const addAdmin = {
        id: `adm-${addUserId}`,
        userId: addUserId,
        email: `${addUserId}@example.com`,
        name: "Add Admin",
        role: "ADMIN_ADD_ONLY" as const,
      };
      const fullAdmin = {
        id: `adm-${fullUserId}`,
        userId: fullUserId,
        email: `${fullUserId}@example.com`,
        name: "Full Admin",
        role: "ADMIN_FULL" as const,
      };

      // Create a DRAFT skill
      const draftSkill = await createSkill(
        addAdmin,
        { name: `VerifySkill ${suffix}` },
        tx
      );

      // Add-only creates a DRAFT MCQ attached to draftSkill
      const draftMcq = await createMcqQuestion(
        addAdmin,
        {
          kind: "MCQ",
          questionText: `Verify MCQ ${suffix}: what does <div> render as?`,
          difficulty: "EASY",
          options: [
            { optionKey: "A", text: "Block container", isCorrect: true },
            { optionKey: "B", text: "Inline span", isCorrect: false },
            { optionKey: "C", text: "Script tag", isCorrect: false },
            { optionKey: "D", text: "Table row", isCorrect: false },
          ],
          skillIds: [draftSkill.id],
        },
        "MANUAL",
        tx
      );

      if (draftMcq.publishStatus === "DRAFT" && draftMcq.createdBy === addUserId) {
        pass("add-only creates DRAFT MCQ with created_by set");
      } else {
        fail("add-only DRAFT MCQ creation");
      }

      // Candidate selection must NOT pick DRAFT MCQ
      const sel1 = await selectQuestions(
        {
          userId: candUserId,
          flow: "BASIC_SKILLS_MCQ",
          categoryId: "cat-1",
          areaId: "area-1",
          difficulty: "EASY",
          requestedCount: 5,
          finalSkillIds: [draftSkill.id],
        },
        tx
      );
      if (sel1.selectedQuestions.length === 0) {
        pass("DRAFT MCQ hidden from candidate selection");
      } else {
        fail("DRAFT MCQ leaked into selection");
      }

      // Publish MCQ while its only skill is still DRAFT -> still ineligible
      const liveMcq = await changeQuestionStatus(
        fullAdmin,
        draftMcq.id,
        { kind: "MCQ", action: "PUBLISH", expectedUpdatedAt: draftMcq.updatedAt },
        tx
      );
      const sel2 = await selectQuestions(
        {
          userId: candUserId,
          flow: "BASIC_SKILLS_MCQ",
          categoryId: "cat-1",
          areaId: "area-1",
          difficulty: "EASY",
          requestedCount: 5,
          finalSkillIds: [draftSkill.id],
        },
        tx
      );
      if (sel2.selectedQuestions.length === 0) {
        pass("LIVE MCQ with only DRAFT skill is not selected");
      } else {
        fail("LIVE MCQ with only DRAFT skill was selected");
      }

      // Publish the skill -> now MCQ is eligible and selected
      await changeSkillStatus(
        fullAdmin,
        draftSkill.id,
        { action: "PUBLISH", expectedUpdatedAt: draftSkill.updatedAt },
        tx
      );
      const sel3 = await selectQuestions(
        {
          userId: candUserId,
          flow: "BASIC_SKILLS_MCQ",
          categoryId: "cat-1",
          areaId: "area-1",
          difficulty: "EASY",
          requestedCount: 5,
          finalSkillIds: [draftSkill.id],
        },
        tx
      );
      if (sel3.selectedQuestions.some((q) => q.libraryQuestionId === liveMcq.id)) {
        pass("LIVE MCQ with LIVE skill is selected");
      } else {
        fail("LIVE MCQ with LIVE skill was not selected");
      }

      // Create unverified coding question -> publishing must fail
      const draftCq = await createCodingQuestion(
        addAdmin,
        {
          kind: "CODING",
          title: `Verify Coding ${suffix}`,
          problemStatement: "Return the sum of two numbers a and b.",
          difficulty: "EASY",
          language: "javascript",
          functionName: "addNums",
          testCases: [
            { name: "p1", input: "[1,2]", expectedOutput: "3", visibility: "PUBLIC" },
            { name: "p2", input: "[0,0]", expectedOutput: "0", visibility: "PUBLIC" },
            { name: "h1", input: "[2,3]", expectedOutput: "5", visibility: "HIDDEN" },
            { name: "h2", input: "[4,5]", expectedOutput: "9", visibility: "HIDDEN" },
          ],
          skillIds: [draftSkill.id],
        },
        tx
      );

      let publishBlocked = false;
      try {
        await changeQuestionStatus(
          fullAdmin,
          draftCq.id,
          { kind: "CODING", action: "PUBLISH", expectedUpdatedAt: draftCq.updatedAt },
          tx
        );
      } catch {
        publishBlocked = true;
      }
      if (publishBlocked) pass("unverified coding question Go Live is blocked");
      else fail("unverified coding question was allowed to Go Live");

      // Archive MCQ -> hidden from selection, impact works
      const impact = await getQuestionImpact(fullAdmin, liveMcq.id, "MCQ", tx);
      if (impact.skillPoolImpact.length === 1) {
        pass("getQuestionImpact returns grouped skill pool counts");
      } else {
        fail("getQuestionImpact failed");
      }

      await changeQuestionStatus(
        fullAdmin,
        liveMcq.id,
        { kind: "MCQ", action: "ARCHIVE", expectedUpdatedAt: liveMcq.updatedAt },
        tx
      );
      const sel4 = await selectQuestions(
        {
          userId: candUserId,
          flow: "BASIC_SKILLS_MCQ",
          categoryId: "cat-1",
          areaId: "area-1",
          difficulty: "EASY",
          requestedCount: 5,
          finalSkillIds: [draftSkill.id],
        },
        tx
      );
      if (sel4.selectedQuestions.length === 0) {
        pass("archived MCQ hidden from candidate selection");
      } else {
        fail("archived MCQ leaked into selection");
      }

      // List pagination works
      const page25 = await listQuestions(fullAdmin, { page: 1, pageSize: 25 }, tx);
      const page100 = await listQuestions(fullAdmin, { page: 1, pageSize: 100 }, tx);
      if (page25.items.length === 25 && page100.items.length === 100) {
        pass("listQuestions paginates cleanly at 25 and 100");
      } else {
        fail("listQuestions pagination mismatch");
      }

      throw new RollbackSentinel();
    }, { timeout: 60_000, maxWait: 10_000 });
  } catch (err) {
    if (!(err instanceof RollbackSentinel)) {
      console.error(err);
      process.exit(1);
    }
  }

  pass("transaction rolled back cleanly");

  // 3. Constant query count check against real DB (25 vs 50 vs 100)
  const qClient = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
  let qCount = 0;
  qClient.$on("query", () => {
    qCount++;
  });
  const countAdmin = {
    id: "verify-qcount",
    userId: "verify-qcount",
    email: "qcount@example.com",
    name: "QCount",
    role: "ADMIN_FULL" as const,
  };
  qCount = 0;
  await listQuestions(countAdmin, { page: 1, pageSize: 25 }, qClient);
  const c25 = qCount;
  qCount = 0;
  await listQuestions(countAdmin, { page: 1, pageSize: 50 }, qClient);
  const c50 = qCount;
  qCount = 0;
  await listQuestions(countAdmin, { page: 1, pageSize: 100 }, qClient);
  const c100 = qCount;
  await qClient.$disconnect();

  if (c25 === c50 && c50 === c100) {
    pass(`listQuestions query count constant across 25/50/100 (${c25})`);
  } else {
    fail("listQuestions query count grew with pageSize", `25=${c25}, 50=${c50}, 100=${c100}`);
  }

  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
