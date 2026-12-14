import { PrismaClient } from "@prisma/client";
import {
  getCoverageOverview,
  listAreaCoverage,
  listRoleCoverage,
  listSkillCoverage,
  publishRolePackage,
} from "@/lib/admin/services/coverage";
import { liveMcqQuestion, liveSkill } from "@/lib/catalog/visibility";
import type { AdminUser } from "@/lib/admin/auth";

const prisma = new PrismaClient();

const ADMIN: AdminUser = {
  userId: "verify-cov-admin",
  email: "verify-cov@example.com",
  name: "Verify Coverage",
  role: "ADMIN_FULL",
};

function assert(cond: unknown, msg: string) {
  if (!cond) {
    console.log(`FAIL: ${msg}`);
    process.exitCode = 1;
    throw new Error(msg);
  }
  console.log(`PASS: ${msg}`);
}

async function main() {
  // 1. Seed GENERAL area pool counts (created_by IS NULL)
  const expectedGeneral: Record<string, [number, number, number]> = {
    Aptitude: [2, 5, 2],
    "Logical Reasoning": [3, 7, 4],
    "Pattern Recognition": [3, 4, 3],
    "Quantitative Ability": [4, 7, 4],
    "Verbal Ability": [4, 6, 2],
  };

  const seedGeneral = await prisma.$queryRaw<
    Array<{ name: string; easy: bigint; medium: bigint; hard: bigint }>
  >`
    select
      a.name,
      count(distinct q.id) filter (where q.difficulty = 'EASY')::bigint as easy,
      count(distinct q.id) filter (where q.difficulty = 'MEDIUM')::bigint as medium,
      count(distinct q.id) filter (where q.difficulty = 'HARD')::bigint as hard
    from areas_of_interest a
    left join question_areas qa on qa.area_of_interest_id = a.id
    left join questions q on q.id = qa.question_id and q.created_by is null and q.publish_status = 'LIVE' and q.active = true
    where a.created_by is null and a.assessment_classification = 'GENERAL'
    group by a.id, a.name
  `;
  for (const row of seedGeneral) {
    const exp = expectedGeneral[row.name];
    if (exp) {
      assert(
        Number(row.easy) === exp[0] &&
          Number(row.medium) === exp[1] &&
          Number(row.hard) === exp[2],
        `Seed GENERAL area ${row.name} = ${row.easy}/${row.medium}/${row.hard} (expected ${exp.join("/")})`
      );
    }
  }

  // 2. Total eligible seed MCQ and zero-question seed skills
  const eligibleSeedMcq = await prisma.question.count({
    where: { created_by: null, ...liveMcqQuestion },
  });
  console.log(`INFO: Eligible seed MCQ count = ${eligibleSeedMcq}`);
  assert(eligibleSeedMcq === 556, `Eligible seed MCQ count is 556 (got ${eligibleSeedMcq})`);

  const seedSkillsZero = await prisma.$queryRaw<Array<{ cnt: bigint }>>`
    select count(*)::bigint as cnt
    from skills s
    where s.created_by is null
      and not exists (
        select 1 from question_skills qs
        join questions q on q.id = qs.question_id
        where qs.skill_id = s.id and q.publish_status = 'LIVE' and q.active = true
      )
      and not exists (
        select 1 from coding_question_skills cqs
        join coding_questions cq on cq.id = cqs.coding_question_id
        where cqs.skill_id = s.id and cq.publish_status = 'LIVE' and cq.active = true
      )
  `;
  console.log(`INFO: Seed skills with 0 LIVE questions = ${seedSkillsZero[0]?.cnt ?? 0}`);

  // 3. Parity test against real selection query logic (no AI, no 30-day history)
  const rolesPage = await listRoleCoverage(ADMIN, { status: "LIVE", page: 1 });
  const sampleRoles = rolesPage.items.slice(0, 6);
  for (const r of sampleRoles) {
    if (r.assessmentFlow === "CODING") {
      const liveSkillLinks = await prisma.jobTitleSkill.findMany({
        where: { jobTitleId: r.id, skill: { is: liveSkill } },
        select: { skillId: true },
      });
      const jdSkillLinks = await prisma.jdSkill.findMany({
        where: {
          jobDescription: { jobTitleId: r.id, createdByUserId: null, publish_status: "LIVE", active: true },
          skill: { is: liveSkill },
        },
        select: { skillId: true },
      });
      const poolIds = Array.from(
        new Set([...liveSkillLinks, ...jdSkillLinks].map((x) => x.skillId))
      );
      const engineCodingCount = await prisma.codingQuestion.count({
        where: {
          publish_status: "LIVE",
          active: true,
          language: { in: ["javascript", "python"], mode: "insensitive" },
          codingQuestionSkills: { some: { skillId: { in: poolIds }, skill: { is: liveSkill } } },
        },
      });
      assert(
        engineCodingCount === r.relevantCodingCount,
        `Parity CODING ${r.name}: coverage=${r.relevantCodingCount}, engine=${engineCodingCount}`
      );
    } else {
      const liveSkillLinks = await prisma.jobTitleSkill.findMany({
        where: { jobTitleId: r.id, skill: { is: liveSkill } },
        select: { skillId: true },
      });
      const jdSkillLinks = await prisma.jdSkill.findMany({
        where: {
          jobDescription: { jobTitleId: r.id, createdByUserId: null, publish_status: "LIVE", active: true },
          skill: { is: liveSkill },
        },
        select: { skillId: true },
      });
      const poolIds = Array.from(
        new Set([...liveSkillLinks, ...jdSkillLinks].map((x) => x.skillId))
      );
      const engineAvailMedium = await prisma.question.count({
        where: {
          difficulty: "MEDIUM",
          ...liveMcqQuestion,
          OR: [
            { questionSkills: { some: { skillId: { in: poolIds }, skill: { is: liveSkill } } } },
            { question_job_titles: { some: { job_title_id: r.id } } },
            { question_areas: { some: { area_of_interest_id: r.areaId } } },
          ],
        },
      });
      assert(
        engineAvailMedium === r.availableMcq.medium,
        `Parity MCQ MEDIUM ${r.name}: available=${r.availableMcq.medium}, engine=${engineAvailMedium}`
      );
    }
  }

  // 4. Performance timing on real DB
  const t0 = Date.now();
  await getCoverageOverview(ADMIN);
  console.log(`TIMING overview: ${Date.now() - t0}ms`);
  const t1 = Date.now();
  await listRoleCoverage(ADMIN, { page: 1 });
  console.log(`TIMING roles(50): ${Date.now() - t1}ms`);
  const t2 = Date.now();
  await listSkillCoverage(ADMIN, { page: 1 });
  console.log(`TIMING skills(50): ${Date.now() - t2}ms`);
  const t3 = Date.now();
  await listAreaCoverage(ADMIN);
  console.log(`TIMING areas: ${Date.now() - t3}ms`);

  // 5. Rolled-back fixture: NOT_READY -> USABLE -> READY
  try {
    await prisma.$transaction(async (tx) => {
      const ts = Date.now();
      const catId = `cat-cov-${ts}`;
      const areaId = `area-cov-${ts}`;
      const jobId = `job-cov-${ts}`;
      const skId = `skill-cov-${ts}`;

      await tx.category.create({
        data: { id: catId, name: `CovCat ${ts}`, slug: catId, kind: "JOB_TRACK", publish_status: "LIVE", active: true },
      });
      await tx.areaOfInterest.create({
        data: { id: areaId, categoryId: catId, name: `CovArea ${ts}`, slug: areaId, assessmentClassification: "ROLE_BASED", publish_status: "LIVE", active: true },
      });
      await tx.jobTitle.create({
        data: { id: jobId, areaOfInterestId: areaId, name: `CovJob ${ts}`, slug: jobId, assessmentFlow: "BASIC_SKILLS_MCQ", publish_status: "DRAFT", active: true },
      });
      await tx.skill.create({
        data: { id: skId, name: `CovSkill ${ts}`, normalizedName: `covskill ${ts}`, slug: skId, publish_status: "LIVE", active: true },
      });
      await tx.jobTitleSkill.create({
        data: { id: `jts-cov-${ts}`, jobTitleId: jobId, skillId: skId },
      });

      const r0 = (await listRoleCoverage(ADMIN, { status: "DRAFT", search: `CovJob ${ts}`, page: 1 }, tx)).items[0];
      assert(r0?.state === "NOT_READY", "Fixture role starts NOT_READY");

      // Add 10 MEDIUM + 20 EASY -> USABLE
      await tx.question.createMany({
        data: Array.from({ length: 30 }, (_, i) => ({
          id: `q-cov-${ts}-${i}`,
          questionText: `Cov question ${i}`,
          difficulty: i < 10 ? "MEDIUM" : "EASY",
          source: "LIBRARY",
          publish_status: "LIVE",
          active: true,
        })),
      });
      await tx.questionSkill.createMany({
        data: Array.from({ length: 30 }, (_, i) => ({
          id: `qs-cov-${ts}-${i}`,
          questionId: `q-cov-${ts}-${i}`,
          skillId: skId,
        })),
      });
      const r1 = (await listRoleCoverage(ADMIN, { status: "DRAFT", search: `CovJob ${ts}`, page: 1 }, tx)).items[0];
      assert(r1?.state === "USABLE", "Fixture role moves to USABLE at 20E/10M/0H");

      // Add 10 HARD -> READY
      await tx.question.createMany({
        data: Array.from({ length: 10 }, (_, idx) => {
          const i = idx + 30;
          return {
            id: `q-cov-${ts}-${i}`,
            questionText: `Cov question ${i}`,
            difficulty: "HARD",
            source: "LIBRARY",
            publish_status: "LIVE",
            active: true,
          };
        }),
      });
      await tx.questionSkill.createMany({
        data: Array.from({ length: 10 }, (_, idx) => {
          const i = idx + 30;
          return {
            id: `qs-cov-${ts}-${i}`,
            questionId: `q-cov-${ts}-${i}`,
            skillId: skId,
          };
        }),
      });
      const r2 = (await listRoleCoverage(ADMIN, { status: "DRAFT", search: `CovJob ${ts}`, page: 1 }, tx)).items[0];
      assert(r2?.state === "READY", "Fixture role moves to READY at 20E/10M/10H");

      // Force rollback
      throw new Error("ROLLBACK_OK");
    }, { timeout: 30000 });
  } catch (err: unknown) {
    if (!(err instanceof Error) || err.message !== "ROLLBACK_OK") throw err;
  }
  console.log("PASS: rolled back fixture transaction cleanly");

  // Ensure publishRolePackage is referenced cleanly
  assert(typeof publishRolePackage === "function", "publishRolePackage exported");
}

main()
  .catch((err) => {
    console.error("Verification failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
