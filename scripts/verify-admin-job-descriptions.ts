/**
 * Verifies Admin Prompt 7 (Job Descriptions) against the live Postgres database:
 * - Seed unchanged (67 library JDs with created_by is null and created_by_user_id is null, all LIVE)
 * - Rolled-back transaction with fixture admins of both roles + private JD + assessment snapshot check
 */
import "dotenv/config";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import type { AdminUser } from "@/lib/admin/auth";
import {
  getCandidateJdById,
  getCandidateJdsForJobTitle,
} from "@/lib/catalog/queries";
import {
  changeJobDescriptionStatus,
  createJobDescription,
  getJobDescriptionDetail,
  setDefaultJobDescription,
  updateJobDescription,
} from "@/lib/admin/services/jobDescriptions";

const prisma = new PrismaClient();

function pass(label: string, detail: string) {
  console.log(`[PASS] ${label} — ${detail}`);
}

const SAMPLE_JD =
  "We are looking for a Staff Platform Engineer to architect resilient backend services, mentor engineers, and drive high-reliability production systems.";

async function main() {
  const ROLLBACK_SENTINEL = new Error("ROLLBACK_JD_VERIFICATION");

  try {
    await prisma.$transaction(
      async (tx) => {
        const txDb = tx as unknown as PrismaClient;

        // 1. Seed check (created_by is null and created_by_user_id is null -> 67, all LIVE)
        const seedLibJds = await tx.jobDescription.findMany({
          where: { created_by: null, createdByUserId: null },
          select: { id: true, publish_status: true, active: true },
        });
        assert.equal(seedLibJds.length, 67, "Expected 67 seed library JDs");
        assert.equal(
          seedLibJds.every((j) => j.publish_status === "LIVE" && j.active),
          true,
          "All 67 seed library JDs must be LIVE"
        );
        pass("Seed JDs", "67 seed library JDs unchanged and all LIVE");

        // Fixture profiles & admins
        const addUser = await tx.profile.create({
          data: { id: "verify_jd_add_user", email: "jd-add@example.com" },
        });
        const fullUser = await tx.profile.create({
          data: { id: "verify_jd_full_user", email: "jd-full@example.com" },
        });
        const userA = await tx.profile.create({
          data: { id: "verify_jd_cand_a", email: "jd-cand-a@example.com" },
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

        // Create a DRAFT job title under a LIVE area/category
        const liveArea = await tx.areaOfInterest.findFirst({
          where: {
            assessmentClassification: "ROLE_BASED",
            publish_status: "LIVE",
            active: true,
          },
        });
        assert(liveArea, "Need a LIVE role-based area");

        const draftJt = await tx.jobTitle.create({
          data: {
            id: "job-verify-jd-title",
            areaOfInterestId: liveArea.id,
            name: "Verify JD Title",
            slug: "verify-jd-title",
            assessmentFlow: "BASIC_MCQ",
            publish_status: "DRAFT",
            active: true,
          },
        });

        // 2. Add-only creates a DRAFT JD -> invisible to candidate queries
        const draftJd = await createJobDescription(
          addOnlyAdmin,
          draftJt.id,
          {
            title: "Verify JD Title - 2 to 5 years",
            content: SAMPLE_JD,
            experienceBand: "2-5",
            origin: "MANUAL",
          },
          txDb
        );
        assert.equal(draftJd.publishStatus, "DRAFT");

        const candBefore = await getCandidateJdById(
          { userId: userA.id, jdId: draftJd.id },
          tx
        );
        assert.equal(candBefore, null, "DRAFT JD must not be visible to candidates");

        // Publishing under non-LIVE job title is blocked
        let blocked = false;
        try {
          await changeJobDescriptionStatus(
            fullAdmin,
            draftJd.id,
            { action: "PUBLISH", expectedUpdatedAt: draftJd.updatedAt },
            txDb
          );
        } catch {
          blocked = true;
        }
        assert.equal(blocked, true, "Publishing under DRAFT job title must be blocked");
        pass(
          "DRAFT JD & Non-LIVE Blocker",
          "DRAFT JD invisible to candidates; publishing under DRAFT job title blocked"
        );

        // 3. Publish job title & JD -> appears in candidate JD list and can be fetched/finalized
        await tx.jobTitle.update({
          where: { id: draftJt.id },
          data: { publish_status: "LIVE" },
        });
        const liveJd = await changeJobDescriptionStatus(
          fullAdmin,
          draftJd.id,
          { action: "PUBLISH", expectedUpdatedAt: draftJd.updatedAt },
          txDb
        );
        assert.equal(liveJd.publishStatus, "LIVE");

        const candList = await getCandidateJdsForJobTitle(
          { userId: userA.id, jobTitleId: draftJt.id },
          tx
        );
        assert.equal(candList.some((j) => j.id === liveJd.id), true);
        const candById = await getCandidateJdById(
          { userId: userA.id, jdId: liveJd.id },
          tx
        );
        assert(candById && candById.id === liveJd.id);
        pass(
          "LIVE JD Candidate Visibility",
          "Published library JD appears in candidate JD list and getCandidateJdById"
        );

        // 4. Private candidate JD of userA is 404 in admin and still visible to userA
        const privateJd = await tx.jobDescription.create({
          data: {
            id: "jd-verify-private-a",
            jobTitleId: draftJt.id,
            title: "My Private JD",
            content: SAMPLE_JD,
            source: "USER_PASTED",
            publish_status: "LIVE",
            active: true,
            createdByUserId: userA.id,
          },
        });

        let adminGot404 = false;
        try {
          await getJobDescriptionDetail(fullAdmin, privateJd.id, txDb);
        } catch (err: unknown) {
          if (
            err &&
            typeof err === "object" &&
            "status" in err &&
            (err as { status: number }).status === 404
          ) {
            adminGot404 = true;
          }
        }
        assert.equal(adminGot404, true, "Admin must get 404 on private candidate JD");
        const visibleToOwner = await getCandidateJdById(
          { userId: userA.id, jdId: privateJd.id },
          tx
        );
        assert(visibleToOwner !== null);
        pass(
          "Private JD Isolation",
          "Private candidate JD returns 404 in admin and remains visible to owner"
        );

        // 5. Editing LIVE JD does not change an existing assessment's jdText; unpublishing default clears isDefault
        const defaultJd = await setDefaultJobDescription(
          fullAdmin,
          liveJd.id,
          { expectedUpdatedAt: liveJd.updatedAt },
          txDb
        );
        assert.equal(defaultJd.isDefault, true);

        const asmt = await tx.assessment.create({
          data: {
            id: "asmt-verify-jd-1",
            userId: userA.id,
            flow: "BASIC_MCQ",
            mode: "MCQ",
            status: "IN_PROGRESS",
            categoryId: liveArea.categoryId,
            areaOfInterestId: liveArea.id,
            jobTitleId: draftJt.id,
            jobDescriptionId: liveJd.id,
            jdSource: "LIBRARY",
            jdText: SAMPLE_JD,
            difficulty: "MEDIUM",
            requestedCount: 5,
          },
        });

        const editedLive = await updateJobDescription(
          fullAdmin,
          liveJd.id,
          {
            content: `${SAMPLE_JD} Updated with Kubernetes and GraphQL.`,
            expectedUpdatedAt: defaultJd.updatedAt,
          },
          txDb
        );
        const reloadedAsmt = await tx.assessment.findUnique({
          where: { id: asmt.id },
        });
        assert.equal(reloadedAsmt?.jdText, SAMPLE_JD);

        const archivedDefault = await changeJobDescriptionStatus(
          fullAdmin,
          liveJd.id,
          {
            action: "ARCHIVE",
            expectedUpdatedAt: editedLive.updatedAt,
            confirmName: editedLive.title,
          },
          txDb
        );
        assert.equal(archivedDefault.isDefault, false);
        const candAfterArchive = await getCandidateJdById(
          { userId: userA.id, jdId: liveJd.id },
          tx
        );
        assert.equal(candAfterArchive, null);
        pass(
          "LIVE Edit, Default Clear & Archive",
          "Assessment keeps original jdText; archiving default clears isDefault and hides from candidates"
        );

        throw ROLLBACK_SENTINEL;
      },
      { timeout: 30000, maxWait: 10000 }
    );
  } catch (err) {
    if (err !== ROLLBACK_SENTINEL) throw err;
  }

  console.log("ALL ADMIN JOB DESCRIPTIONS VERIFICATIONS PASSED.");
}

main()
  .catch((err) => {
    console.error("[FAIL]", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
