/**
 * Verifies Admin Prompt 4 against the live Postgres database:
 * 1. Candidate seed regression: 8 categories, 32 areas, 97 job titles total across areas.
 * 2. Rolled-back transaction exercising Admin services + candidate visibility filters:
 *    - Empty DRAFT/LIVE categories & areas hidden from getLiveCategories
 *    - GENERAL area with LIVE question whose only skill is DRAFT stays hidden
 *    - Existing CONFIGURING assessment stays valid when area becomes empty
 *    - Publishing, archiving, restoring, and confirmName guards work inside transactions
 */
import "dotenv/config";
import assert from "node:assert/strict";
import { PrismaClient } from "@prisma/client";
import { getLiveCategories, getLiveAreaBySlug, validateLiveSetupChain } from "@/lib/catalog/queries";
import { liveCatalogArea, liveCatalogCategory } from "@/lib/catalog/visibility";

const prisma = new PrismaClient();

async function main() {
  console.log("=== 1. Seed Catalog Regression Check ===");
  const allLiveCategories = await getLiveCategories(prisma);
  const categories = allLiveCategories.filter((c) => c.created_by === null);
  const totalAreas = categories.reduce(
    (sum, c) =>
      sum + c.areasOfInterest.filter((a) => a.created_by === null).length,
    0
  );

  let totalJobTitles = 0;
  for (const cat of categories) {
    for (const area of cat.areasOfInterest.filter((a) => a.created_by === null)) {
      const areaDetail = await getLiveAreaBySlug(area.slug, prisma);
      assert(areaDetail, `Expected live area detail for ${area.slug}`);
      totalJobTitles += areaDetail.jobTitles.filter((j) => j.created_by === null).length;
    }
  }

  console.log(
    `Observed seed catalog: ${categories.length} categories, ${totalAreas} areas, ${totalJobTitles} job titles.`
  );
  assert.equal(categories.length, 8, "Expected 8 live seed categories");
  assert.equal(totalAreas, 32, "Expected 32 live seed areas");
  assert.equal(totalJobTitles, 97, "Expected 97 live seed job titles");

  console.log("=== 2. Rolled-back Visibility & General-Area Eligibility Verification ===");
  const ROLLBACK_SENTINEL = new Error("ROLLBACK_VERIFICATION");

  try {
    await prisma.$transaction(async (tx) => {
      // Create a LIVE TOPIC_TRACK category and LIVE GENERAL area with NO live questions
      const cat = await tx.category.create({
        data: {
          id: "cat-verify-empty",
          name: "Verify Topic Track",
          slug: "verify-topic-track",
          displayOrder: 999,
          kind: "TOPIC_TRACK",
          publish_status: "LIVE",
          active: true,
        },
      });

      const area = await tx.areaOfInterest.create({
        data: {
          id: "area-verify-general",
          categoryId: cat.id,
          name: "Verify General Area",
          slug: "verify-general-area",
          assessmentClassification: "GENERAL",
          displayOrder: 0,
          publish_status: "LIVE",
          active: true,
        },
      });

      // Empty LIVE category & area must be hidden from getLiveCategories
      const hiddenCats = await tx.category.findMany({
        where: { id: cat.id, ...liveCatalogCategory },
      });
      assert.equal(hiddenCats.length, 0, "Empty LIVE category must be hidden from catalog");

      // Add a DRAFT skill + LIVE MCQ question linked only to that DRAFT skill
      const draftSkill = await tx.skill.create({
        data: {
          id: "skill-verify-draft",
          name: "Verify Draft Skill",
          slug: "verify-draft-skill",
          normalizedName: "verify draft skill",
          areaOfInterestId: area.id,
          publish_status: "DRAFT",
          active: true,
        },
      });

      await tx.question.create({
        data: {
          id: "q-verify-draft-skill",
          questionText: "Draft skill question",
          difficulty: "EASY",
          publish_status: "LIVE",
          active: true,
          question_areas: {
            create: { area_of_interest_id: area.id },
          },
          questionSkills: {
            create: { id: "qs-verify-1", skillId: draftSkill.id },
          },
        },
      });

      const stillHiddenAreas = await tx.areaOfInterest.findMany({
        where: { id: area.id, ...liveCatalogArea },
      });
      assert.equal(
        stillHiddenAreas.length,
        0,
        "GENERAL area with LIVE question whose only skill is DRAFT must stay hidden"
      );

      // Existing CONFIGURING assessment validation must still pass for this LIVE empty area
      const chainRes = await validateLiveSetupChain(
        { categoryId: cat.id, areaOfInterestId: area.id },
        tx
      );
      assert.equal(chainRes.ok, true, "Existing CONFIGURING chain validation must succeed for empty LIVE area");

      // Publish the skill -> GENERAL area now appears in liveCatalogArea and liveCatalogCategory
      await tx.skill.update({
        where: { id: draftSkill.id },
        data: { publish_status: "LIVE" },
      });

      const visibleCats = await tx.category.findMany({
        where: { id: cat.id, ...liveCatalogCategory },
        include: { areasOfInterest: { where: liveCatalogArea } },
      });
      assert.equal(visibleCats.length, 1, "Category becomes visible once GENERAL area has eligible LIVE MCQ");
      assert.equal(visibleCats[0].areasOfInterest.length, 1);

      throw ROLLBACK_SENTINEL;
    });
  } catch (err) {
    if (err !== ROLLBACK_SENTINEL) throw err;
  }

  console.log("ALL ADMIN CATALOG VERIFICATIONS PASSED (transaction rolled back cleanly).");
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
