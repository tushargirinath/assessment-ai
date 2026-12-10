import { PrismaClient } from "@prisma/client";
import {
  getCandidateJdById,
  getCandidateJdsForJobTitle,
  getLiveAreaBySlug,
  getLiveCategories,
  getLiveJobTitleBySlug,
  searchLiveSkills,
  validateLiveSetupChain,
} from "../lib/catalog/queries";
import { selectQuestions } from "../lib/selection/selectQuestions";

const prisma = new PrismaClient();

interface Check {
  name: string;
  passed: boolean;
  detail: string;
}

async function main() {
  const checks: Check[] = [];
  const ts = Date.now();

  // ---------------------------------------------------------------------------
  // Part 1: Transactional Fixture Tests (Rolled Back Cleanly)
  // ---------------------------------------------------------------------------
  try {
    await prisma.$transaction(async (tx) => {
      const userA = `vis_user_a_${ts}`;
      const userB = `vis_user_b_${ts}`;

      await tx.profile.createMany({
        data: [
          { id: userA, email: `${userA}@example.com` },
          { id: userB, email: `${userB}@example.com` },
        ],
      });

      const draftCatId = `cat_draft_${ts}`;
      const liveCatId = `cat_live_${ts}`;
      const liveAreaUnderDraftCatId = `area_under_draft_cat_${ts}`;
      const draftAreaId = `area_draft_${ts}`;
      const liveAreaId = `area_live_${ts}`;
      const draftJobId = `job_draft_${ts}`;
      const archivedJobId = `job_arch_${ts}`;
      const liveJobId = `job_live_${ts}`;
      const draftSkillId = `skill_draft_${ts}`;
      const liveSkillId = `skill_live_${ts}`;

      // 1. DRAFT category with a LIVE area
      await tx.category.create({
        data: {
          id: draftCatId,
          name: `Draft Cat ${ts}`,
          slug: `draft-cat-${ts}`,
          publish_status: "DRAFT",
          active: true,
        },
      });
      await tx.areaOfInterest.create({
        data: {
          id: liveAreaUnderDraftCatId,
          categoryId: draftCatId,
          name: `Live Area Under Draft Cat ${ts}`,
          slug: `live-area-draft-cat-${ts}`,
          assessmentClassification: "ROLE_BASED",
          publish_status: "LIVE",
          active: true,
        },
      });

      // 2. LIVE category with DRAFT area and LIVE area
      await tx.category.create({
        data: {
          id: liveCatId,
          name: `Live Cat ${ts}`,
          slug: `live-cat-${ts}`,
          publish_status: "LIVE",
          active: true,
        },
      });
      await tx.areaOfInterest.create({
        data: {
          id: draftAreaId,
          categoryId: liveCatId,
          name: `Draft Area ${ts}`,
          slug: `draft-area-${ts}`,
          assessmentClassification: "ROLE_BASED",
          publish_status: "DRAFT",
          active: true,
        },
      });
      await tx.areaOfInterest.create({
        data: {
          id: liveAreaId,
          categoryId: liveCatId,
          name: `Live Area ${ts}`,
          slug: `live-area-${ts}`,
          assessmentClassification: "ROLE_BASED",
          publish_status: "LIVE",
          active: true,
        },
      });

      // 3. LIVE area with DRAFT job title, archived job title, and LIVE job title
      await tx.jobTitle.create({
        data: {
          id: draftJobId,
          areaOfInterestId: liveAreaId,
          name: `Draft Job ${ts}`,
          slug: `draft-job-${ts}`,
          assessmentFlow: "BASIC_SKILLS_MCQ",
          publish_status: "DRAFT",
          active: true,
        },
      });
      await tx.jobTitle.create({
        data: {
          id: archivedJobId,
          areaOfInterestId: liveAreaId,
          name: `Archived Job ${ts}`,
          slug: `archived-job-${ts}`,
          assessmentFlow: "BASIC_SKILLS_MCQ",
          publish_status: "LIVE",
          active: false,
          archived_at: new Date(),
        },
      });
      await tx.jobTitle.create({
        data: {
          id: liveJobId,
          areaOfInterestId: liveAreaId,
          name: `Live Job ${ts}`,
          slug: `live-job-${ts}`,
          assessmentFlow: "BASIC_SKILLS_MCQ",
          publish_status: "LIVE",
          active: true,
        },
      });

      // 4. DRAFT skill & LIVE skill
      await tx.skill.create({
        data: {
          id: draftSkillId,
          name: `DraftSkill_${ts}`,
          normalizedName: `draftskill_${ts}`,
          slug: `draftskill-${ts}`,
          areaOfInterestId: liveAreaId,
          publish_status: "DRAFT",
          active: true,
        },
      });
      await tx.skill.create({
        data: {
          id: liveSkillId,
          name: `LiveSkill_${ts}`,
          normalizedName: `liveskill_${ts}`,
          slug: `liveskill-${ts}`,
          areaOfInterestId: liveAreaId,
          publish_status: "LIVE",
          active: true,
        },
      });

      // Link skills to draftJobId to verify DRAFT job title hides its skills too
      await tx.jobTitleSkill.createMany({
        data: [
          { id: `jts_d_${ts}`, jobTitleId: draftJobId, skillId: liveSkillId },
          { id: `jts_l_${ts}`, jobTitleId: liveJobId, skillId: liveSkillId },
        ],
      });

      // 5. DRAFT library JD under liveJobId, LIVE library JD under draftJobId, and private JD owned by userA
      const draftLibJdId = `jd_draft_lib_${ts}`;
      const libJdUnderDraftJobId = `jd_under_draft_job_${ts}`;
      const privateJdId = `jd_private_a_${ts}`;
      await tx.jobDescription.createMany({
        data: [
          {
            id: draftLibJdId,
            jobTitleId: liveJobId,
            title: "Draft Library JD",
            content: "Content for draft library JD that must stay hidden.",
            source: "LIBRARY",
            publish_status: "DRAFT",
            active: true,
          },
          {
            id: libJdUnderDraftJobId,
            jobTitleId: draftJobId,
            title: "Live JD Under Draft Role",
            content: "Content under a draft role that must stay hidden.",
            source: "LIBRARY",
            publish_status: "LIVE",
            active: true,
          },
          {
            id: privateJdId,
            jobTitleId: liveJobId,
            title: "Private Candidate JD",
            content: "Private JD created by User A.",
            source: "USER_PASTED",
            publish_status: "LIVE",
            active: true,
            createdByUserId: userA,
          },
        ],
      });

      // 6. Questions: DRAFT question, archived question, LIVE question with ONLY DRAFT skill, and LIVE question with LIVE skill
      const draftQId = `q_draft_${ts}`;
      const archivedQId = `q_arch_${ts}`;
      const liveQDraftSkillId = `q_live_draft_skill_${ts}`;
      const liveQId = `q_live_${ts}`;
      await tx.question.createMany({
        data: [
          {
            id: draftQId,
            questionText: "Draft question?",
            difficulty: "MEDIUM",
            source: "LIBRARY",
            publish_status: "DRAFT",
            active: true,
          },
          {
            id: archivedQId,
            questionText: "Archived question?",
            difficulty: "MEDIUM",
            source: "LIBRARY",
            publish_status: "LIVE",
            active: false,
            archived_at: new Date(),
          },
          {
            id: liveQDraftSkillId,
            questionText: "Live question with only DRAFT skill?",
            difficulty: "MEDIUM",
            source: "LIBRARY",
            publish_status: "LIVE",
            active: true,
          },
          {
            id: liveQId,
            questionText: "Valid LIVE question?",
            difficulty: "MEDIUM",
            source: "LIBRARY",
            publish_status: "LIVE",
            active: true,
          },
        ],
      });
      await tx.questionSkill.createMany({
        data: [
          { id: `qs1_${ts}`, questionId: draftQId, skillId: liveSkillId },
          { id: `qs2_${ts}`, questionId: archivedQId, skillId: liveSkillId },
          { id: `qs3_${ts}`, questionId: liveQDraftSkillId, skillId: draftSkillId },
          { id: `qs4_${ts}`, questionId: liveQId, skillId: liveSkillId },
        ],
      });
      await tx.question_areas.createMany({
        data: [
          { question_id: draftQId, area_of_interest_id: liveAreaId },
          { question_id: archivedQId, area_of_interest_id: liveAreaId },
          { question_id: liveQDraftSkillId, area_of_interest_id: liveAreaId },
          { question_id: liveQId, area_of_interest_id: liveAreaId },
        ],
      });

      // 7. DRAFT Coding question
      const draftCqId = `cq_draft_${ts}`;
      await tx.codingQuestion.create({
        data: {
          id: draftCqId,
          title: "Draft Coding",
          problemStatement: "Draft problem",
          difficulty: "MEDIUM",
          language: "python",
          functionName: "f",
          publish_status: "DRAFT",
          active: true,
        },
      });
      await tx.codingQuestionSkill.create({
        data: { id: `cqs_${ts}`, codingQuestionId: draftCqId, skillId: liveSkillId },
      });

      // 8. Existing assessment snapshot referencing the archived question
      const asmtId = `asmt_snap_${ts}`;
      await tx.assessment.create({
        data: {
          id: asmtId,
          userId: userA,
          flow: "BASIC_SKILLS_MCQ",
          mode: "MCQ",
          status: "IN_PROGRESS",
          categoryId: liveCatId,
          areaOfInterestId: liveAreaId,
          jobTitleId: liveJobId,
          difficulty: "MEDIUM",
          requestedCount: 1,
        },
      });
      await tx.assessmentQuestion.create({
        data: {
          id: `aq_snap_${ts}`,
          assessmentId: asmtId,
          sequence: 1,
          kind: "MCQ",
          source: "LIBRARY",
          libraryQuestionId: archivedQId,
          skillId: liveSkillId,
          snapshot: { text: "Snapshot survives archive", difficulty: "MEDIUM", options: [] },
        },
      });

      // --- Execute real candidate queries inside tx ---
      const cats = await getLiveCategories(tx);
      const hasDraftCat = cats.some((c) => c.id === draftCatId);
      const liveCatObj = cats.find((c) => c.id === liveCatId);
      const hasDraftAreaInCat = liveCatObj?.areasOfInterest.some((a) => a.id === draftAreaId) ?? false;
      checks.push({
        name: "DRAFT category and DRAFT area hidden from getLiveCategories",
        passed: !hasDraftCat && !hasDraftAreaInCat && Boolean(liveCatObj),
        detail: `hasDraftCat=${hasDraftCat}, hasDraftAreaInCat=${hasDraftAreaInCat}`,
      });

      const areaUnderDraftCat = await getLiveAreaBySlug(`live-area-draft-cat-${ts}`, tx);
      const liveAreaObj = await getLiveAreaBySlug(`live-area-${ts}`, tx);
      const visibleJobIds = new Set(liveAreaObj?.jobTitles.map((j) => j.id) ?? []);
      checks.push({
        name: "LIVE area under DRAFT category hidden; DRAFT/archived job titles hidden under LIVE area",
        passed:
          areaUnderDraftCat === null &&
          !visibleJobIds.has(draftJobId) &&
          !visibleJobIds.has(archivedJobId) &&
          visibleJobIds.has(liveJobId),
        detail: `areaUnderDraftCat=${areaUnderDraftCat === null}, visibleJobs=${Array.from(visibleJobIds).join(",")}`,
      });

      const draftJobLookup = await getLiveJobTitleBySlug(`draft-job-${ts}`, tx);
      const archivedJobLookup = await getLiveJobTitleBySlug(`archived-job-${ts}`, tx);
      checks.push({
        name: "Direct slug lookup for DRAFT or archived job title returns null",
        passed: draftJobLookup === null && archivedJobLookup === null,
        detail: `draft=${draftJobLookup === null}, archived=${archivedJobLookup === null}`,
      });

      const skillSearchRes = await searchLiveSkills({ query: `${ts}` }, tx);
      const skillIds = skillSearchRes.map((s) => s.id);
      checks.push({
        name: "DRAFT skill hidden from searchLiveSkills",
        passed: !skillIds.includes(draftSkillId) && skillIds.includes(liveSkillId),
        detail: `found=${skillIds.join(",")}`,
      });

      const jdsForUserA = await getCandidateJdsForJobTitle({ userId: userA, jobTitleId: liveJobId }, tx);
      const jdsForUserB = await getCandidateJdsForJobTitle({ userId: userB, jobTitleId: liveJobId }, tx);
      const jdsUnderDraftJob = await getCandidateJdsForJobTitle({ userId: userA, jobTitleId: draftJobId }, tx);
      const privateLookupByB = await getCandidateJdById({ userId: userB, jdId: privateJdId }, tx);
      const privateLookupByA = await getCandidateJdById({ userId: userA, jdId: privateJdId }, tx);
      checks.push({
        name: "DRAFT library JD hidden, DRAFT job hides child JDs, private JD visible to A only",
        passed:
          jdsForUserA.some((j) => j.id === privateJdId) &&
          !jdsForUserA.some((j) => j.id === draftLibJdId) &&
          jdsForUserB.length === 0 &&
          jdsUnderDraftJob.length === 0 &&
          privateLookupByA !== null &&
          privateLookupByB === null,
        detail: `userA=${jdsForUserA.length}, userB=${jdsForUserB.length}, underDraftJob=${jdsUnderDraftJob.length}`,
      });

      const mcqSelection = await selectQuestions(
        {
          userId: userA,
          flow: "BASIC_SKILLS_MCQ",
          categoryId: liveCatId,
          areaId: liveAreaId,
          jobTitleId: liveJobId,
          finalSkillIds: [liveSkillId, draftSkillId],
          difficulty: "MEDIUM",
          requestedCount: 10,
          kind: "MCQ",
        },
        tx
      );
      const selectedQIds = mcqSelection.selectedQuestions.map((q) => q.libraryQuestionId);
      checks.push({
        name: "DRAFT, archived, and DRAFT-skill-only MCQ questions excluded; valid LIVE question selected",
        passed:
          selectedQIds.length === 1 &&
          selectedQIds[0] === liveQId &&
          !selectedQIds.includes(draftQId) &&
          !selectedQIds.includes(archivedQId) &&
          !selectedQIds.includes(liveQDraftSkillId),
        detail: `selected=${selectedQIds.join(",")}`,
      });

      const codingSelection = await selectQuestions(
        {
          userId: userA,
          flow: "CODING",
          categoryId: liveCatId,
          areaId: liveAreaId,
          jobTitleId: liveJobId,
          finalSkillIds: [liveSkillId],
          difficulty: "MEDIUM",
          requestedCount: 5,
          kind: "CODING",
        },
        tx
      );
      checks.push({
        name: "DRAFT coding question excluded",
        passed: codingSelection.selectedQuestions.length === 0,
        detail: `selected=${codingSelection.selectedQuestions.length}`,
      });

      const setupDraftChain = await validateLiveSetupChain(
        { categoryId: liveCatId, areaOfInterestId: liveAreaId, jobTitleId: draftJobId, skillIds: [liveSkillId] },
        tx
      );
      checks.push({
        name: "validateLiveSetupChain rejects DRAFT job title",
        passed: setupDraftChain.ok === false,
        detail: `ok=${setupDraftChain.ok}`,
      });

      const savedSnapshot = await tx.assessment.findUnique({
        where: { id: asmtId },
        include: { assessmentQuestions: true },
      });
      checks.push({
        name: "Existing assessment snapshot still loads after source question archived",
        passed: savedSnapshot !== null && savedSnapshot.assessmentQuestions.length === 1,
        detail: `snapshotCount=${savedSnapshot?.assessmentQuestions.length ?? 0}`,
      });

      throw new Error("ROLLBACK_FIXTURES");
    }, { timeout: 30000, maxWait: 10000 });
  } catch (err: any) {
    if (err?.message !== "ROLLBACK_FIXTURES") {
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // Part 2: Read-Only Seed Regression Counts (Fresh User)
  // ---------------------------------------------------------------------------
  const freshUserId = `fresh_reg_user_${ts}`;
  const expectedGeneral: Record<string, { EASY: number; MEDIUM: number; HARD: number }> = {
    Aptitude: { EASY: 2, MEDIUM: 5, HARD: 2 },
    "Logical Reasoning": { EASY: 3, MEDIUM: 7, HARD: 4 },
    "Pattern Recognition": { EASY: 3, MEDIUM: 4, HARD: 3 },
    "Quantitative Ability": { EASY: 4, MEDIUM: 7, HARD: 4 },
    "Verbal Ability": { EASY: 4, MEDIUM: 6, HARD: 2 },
  };

  const areas = await prisma.areaOfInterest.findMany({
    where: { created_by: null, name: { in: Object.keys(expectedGeneral) } },
  });

  const mismatches: string[] = [];
  for (const area of areas) {
    const exp = expectedGeneral[area.name];
    for (const diff of ["EASY", "MEDIUM", "HARD"] as const) {
      const res = await selectQuestions({
        userId: freshUserId,
        flow: "GENERAL",
        categoryId: area.categoryId,
        areaId: area.id,
        finalSkillIds: [],
        difficulty: diff,
        requestedCount: 50,
        kind: "MCQ",
      });
      if (res.selectedQuestions.length !== exp[diff]) {
        mismatches.push(`${area.name} ${diff}: got ${res.selectedQuestions.length}, expected ${exp[diff]}`);
      }
    }
  }
  checks.push({
    name: "General assessment seed regression pools match link-table selection",
    passed: areas.length === 5 && mismatches.length === 0,
    detail:
      mismatches.length === 0
        ? "All 5 General areas x 3 difficulties match exact seed counts"
        : mismatches.join("; "),
  });

  const liveMcqCount = await prisma.question.count({
    where: { created_by: null, publish_status: "LIVE", active: true },
  });
  const liveCodingCount = await prisma.codingQuestion.count({
    where: { created_by: null, publish_status: "LIVE", active: true },
  });
  checks.push({
    name: "Seed LIVE MCQ (556) and LIVE Coding (51) counts match",
    passed: liveMcqCount === 556 && liveCodingCount === 51,
    detail: `Seed LIVE MCQ=${liveMcqCount}, Seed LIVE Coding=${liveCodingCount}`,
  });

  let failed = false;
  console.log("=== Candidate Visibility & Link-Table Verification ===");
  for (const c of checks) {
    if (!c.passed) failed = true;
    console.log(`[${c.passed ? "PASS" : "FAIL"}] ${c.name} — ${c.detail}`);
  }
  if (failed) {
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error("Verification failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
