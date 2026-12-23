import { createClient } from "@supabase/supabase-js";
import { PrismaClient } from "@prisma/client";
import { loadStagingEnv } from "@/lib/staging/guard";

async function main() {
  const { stagingRef } = loadStagingEnv();
  console.log(`[staging-reset-test-history] Guard passed for staging ref: ${stagingRef}`);

  const prisma = new PrismaClient();
  const emails = [
    process.env.E2E_CANDIDATE_EMAIL || "e2e-candidate@staging.local",
    process.env.E2E_ADMIN_FULL_EMAIL || "e2e-admin-full@staging.local",
    process.env.E2E_ADMIN_ADD_EMAIL || "e2e-admin-add@staging.local",
  ].map((e) => e.toLowerCase());

  const profiles = await prisma.profile.findMany({
    where: { email: { in: emails } },
    select: { id: true, email: true },
  });

  if (profiles.length === 0) {
    console.log("No staging test profiles found; nothing to reset.");
    await prisma.$disconnect();
    return;
  }

  const userIds = profiles.map((p) => p.id);

  // Clean up any leftover MFA factors on test admin accounts
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (supabaseUrl && serviceKey) {
    const supabase = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    for (const p of profiles) {
      if (p.email === emails[0]) continue; // candidate doesn't use MFA
      try {
        const { data: factors } = await supabase.auth.admin.mfa.listFactors({
          userId: p.id,
        });
        for (const f of factors?.factors ?? []) {
          await supabase.auth.admin.mfa.deleteFactor({
            userId: p.id,
            id: f.id,
          });
        }
      } catch {
        // ignore if no factors
      }
    }
  }

  const summary = await prisma.$transaction(async (tx) => {
    const historyDel = await tx.userQuestionHistory.deleteMany({
      where: { userId: { in: userIds } },
    });

    const assessments = await tx.assessment.findMany({
      where: { userId: { in: userIds } },
      select: { id: true },
    });
    const asmtIds = assessments.map((a) => a.id);

    let answersDel = 0;
    let aqDel = 0;
    let asDel = 0;
    let asmtDel = 0;

    if (asmtIds.length > 0) {
      const aqs = await tx.assessmentQuestion.findMany({
        where: { assessmentId: { in: asmtIds } },
        select: { id: true },
      });
      const aqIds = aqs.map((q) => q.id);
      if (aqIds.length > 0) {
        answersDel = (
          await tx.userAnswer.deleteMany({
            where: { assessmentQuestionId: { in: aqIds } },
          })
        ).count;
      }
      aqDel = (
        await tx.assessmentQuestion.deleteMany({
          where: { assessmentId: { in: asmtIds } },
        })
      ).count;
      asDel = (
        await tx.assessmentSkill.deleteMany({
          where: { assessmentId: { in: asmtIds } },
        })
      ).count;
      asmtDel = (
        await tx.assessment.deleteMany({
          where: { id: { in: asmtIds } },
        })
      ).count;
    }

    // Delete e2e-prefixed catalog/question/JD items created by test admins
    const e2eQs = await tx.question.findMany({
      where: { created_by: { in: userIds }, questionText: { startsWith: "e2e-" } },
      select: { id: true },
    });
    if (e2eQs.length > 0) {
      const qIds = e2eQs.map((q) => q.id);
      await tx.questionOption.deleteMany({ where: { questionId: { in: qIds } } });
      await tx.questionSkill.deleteMany({ where: { questionId: { in: qIds } } });
      await tx.question_areas.deleteMany({ where: { question_id: { in: qIds } } });
      await tx.question_job_titles.deleteMany({ where: { question_id: { in: qIds } } });
      await tx.question.deleteMany({ where: { id: { in: qIds } } });
    }

    const e2eJds = await tx.jobDescription.findMany({
      where: { created_by: { in: userIds }, title: { startsWith: "e2e-" } },
      select: { id: true },
    });
    if (e2eJds.length > 0) {
      const jdIds = e2eJds.map((j) => j.id);
      await tx.jdSkill.deleteMany({ where: { jobDescriptionId: { in: jdIds } } });
      await tx.jobDescription.deleteMany({ where: { id: { in: jdIds } } });
    }

    const e2eJobs = await tx.jobTitle.findMany({
      where: { created_by: { in: userIds }, name: { startsWith: "e2e-" } },
      select: { id: true },
    });
    if (e2eJobs.length > 0) {
      const jobIds = e2eJobs.map((j) => j.id);
      await tx.jobTitleSkill.deleteMany({ where: { jobTitleId: { in: jobIds } } });
      await tx.jobTitle.deleteMany({ where: { id: { in: jobIds } } });
    }

    const e2eSkills = await tx.skill.findMany({
      where: { created_by: { in: userIds }, name: { startsWith: "e2e-" } },
      select: { id: true },
    });
    if (e2eSkills.length > 0) {
      const skIds = e2eSkills.map((s) => s.id);
      await tx.jobTitleSkill.deleteMany({ where: { skillId: { in: skIds } } });
      await tx.questionSkill.deleteMany({ where: { skillId: { in: skIds } } });
      await tx.skill.deleteMany({ where: { id: { in: skIds } } });
    }

    const e2eAreas = await tx.areaOfInterest.findMany({
      where: { created_by: { in: userIds }, name: { startsWith: "e2e-" } },
      select: { id: true },
    });
    if (e2eAreas.length > 0) {
      await tx.areaOfInterest.deleteMany({
        where: { id: { in: e2eAreas.map((a) => a.id) } },
      });
    }

    const e2eCats = await tx.category.findMany({
      where: { created_by: { in: userIds }, name: { startsWith: "e2e-" } },
      select: { id: true },
    });
    if (e2eCats.length > 0) {
      await tx.category.deleteMany({
        where: { id: { in: e2eCats.map((c) => c.id) } },
      });
    }

    const importsDel = (
      await tx.admin_import_jobs.deleteMany({
        where: { admin_user_id: { in: userIds } },
      })
    ).count;

    // Also delete any remaining questions/imports created by test admins during CSV import tests
    const importedQs = await tx.question.findMany({
      where: { created_by: { in: userIds }, import_job_id: { not: null } },
      select: { id: true },
    });
    if (importedQs.length > 0) {
      const iqIds = importedQs.map((q) => q.id);
      await tx.questionOption.deleteMany({ where: { questionId: { in: iqIds } } });
      await tx.questionSkill.deleteMany({ where: { questionId: { in: iqIds } } });
      await tx.question.deleteMany({ where: { id: { in: iqIds } } });
    }

    return {
      profiles: profiles.length,
      historyDeleted: historyDel.count,
      answersDeleted: answersDel,
      assessmentQuestionsDeleted: aqDel,
      assessmentSkillsDeleted: asDel,
      assessmentsDeleted: asmtDel,
      importJobsDeleted: importsDel,
      e2eCatalogCleaned:
        e2eQs.length + e2eJds.length + e2eJobs.length + e2eSkills.length + e2eAreas.length + e2eCats.length,
    };
  });

  console.log("Reset complete (test accounts only):", summary);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error("staging-reset-test-history failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
