import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

interface CheckResult {
  name: string;
  passed: boolean;
  detail: string;
}

const CONTENT_TABLES = [
  "categories",
  "areas_of_interest",
  "job_titles",
  "job_descriptions",
  "skills",
  "questions",
  "coding_questions",
] as const;

const NEW_TABLES = [
  "admins",
  "question_job_titles",
  "question_areas",
  "coding_question_job_titles",
  "admin_audit_log",
] as const;

async function main() {
  const results: CheckResult[] = [];

  // 1. Every content table has publish_status column
  const colRows = await prisma.$queryRaw<Array<{ table_name: string }>>`
    select table_name
    from information_schema.columns
    where table_schema = 'public'
      and column_name = 'publish_status'
      and table_name = any(${CONTENT_TABLES as unknown as string[]})
  `;
  const foundTables = new Set(colRows.map((r) => r.table_name));
  const missingPublish = CONTENT_TABLES.filter((t) => !foundTables.has(t));
  results.push({
    name: "Every content table has publish_status column",
    passed: missingPublish.length === 0,
    detail:
      missingPublish.length === 0
        ? `All ${CONTENT_TABLES.length} content tables have publish_status`
        : `Missing on: ${missingPublish.join(", ")}`,
  });

  // 2. No seed row is DRAFT (created_by is null)
  let draftTotal = 0;
  const draftDetails: string[] = [];
  for (const table of CONTENT_TABLES) {
    const rows = await prisma.$queryRawUnsafe<Array<{ cnt: bigint }>>(
      `select count(*)::bigint as cnt from "${table}" where created_by is null and publish_status = 'DRAFT'`
    );
    const cnt = Number(rows[0]?.cnt ?? 0);
    draftTotal += cnt;
    if (cnt > 0) draftDetails.push(`${table}=${cnt}`);
  }
  results.push({
    name: "No seed row is DRAFT",
    passed: draftTotal === 0,
    detail:
      draftTotal === 0
        ? "0 DRAFT rows across all 7 content tables (seed rows only)"
        : `Found DRAFT seed rows: ${draftDetails.join(", ")}`,
  });

  // 3. Every new table has RLS enabled and 0 policies
  const rlsRows = await prisma.$queryRaw<
    Array<{ relname: string; relrowsecurity: boolean; policy_count: bigint }>
  >`
    select
      c.relname,
      c.relrowsecurity,
      (select count(*)::bigint from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policy_count
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = any(${NEW_TABLES as unknown as string[]})
  `;
  const rlsMap = new Map(rlsRows.map((r) => [r.relname, r]));
  const rlsFailures: string[] = [];
  for (const table of NEW_TABLES) {
    const info = rlsMap.get(table);
    if (!info) {
      rlsFailures.push(`${table}: missing`);
    } else if (!info.relrowsecurity) {
      rlsFailures.push(`${table}: RLS disabled`);
    } else if (Number(info.policy_count) !== 0) {
      rlsFailures.push(`${table}: ${info.policy_count} policies`);
    }
  }
  results.push({
    name: "Every new table has RLS enabled and no policies",
    passed: rlsFailures.length === 0,
    detail:
      rlsFailures.length === 0
        ? `All ${NEW_TABLES.length} new tables have RLS=true and 0 policies`
        : rlsFailures.join("; "),
  });

  // 4. Seed question_job_titles count equals seed questions with non-null job_title_id
  const [qjtCountRow] = await prisma.$queryRaw<Array<{ cnt: bigint }>>`
    select count(*)::bigint as cnt
    from question_job_titles qjt
    join questions q on q.id = qjt.question_id
    where q.created_by is null
  `;
  const [qWithJobRow] = await prisma.$queryRaw<Array<{ cnt: bigint }>>`
    select count(*)::bigint as cnt from questions where created_by is null and job_title_id is not null
  `;
  const qjtCount = Number(qjtCountRow?.cnt ?? 0);
  const qWithJobCount = Number(qWithJobRow?.cnt ?? 0);
  results.push({
    name: "Seed question_job_titles count matches seed questions with non-null job_title_id",
    passed: qjtCount === qWithJobCount,
    detail: `question_job_titles(seed)=${qjtCount}, questions(seed).job_title_id IS NOT NULL=${qWithJobCount}`,
  });

  // 5. Seed question_areas count equals seed questions with non-null area_of_interest_id
  const [qaCountRow] = await prisma.$queryRaw<Array<{ cnt: bigint }>>`
    select count(*)::bigint as cnt
    from question_areas qa
    join questions q on q.id = qa.question_id
    where q.created_by is null
  `;
  const [qWithAreaRow] = await prisma.$queryRaw<Array<{ cnt: bigint }>>`
    select count(*)::bigint as cnt from questions where created_by is null and area_of_interest_id is not null
  `;
  const qaCount = Number(qaCountRow?.cnt ?? 0);
  const qWithAreaCount = Number(qWithAreaRow?.cnt ?? 0);
  results.push({
    name: "Seed question_areas count matches seed questions with non-null area_of_interest_id",
    passed: qaCount === qWithAreaCount,
    detail: `question_areas(seed)=${qaCount}, questions(seed).area_of_interest_id IS NOT NULL=${qWithAreaCount}`,
  });

  // 6. Every category with GENERAL areas has kind = 'TOPIC_TRACK'
  const badCategories = await prisma.$queryRaw<Array<{ id: string; kind: string }>>`
    select distinct c.id, c.kind
    from categories c
    join areas_of_interest a on a.category_id = c.id
    where a.assessment_classification = 'GENERAL'
      and c.kind <> 'TOPIC_TRACK'
  `;
  results.push({
    name: "Every category with GENERAL areas has kind TOPIC_TRACK",
    passed: badCategories.length === 0,
    detail:
      badCategories.length === 0
        ? "All GENERAL-area categories have kind='TOPIC_TRACK'"
        : `Mismatched: ${badCategories.map((c) => `${c.id}(${c.kind})`).join(", ")}`,
  });

  // 7. No active=false row lacks archived_at
  const inactiveMissingArchive: string[] = [];
  for (const table of CONTENT_TABLES) {
    const rows = await prisma.$queryRawUnsafe<Array<{ cnt: bigint }>>(
      `select count(*)::bigint as cnt from "${table}" where active = false and archived_at is null`
    );
    const cnt = Number(rows[0]?.cnt ?? 0);
    if (cnt > 0) inactiveMissingArchive.push(`${table}=${cnt}`);
  }
  results.push({
    name: "No active=false row lacks archived_at",
    passed: inactiveMissingArchive.length === 0,
    detail:
      inactiveMissingArchive.length === 0
        ? "All inactive rows have archived_at set"
        : `Missing archived_at: ${inactiveMissingArchive.join(", ")}`,
  });

  // 8. Seed candidate-facing counts unchanged (LIVE & active == active for created_by is null)
  const [qLiveActive] = await prisma.$queryRaw<Array<{ cnt: bigint }>>`
    select count(*)::bigint as cnt from questions where created_by is null and publish_status = 'LIVE' and active = true
  `;
  const [qActive] = await prisma.$queryRaw<Array<{ cnt: bigint }>>`
    select count(*)::bigint as cnt from questions where created_by is null and active = true
  `;
  const [cqLiveActive] = await prisma.$queryRaw<Array<{ cnt: bigint }>>`
    select count(*)::bigint as cnt from coding_questions where created_by is null and publish_status = 'LIVE' and active = true
  `;
  const [cqActive] = await prisma.$queryRaw<Array<{ cnt: bigint }>>`
    select count(*)::bigint as cnt from coding_questions where created_by is null and active = true
  `;
  const qLiveCount = Number(qLiveActive?.cnt ?? 0);
  const qActiveCount = Number(qActive?.cnt ?? 0);
  const cqLiveCount = Number(cqLiveActive?.cnt ?? 0);
  const cqActiveCount = Number(cqActive?.cnt ?? 0);
  results.push({
    name: "Seed live question counts match seed active=true counts",
    passed: qLiveCount === qActiveCount && cqLiveCount === cqActiveCount,
    detail: `questions(seed LIVE+active=${qLiveCount}, active=${qActiveCount}); coding_questions(seed LIVE+active=${cqLiveCount}, active=${cqActiveCount})`,
  });

  // 9. Audit log rejects UPDATE and DELETE inside a rolled-back transaction
  let updateRejected = false;
  let deleteRejected = false;
  const probeId = `audit_probe_${Date.now()}`;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        insert into admin_audit_log (id, admin_user_id, action, entity_type, entity_id)
        values (${probeId}, 'probe-admin', 'CREATE', 'probe', 'probe-1')
      `;

      await tx.$executeRawUnsafe(`savepoint sp_upd`);
      try {
        await tx.$executeRaw`
          update admin_audit_log set action = 'MODIFIED' where id = ${probeId}
        `;
      } catch {
        updateRejected = true;
        await tx.$executeRawUnsafe(`rollback to savepoint sp_upd`);
      }

      await tx.$executeRawUnsafe(`savepoint sp_del`);
      try {
        await tx.$executeRaw`
          delete from admin_audit_log where id = ${probeId}
        `;
      } catch {
        deleteRejected = true;
        await tx.$executeRawUnsafe(`rollback to savepoint sp_del`);
      }

      throw new Error("ROLLBACK_PROBE");
    });
  } catch (err: any) {
    if (err?.message !== "ROLLBACK_PROBE") {
      throw err;
    }
  }
  results.push({
    name: "admin_audit_log rejects UPDATE and DELETE",
    passed: updateRejected && deleteRejected,
    detail: `updateRejected=${updateRejected}, deleteRejected=${deleteRejected} (rolled back cleanly)`,
  });

  // Print summary
  let anyFailed = false;
  console.log("=== Admin Foundation Schema Verification ===");
  for (const r of results) {
    const badge = r.passed ? "PASS" : "FAIL";
    if (!r.passed) anyFailed = true;
    console.log(`[${badge}] ${r.name} — ${r.detail}`);
  }

  if (anyFailed) {
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error("Verification script error:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
