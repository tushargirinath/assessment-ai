import { PrismaClient } from "@prisma/client";
import { loadStagingEnv } from "@/lib/staging/guard";

async function main() {
  const { stagingRef } = loadStagingEnv();
  console.log(`[staging-verify] Guard passed for staging ref: ${stagingRef}`);

  const prisma = new PrismaClient();
  let failed = false;

  function check(name: string, ok: boolean, detail: string) {
    console.log(`${ok ? "PASS" : "FAIL"}: ${name} (${detail})`);
    if (!ok) failed = true;
  }

  const [cats, areas, jobs, skills, mcqs, codings] = await Promise.all([
    prisma.category.count({ where: { created_by: null } }),
    prisma.areaOfInterest.count({ where: { created_by: null } }),
    prisma.jobTitle.count({ where: { created_by: null } }),
    prisma.skill.count({ where: { created_by: null } }),
    prisma.question.count({ where: { created_by: null } }),
    prisma.codingQuestion.count({ where: { created_by: null } }),
  ]);

  check("Seed categories", cats === 8, `${cats}/8`);
  check("Seed areas", areas === 32, `${areas}/32`);
  check("Seed job titles", jobs === 97, `${jobs}/97`);
  check("Seed skills", skills === 362, `${skills}/362`);
  check("Seed MCQs", mcqs === 556, `${mcqs}/556`);
  check("Seed coding questions", codings === 51, `${codings}/51`);

  const tables = [
    "admin_ai_daily_usage",
    "admin_audit_log",
    "admin_code_daily_usage",
    "admin_import_jobs",
    "admins",
    "ai_daily_quota",
    "areas_of_interest",
    "assessment_questions",
    "assessment_skills",
    "assessments",
    "categories",
    "coding_question_job_titles",
    "coding_question_skills",
    "coding_questions",
    "coding_test_cases",
    "jd_skills",
    "job_descriptions",
    "job_title_skills",
    "job_titles",
    "profiles",
    "question_areas",
    "question_job_titles",
    "question_options",
    "question_skills",
    "questions",
    "skills",
    "user_answers",
    "user_question_history",
    "user_rate_limits",
  ];

  const rlsRows = await prisma.$queryRaw<
    Array<{ tablename: string; rls: boolean; policies: bigint }>
  >`
    select
      c.relname as tablename,
      c.relrowsecurity as rls,
      (select count(*)::bigint from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      and c.relname = any(${tables})
  `;

  const rlsMap = new Map(rlsRows.map((r) => [r.tablename, r]));
  for (const t of tables) {
    const row = rlsMap.get(t);
    const ok = Boolean(row && row.rls === true && Number(row.policies) === 0);
    check(
      `RLS ${t}`,
      ok,
      row ? `rls=${row.rls}, policies=${row.policies}` : "missing table"
    );
  }

  await prisma.$disconnect();
  if (failed) process.exit(1);
}

main().catch((err) => {
  console.error("staging-verify failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
