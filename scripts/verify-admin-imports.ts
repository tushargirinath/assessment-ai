import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { prisma } from "../lib/db";
import {
  commitImport,
  undoImport,
  validateImport,
} from "../lib/admin/services/imports";
import { changeQuestionStatus } from "../lib/admin/services/questions";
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
  // 1. Seed checks (created_by IS NULL)
  const [seedMcq, seedCoding, seedJd] = await Promise.all([
    prisma.question.count({ where: { created_by: null } }),
    prisma.codingQuestion.count({ where: { created_by: null } }),
    prisma.jobDescription.count({
      where: { created_by: null, createdByUserId: null },
    }),
  ]);
  if (seedMcq === 556) pass(`seed MCQs unchanged (${seedMcq})`);
  else fail("seed MCQs", `expected 556, got ${seedMcq}`);

  if (seedCoding === 51) pass(`seed coding unchanged (${seedCoding})`);
  else fail("seed coding", `expected 51, got ${seedCoding}`);

  if (seedJd === 67) pass(`seed library JDs unchanged (${seedJd})`);
  else fail("seed JDs", `expected 67, got ${seedJd}`);

  // 2. Rolled-back transaction checks
  const suffix = Date.now().toString(36);
  try {
    await prisma.$transaction(
      async (tx) => {
        const addUserId = `verify-imp-add-${suffix}`;
        const fullUserId = `verify-imp-full-${suffix}`;
        const candUserId = `verify-imp-cand-${suffix}`;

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

        const liveSkill = await tx.skill.create({
          data: {
            id: `skill-imp-${suffix}`,
            name: `ImpSkill ${suffix}`,
            normalizedName: `impskill ${suffix}`,
            slug: `impskill-${suffix}`,
            publish_status: "LIVE",
            active: true,
          },
        });

        // CSV with 2 valid rows + 1 error row
        const csvText = [
          "question_text,option_a,option_b,option_c,option_d,correct_option,difficulty,skills",
          `"Imported valid Q1 ${suffix}?",A1,B1,C1,D1,A,Easy,${liveSkill.name}`,
          `"Imported valid Q2 ${suffix}?",A2,B2,C2,D2,B,Easy,${liveSkill.name}`,
          `"Short",A3,B3,C3,D3,A,Easy,${liveSkill.name}`,
        ].join("\n");
        const buf = Buffer.from(csvText, "utf8");

        const val = await validateImport(
          addAdmin,
          {
            kind: "MCQ",
            fileName: "verify.csv",
            buffer: buf,
            options: { skipDuplicates: true, createMissingSkills: false },
            enforceRateLimit: false,
          },
          tx
        );

        if (val.validRows === 2 && val.errorRows === 1) {
          pass("validateImport separates 2 valid rows and 1 error row");
        } else {
          fail("validateImport counts", JSON.stringify(val));
        }

        const committed = await commitImport(
          addAdmin,
          {
            jobId: val.jobId,
            fileName: "verify.csv",
            buffer: buf,
            options: { skipDuplicates: true, createMissingSkills: false },
            enforceRateLimit: false,
          },
          tx
        );

        if (committed.createdCount === 2) {
          pass("commitImport created only the 2 valid rows as DRAFT");
        } else {
          fail("commitImport count", String(committed.createdCount));
        }

        // Candidate selection must NOT pick DRAFT imported questions
        const sel = await selectQuestions(
          {
            userId: candUserId,
            flow: "BASIC_SKILLS_MCQ",
            categoryId: "cat-1",
            areaId: "area-1",
            difficulty: "EASY",
            requestedCount: 5,
            finalSkillIds: [liveSkill.id],
          },
          tx
        );
        if (sel.selectedQuestions.length === 0) {
          pass("imported DRAFT questions are invisible to candidate selection");
        } else {
          fail("imported DRAFT leaked into selection");
        }

        // Publish one row -> it must survive undoImport
        const firstId = committed.createdIds[0];
        const firstQ = await tx.question.findUnique({ where: { id: firstId } });
        await changeQuestionStatus(
          fullAdmin,
          firstId,
          {
            kind: "MCQ",
            action: "PUBLISH",
            expectedUpdatedAt: firstQ?.updated_at?.toISOString() ?? null,
          },
          tx
        );

        const undoRes = await undoImport(addAdmin, val.jobId, tx);
        if (
          undoRes.deletedRowsCount === 1 &&
          undoRes.keptRows.length === 1 &&
          undoRes.keptRows[0].id === firstId
        ) {
          pass("undoImport deleted DRAFT row and kept published row");
        } else {
          fail("undoImport", JSON.stringify(undoRes));
        }

        // Smart Import full chain scenario (Category -> Area -> JobTitle -> Skill -> Questions) + idempotent re-run + reverse-order undo
        const chainCsv =
          "Kind,Question,OptionA,OptionB,OptionC,OptionD,Answer,Difficulty,SkillTags,JobTitleTags,AreaTags,Category\n" +
          `MCQ,"Smart chain question 1 (${suffix})?",Opt1,Opt2,Opt3,Opt4,A,Easy,ChainSkill-${suffix},ChainRole-${suffix},ChainArea-${suffix},ChainCat-${suffix}\n` +
          `MCQ,"Smart chain question 2 (${suffix})?",Opt1,Opt2,Opt3,Opt4,B,Medium,ChainSkill-${suffix},ChainRole-${suffix},ChainArea-${suffix},ChainCat-${suffix}\n`;
        const chainBuf = Buffer.from(chainCsv, "utf8");
        const chainVal = await validateImport(
          fullAdmin,
          {
            kind: "QUESTIONS",
            fileName: `chain-${suffix}.csv`,
            buffer: chainBuf,
            options: { skipDuplicates: true, createMissingSkills: true },
            enforceRateLimit: false,
          },
          tx
        );
        if (chainVal.validRows === 2 && chainVal.smartPlan?.isAllAutomatic) {
          pass("Smart Import chain validated cleanly");
        } else {
          fail("Smart Import chain validation", JSON.stringify(chainVal.smartPlan));
        }

        const chainCommit = await commitImport(
          fullAdmin,
          {
            jobId: chainVal.jobId,
            fileName: `chain-${suffix}.csv`,
            buffer: chainBuf,
            options: {
              skipDuplicates: true,
              createMissingSkills: true,
              linkSkillsToJobTitles: true,
            },
            enforceRateLimit: false,
          },
          tx
        );
        if (
          chainCommit.createdCount === 2 &&
          chainCommit.categoriesCreatedCount === 1 &&
          chainCommit.areasCreatedCount === 1 &&
          chainCommit.jobTitlesCreatedCount === 1 &&
          chainCommit.skillsCreatedCount === 1
        ) {
          pass("Smart Import chain created Category -> Area -> JobTitle -> Skill -> Questions as DRAFT");
        } else {
          fail("Smart Import chain commit", JSON.stringify(chainCommit));
        }

        // Idempotent re-run resolves to the newly created draft entities (0 new catalog entities)
        const rerunVal = await validateImport(
          fullAdmin,
          {
            kind: "QUESTIONS",
            fileName: `chain-rerun-${suffix}.csv`,
            buffer: chainBuf,
            options: { skipDuplicates: true, createMissingSkills: true },
            enforceRateLimit: false,
          },
          tx
        );
        if (rerunVal.smartPlan?.createNewCount === 0 && rerunVal.skippedDuplicates === 2) {
          pass("Smart Import idempotent re-run reused created drafts without duplicates");
        } else {
          fail("Smart Import idempotent re-run", JSON.stringify(rerunVal.smartPlan));
        }

        const chainUndo = await undoImport(fullAdmin, chainVal.jobId, tx);
        if (
          chainUndo.deletedRowsCount === 2 &&
          chainUndo.deletedSkillsCount === 1 &&
          chainUndo.deletedJobTitlesCount === 1 &&
          chainUndo.deletedAreasCount === 1 &&
          chainUndo.deletedCategoriesCount === 1
        ) {
          pass("Smart Import reverse-order undo removed entire unreferenced draft chain");
        } else {
          fail("Smart Import reverse-order undo", JSON.stringify(chainUndo));
        }

        throw new RollbackSentinel();
      },
      { timeout: 60_000, maxWait: 10_000 }
    );
  } catch (err) {
    if (!(err instanceof RollbackSentinel)) {
      console.error(err);
      process.exit(1);
    }
  }

  pass("transaction rolled back cleanly");

  // 3. Benchmark timings & query counts for 50, 200, 500 rows (validate + commit, rolled back)
  const p = new PrismaClient({ log: [{ emit: "event", level: "query" }] });
  let qCount = 0;
  p.$on("query", () => {
    qCount++;
  });
  const benchUserId = `verify-bench-${suffix}`;
  const benchAdmin = {
    id: `adm-${benchUserId}`,
    userId: benchUserId,
    email: `${benchUserId}@example.com`,
    name: "Bench",
    role: "ADMIN_FULL" as const,
  };
  for (const n of [50, 100, 200, 500]) {
    const header =
      "question_text,option_a,option_b,option_c,option_d,correct_option,difficulty,skills\n";
    const rows = Array.from(
      { length: n },
      (_, i) => `"Bench question ${n}-${i} text?",A,B,C,D,A,Easy,JavaScript`
    ).join("\n");
    const buf = Buffer.from(header + rows, "utf8");
    try {
      await p.$transaction(
        async (tx) => {
          await tx.profile.create({
            data: { id: benchUserId, email: benchAdmin.email },
          });
          const tVal = Date.now();
          qCount = 0;
          const valRes = await validateImport(
            benchAdmin,
            {
              kind: "MCQ",
              fileName: `bench-${n}.csv`,
              buffer: buf,
              options: { skipDuplicates: true, createMissingSkills: false },
              enforceRateLimit: false,
            },
            tx
          );
          const valMs = Date.now() - tVal;
          const valQueries = qCount;

          const tCom = Date.now();
          qCount = 0;
          await commitImport(
            benchAdmin,
            {
              jobId: valRes.jobId,
              fileName: `bench-${n}.csv`,
              buffer: buf,
              options: { skipDuplicates: true, createMissingSkills: false },
              enforceRateLimit: false,
            },
            tx
          );
          const comMs = Date.now() - tCom;
          const comQueries = qCount;

          console.log(
            `BENCH ${n} rows -> validate: ${valMs}ms (${valQueries} queries), commit: ${comMs}ms (${comQueries} queries)`
          );
        throw new RollbackSentinel();
        },
        { timeout: 60_000, maxWait: 10_000 }
      );
    } catch (e) {
      if (!(e instanceof RollbackSentinel)) throw e;
    }
  }
  await p.$disconnect();
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
