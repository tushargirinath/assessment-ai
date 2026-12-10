/**
 * Verifies Admin Prompt 5 (Job Titles) against the live Postgres database:
 * Named checks (a)-(h) printing PASS or FAIL per check in a rolled-back transaction.
 */
import "dotenv/config";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import type { AdminUser } from "@/lib/admin/auth";
import {
  getLiveAreaBySlug,
  getLiveCategories,
  getLiveJobTitleBySlug,
} from "@/lib/catalog/queries";
import {
  changeJobTitleStatus,
  createJobTitle,
  listJobTitles,
  updateJobTitle,
} from "@/lib/admin/services/jobTitles";

const prisma = new PrismaClient();

function pass(label: string, detail: string) {
  console.log(`[PASS] ${label} — ${detail}`);
}

async function main() {
  const ROLLBACK_SENTINEL = new Error("ROLLBACK_JOB_TITLES_VERIFICATION");

  try {
    await prisma.$transaction(async (tx) => {
      const txDb = tx as unknown as PrismaClient;

      const userA = await tx.profile.create({
        data: { id: "verify_jt_add_user", email: "jt-add@example.com" },
      });
      const userFull = await tx.profile.create({
        data: { id: "verify_jt_full_user", email: "jt-full@example.com" },
      });
      const candidate = await tx.profile.create({
        data: { id: "verify_jt_candidate", email: "jt-cand@example.com" },
      });

      const addOnlyAdmin: AdminUser = {
        userId: userA.id,
        email: userA.email,
        name: "Fixture Add Only",
        role: "ADMIN_ADD_ONLY",
      };
      const fullAdmin: AdminUser = {
        userId: userFull.id,
        email: userFull.email,
        name: "Fixture Full Admin",
        role: "ADMIN_FULL",
      };

      // Create an initially empty ROLE_BASED area under a DRAFT category
      const cat = await tx.category.create({
        data: {
          id: "cat-verify-jt",
          name: "Verify JT Category",
          slug: "verify-jt-category",
          displayOrder: 998,
          kind: "JOB_TRACK",
          publish_status: "DRAFT",
          active: true,
        },
      });
      const area = await tx.areaOfInterest.create({
        data: {
          id: "area-verify-jt",
          categoryId: cat.id,
          name: "Verify JT Area",
          slug: "verify-jt-area",
          assessmentClassification: "ROLE_BASED",
          displayOrder: 0,
          publish_status: "DRAFT",
          active: true,
        },
      });

      // (a) Add-only admin creates DRAFT job title with created_by set; candidate queries cannot see it
      const draftJt = await createJobTitle(
        addOnlyAdmin,
        {
          areaOfInterestId: area.id,
          name: "Platform Reliability Lead",
          assessmentFlow: "BASIC_MCQ",
        },
        txDb
      );
      assert.equal(draftJt.publishStatus, "DRAFT");
      assert.equal(draftJt.createdBy, addOnlyAdmin.userId);
      const hiddenBySlug = await getLiveJobTitleBySlug(draftJt.slug, tx);
      assert.equal(hiddenBySlug, null);
      pass("(a)", `created DRAFT ${draftJt.id} by ${draftJt.createdBy}; hidden from candidate queries`);

      // (b) Publishing under a non-LIVE area is blocked
      let blockedPublish = false;
      try {
        await changeJobTitleStatus(
          fullAdmin,
          draftJt.id,
          { action: "PUBLISH", expectedUpdatedAt: draftJt.updatedAt },
          txDb
        );
      } catch {
        blockedPublish = true;
      }
      assert.equal(blockedPublish, true, "Publishing under DRAFT area must be blocked");
      pass("(b)", "publishing under non-LIVE area blocked");

      // (c) & (d) With area and category LIVE, first LIVE job title makes area appear and title visible
      await tx.category.update({
        where: { id: cat.id },
        data: { publish_status: "LIVE" },
      });
      await tx.areaOfInterest.update({
        where: { id: area.id },
        data: { publish_status: "LIVE" },
      });

      const emptyCatsBefore = await getLiveCategories(tx);
      assert.equal(
        emptyCatsBefore.some((c) => c.id === cat.id),
        false,
        "Empty ROLE_BASED area must keep category hidden before first LIVE job title"
      );

      const liveJt = await changeJobTitleStatus(
        fullAdmin,
        draftJt.id,
        { action: "PUBLISH", expectedUpdatedAt: draftJt.updatedAt },
        txDb
      );
      assert.equal(liveJt.publishStatus, "LIVE");

      const areaVisible = await getLiveAreaBySlug(area.slug, tx);
      assert(areaVisible, "Expected area to appear after first LIVE job title");
      assert(areaVisible.jobTitles.some((j) => j.id === liveJt.id));

      const jtBySlug = await getLiveJobTitleBySlug(liveJt.slug, tx);
      assert(jtBySlug && jtBySlug.id === liveJt.id);
      pass("(c)", "published job title visible in getLiveAreaBySlug and getLiveJobTitleBySlug");

      const catsAfter = await getLiveCategories(tx);
      assert.equal(
        catsAfter.some((c) => c.id === cat.id),
        true,
        "First LIVE job title makes empty ROLE_BASED area and category appear"
      );
      pass("(d)", "first LIVE job title made empty ROLE_BASED area appear in getLiveCategories");

      // (e) Changing flow updates candidate job-title query while existing assessment keeps stored flow
      const savedAssessment = await tx.assessment.create({
        data: {
          id: "asmt-verify-jt-1",
          userId: candidate.id,
          flow: "BASIC_MCQ",
          mode: "MCQ",
          status: "IN_PROGRESS",
          categoryId: cat.id,
          areaOfInterestId: area.id,
          jobTitleId: liveJt.id,
          difficulty: "MEDIUM",
          requestedCount: 10,
        },
      });

      const updatedToCoding = await updateJobTitle(
        fullAdmin,
        liveJt.id,
        {
          assessmentFlow: "CODING",
          expectedUpdatedAt: liveJt.updatedAt,
        },
        txDb
      );
      assert.equal(updatedToCoding.assessmentFlow, "CODING");
      assert.equal(updatedToCoding.supportsCodingMode, true);

      const jtCandidateAfterFlowChange = await getLiveJobTitleBySlug(liveJt.slug, tx);
      assert.equal(jtCandidateAfterFlowChange?.assessmentFlow, "CODING");
      assert.equal(jtCandidateAfterFlowChange?.supportsCodingMode, true);

      const reloadedAssessment = await tx.assessment.findUnique({
        where: { id: savedAssessment.id },
      });
      assert.equal(reloadedAssessment?.flow, "BASIC_MCQ");
      assert.equal(reloadedAssessment?.mode, "MCQ");
      pass("(e)", "flow change updated candidate query to CODING while existing assessment kept BASIC_MCQ");

      // (f) Archiving hides it and existing assessment still loads
      await changeJobTitleStatus(
        fullAdmin,
        liveJt.id,
        {
          action: "ARCHIVE",
          expectedUpdatedAt: updatedToCoding.updatedAt,
          confirmName: liveJt.name,
        },
        txDb
      );
      const hiddenAfterArchive = await getLiveJobTitleBySlug(liveJt.slug, tx);
      assert.equal(hiddenAfterArchive, null);
      const stillLoadsAssessment = await tx.assessment.findUnique({
        where: { id: savedAssessment.id },
        include: { jobTitle: true },
      });
      assert(stillLoadsAssessment && stillLoadsAssessment.jobTitle?.id === liveJt.id);
      pass("(f)", "archiving hid job title from candidates while existing assessment still loaded");

      // (g) Seed verification: 97 LIVE seed job titles (17 BASIC_MCQ, 62 BASIC_SKILLS_MCQ, 18 CODING)
      const seedTitles = await tx.jobTitle.findMany({
        where: {
          id: { not: liveJt.id },
          publish_status: "LIVE",
          active: true,
        },
      });
      const flowCounts = { BASIC_MCQ: 0, BASIC_SKILLS_MCQ: 0, CODING: 0 };
      for (const s of seedTitles) {
        if (s.assessmentFlow === "BASIC_MCQ") {
          flowCounts.BASIC_MCQ++;
          assert.equal(s.supportsCodingMode, false);
        } else if (s.assessmentFlow === "BASIC_SKILLS_MCQ") {
          flowCounts.BASIC_SKILLS_MCQ++;
          assert.equal(s.supportsCodingMode, false);
        } else if (s.assessmentFlow === "CODING") {
          flowCounts.CODING++;
          assert.equal(s.supportsCodingMode, true);
        }
      }
      assert.equal(seedTitles.length, 97);
      assert.equal(flowCounts.BASIC_MCQ, 17);
      assert.equal(flowCounts.BASIC_SKILLS_MCQ, 62);
      assert.equal(flowCounts.CODING, 18);
      pass("(g)", "seed unchanged: 97 job titles (17 BASIC_MCQ, 62 BASIC_SKILLS_MCQ, 18 CODING)");

      throw ROLLBACK_SENTINEL;
    }, { timeout: 30000, maxWait: 10000 });
  } catch (err) {
    if (err !== ROLLBACK_SENTINEL) throw err;
  }

  // (h) Verify list query count for pageSize 25 and pageSize 100 is identical
  let queryCount = 0;
  const loggedPrisma = new PrismaClient({
    log: [{ emit: "event", level: "query" }],
  });
  loggedPrisma.$on("query", () => {
    queryCount++;
  });

  const admin: AdminUser = {
    userId: "verify-admin",
    email: "verify@example.com",
    name: "Verify",
    role: "ADMIN_FULL",
  };

  queryCount = 0;
  await listJobTitles(admin, { page: 1, pageSize: 25 }, loggedPrisma);
  const count25 = queryCount;

  queryCount = 0;
  await listJobTitles(admin, { page: 1, pageSize: 100 }, loggedPrisma);
  const count100 = queryCount;

  await loggedPrisma.$disconnect();
  assert.equal(count25, count100, "Query count for page 25 and 100 must be identical");
  pass("(h)", `list query count constant: page25=${count25}, page100=${count100}`);

  console.log("ALL ADMIN JOB TITLES VERIFICATIONS PASSED.");
}

main()
  .catch((err) => {
    console.error("[FAIL]", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
