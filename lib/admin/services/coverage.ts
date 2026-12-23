import { Prisma, type PrismaClient } from "@prisma/client";
import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/db";
import type { AdminUser } from "@/lib/admin/auth";
import { can } from "@/lib/admin/permissions";
import { AdminApiError } from "@/lib/admin/api";
import { writeAudit } from "@/lib/admin/audit";
import { CATALOG_CACHE_TAGS, revalidateCatalog } from "@/lib/catalog/cache";
import { buildInjectionSafeCsv } from "@/lib/admin/imports/csv";
import {
  checkAdminCoverageExportRateLimit,
  getCandidateCodeRunsQuotaStatus,
} from "@/lib/rate-limit";
import { getAdminAiBudgetStatus } from "@/lib/admin/aiBudget";
import { getDailyAiQuotaStatus } from "@/lib/ai-quota";
import {
  computeCoverageState,
  estimateLibrarySharePct,
  getCoverageThresholds,
  type CoverageState,
  type CoverageThresholds,
  type DifficultyCounts,
} from "@/lib/admin/coverage/definitions";
import type {
  CoverageRolesQueryInput,
  CoverageSkillsQueryInput,
  PublishRolePackageInput,
} from "@/lib/admin/validations/coverage";

type DbClient = PrismaClient | Prisma.TransactionClient;

const PAGE_SIZE = 50;
const MAX_EXPORT_ROWS = 5000;
const CACHE_TTL_SECONDS = 30;
const COVERAGE_CACHE_TAGS = [
  CATALOG_CACHE_TAGS.categories,
  CATALOG_CACHE_TAGS.areas,
  CATALOG_CACHE_TAGS.jobTitles,
  CATALOG_CACHE_TAGS.skills,
  CATALOG_CACHE_TAGS.jds,
  CATALOG_CACHE_TAGS.questions,
];

export interface RoleCoverageRowDTO {
  id: string;
  name: string;
  slug: string;
  areaId: string;
  areaName: string;
  categoryId: string;
  categoryName: string;
  assessmentFlow: string;
  publishStatus: string;
  active: boolean;
  updatedAt: string | null;
  relevantMcq: DifficultyCounts;
  areaFallbackOnlyMcq: DifficultyCounts;
  availableMcq: DifficultyCounts;
  directJobTitleMcqCount: number;
  relevantCodingCount: number;
  relevantCoding: DifficultyCounts;
  roleSpecificCodingCount: number;
  genericLanguageCodingCount: number;
  codingJobTitleLinksCount: number;
  liveSkillsCount: number;
  draftSkillsCount: number;
  waitingDraftMcqCount: number;
  waitingDraftJdCount: number;
  liveLibraryJdCount: number;
  state: CoverageState;
  mcqState: CoverageState;
  codingState: CoverageState | null;
  reasons: string[];
}

export interface RoleCoverageDetailDTO extends RoleCoverageRowDTO {
  areaLive: boolean;
  categoryLive: boolean;
  draftSkills: Array<{
    id: string;
    name: string;
    otherRolesCount: number;
  }>;
  liveSkills: Array<{ id: string; name: string }>;
  postPublishMcq: DifficultyCounts;
  postPublishCodingCount: number;
  postPublishCoding: DifficultyCounts;
  postPublishState: CoverageState;
  postPublishMcqState: CoverageState;
  postPublishCodingState: CoverageState | null;
  postPublishReasons: string[];
}

export interface AreaCoverageRowDTO {
  id: string;
  name: string;
  slug: string;
  categoryName: string;
  publishStatus: string;
  active: boolean;
  counts: DifficultyCounts;
  shortage: DifficultyCounts;
  state: CoverageState;
}

export interface SkillCoverageRowDTO {
  id: string;
  name: string;
  slug: string;
  groupName: string | null;
  areaId: string | null;
  areaName: string | null;
  publishStatus: string;
  active: boolean;
  mcq: DifficultyCounts;
  codingTotal: number;
  liveRolesCount: number;
  draftRolesCount: number;
  shortageTotal: number;
}

export interface AiDependencyRowDTO {
  id: string;
  name: string;
  hiddenForPrivacy: boolean;
  privacyReason: string | null;
  assessmentsCount: number | null;
  aiCount: number | null;
  libraryCount: number | null;
  aiPercent: number | null;
}

export interface AiDependencyDTO {
  windowDays: number;
  overall: {
    totalQuestions: number;
    aiCount: number;
    libraryCount: number;
    aiPercent: number;
    assessmentsCount: number;
  };
  topRoles: AiDependencyRowDTO[];
  topAreas: AiDependencyRowDTO[];
}

export interface CoverageOverviewDTO {
  thresholds: CoverageThresholds;
  liveRolesByState: Record<CoverageState, number>;
  draftRolesByState: Record<CoverageState, number>;
  liveCodingRolesByMcqState: Record<CoverageState, number>;
  liveCodingRolesByCodingState: Record<CoverageState, number>;
  draftCodingRolesByMcqState: Record<CoverageState, number>;
  draftCodingRolesByCodingState: Record<CoverageState, number>;
  zeroQuestionSkillsCount: number;
  generalPairsUnderMinCount: number;
  aiShare30dPercent: number;
  draftQuestionsWaitingCount: number;
  adminAiRemaining: number;
  adminAiDailyLimit: number;
  candidateAiUsedToday: number;
  candidateAiDailyLimit: number;
  candidateCodeRunsRemaining: number;
  candidateCodeRunsDailyLimit: number;
}

function assertCanView(admin: AdminUser): void {
  if (!can(admin.role, "view")) {
    throw new AdminApiError("Forbidden", 403);
  }
}

function assertCanPublish(admin: AdminUser): void {
  if (!can(admin.role, "publish")) {
    throw new AdminApiError("Forbidden", 403);
  }
}

function toCounts(e: number, m: number, h: number): DifficultyCounts {
  return { easy: e, medium: m, hard: h, total: e + m + h };
}

interface RawRoleAgg {
  id: string;
  name: string;
  slug: string;
  area_id: string;
  area_name: string;
  category_id: string;
  category_name: string;
  assessment_flow: string;
  publish_status: string;
  active: boolean;
  updated_at: Date | null;
  rel_easy: bigint;
  rel_medium: bigint;
  rel_hard: bigint;
  avail_easy: bigint;
  avail_medium: bigint;
  avail_hard: bigint;
  direct_jt_mcq: bigint;
  coding_easy: bigint;
  coding_medium: bigint;
  coding_hard: bigint;
  role_specific_coding: bigint;
  jt_coding_links: bigint;
  live_skills_count: bigint;
  draft_skills_count: bigint;
  waiting_draft_mcq: bigint;
  waiting_draft_jds: bigint;
  live_lib_jds: bigint;
}

async function computeAllRoleCoverageRows(
  db: DbClient = prisma
): Promise<RoleCoverageRowDTO[]> {
  const thresholds = getCoverageThresholds();

  const rows = await db.$queryRaw<RawRoleAgg[]>`
    with role_live_skills as (
      select jts.job_title_id, jts.skill_id
      from job_title_skills jts
      join skills s on s.id = jts.skill_id
      where s.publish_status = 'LIVE' and s.active = true
      union
      select jd.job_title_id, js.skill_id
      from job_descriptions jd
      join jd_skills js on js.job_description_id = jd.id
      join skills s on s.id = js.skill_id
      where jd.created_by_user_id is null
        and jd.publish_status = 'LIVE'
        and jd.active = true
        and s.publish_status = 'LIVE'
        and s.active = true
    ),
    role_all_non_archived_skills as (
      select jts.job_title_id, jts.skill_id, s.publish_status
      from job_title_skills jts
      join skills s on s.id = jts.skill_id
      where s.active = true
    ),
    eligible_mcq as (
      select distinct q.id, q.difficulty
      from questions q
      join question_skills qs on qs.question_id = q.id
      join skills s on s.id = qs.skill_id
      where q.publish_status = 'LIVE'
        and q.active = true
        and s.publish_status = 'LIVE'
        and s.active = true
    ),
    eligible_coding as (
      select distinct cq.id, cq.difficulty
      from coding_questions cq
      join coding_question_skills cqs on cqs.coding_question_id = cq.id
      join skills s on s.id = cqs.skill_id
      where cq.publish_status = 'LIVE'
        and cq.active = true
        and lower(cq.language) in ('javascript', 'python')
        and s.publish_status = 'LIVE'
        and s.active = true
    ),
    role_rel_mcq as (
      select job_title_id,
        count(*) filter (where difficulty = 'EASY') as easy,
        count(*) filter (where difficulty = 'MEDIUM') as medium,
        count(*) filter (where difficulty = 'HARD') as hard
      from (
        select rls.job_title_id, em.id, em.difficulty
        from role_live_skills rls
        join question_skills qs on qs.skill_id = rls.skill_id
        join eligible_mcq em on em.id = qs.question_id
        union
        select qjt.job_title_id, em.id, em.difficulty
        from question_job_titles qjt
        join eligible_mcq em on em.id = qjt.question_id
      ) u
      group by job_title_id
    ),
    role_avail_mcq as (
      select jt.id as job_title_id,
        count(distinct u.id) filter (where u.difficulty = 'EASY') as easy,
        count(distinct u.id) filter (where u.difficulty = 'MEDIUM') as medium,
        count(distinct u.id) filter (where u.difficulty = 'HARD') as hard
      from job_titles jt
      join (
        select rls.job_title_id as jtid, null::text as areaid, em.id, em.difficulty
        from role_live_skills rls
        join question_skills qs on qs.skill_id = rls.skill_id
        join eligible_mcq em on em.id = qs.question_id
        union
        select qjt.job_title_id as jtid, null::text as areaid, em.id, em.difficulty
        from question_job_titles qjt
        join eligible_mcq em on em.id = qjt.question_id
        union
        select null::text as jtid, qa.area_of_interest_id as areaid, em.id, em.difficulty
        from question_areas qa
        join eligible_mcq em on em.id = qa.question_id
      ) u on u.jtid = jt.id or u.areaid = jt.area_of_interest_id
      group by jt.id
    ),
    role_direct_jt as (
      select qjt.job_title_id, count(distinct em.id) as cnt
      from question_job_titles qjt
      join eligible_mcq em on em.id = qjt.question_id
      group by qjt.job_title_id
    ),
    role_rel_coding as (
      select
        rls.job_title_id,
        count(distinct ec.id) filter (where ec.difficulty = 'EASY') as coding_easy,
        count(distinct ec.id) filter (where ec.difficulty = 'MEDIUM') as coding_medium,
        count(distinct ec.id) filter (where ec.difficulty = 'HARD') as coding_hard,
        count(distinct ec.id) filter (where lower(rs.name) not in ('python', 'javascript')) as role_specific_coding
      from role_live_skills rls
      join skills rs on rs.id = rls.skill_id
      join coding_question_skills cqs on cqs.skill_id = rls.skill_id
      join eligible_coding ec on ec.id = cqs.coding_question_id
      group by rls.job_title_id
    ),
    role_jt_coding as (
      select cjt.job_title_id, count(distinct ec.id) as cnt
      from coding_question_job_titles cjt
      join eligible_coding ec on ec.id = cjt.coding_question_id
      group by cjt.job_title_id
    ),
    role_skill_counts as (
      select job_title_id,
        count(*) filter (where publish_status = 'LIVE') as live_cnt,
        count(*) filter (where publish_status = 'DRAFT') as draft_cnt
      from role_all_non_archived_skills
      group by job_title_id
    ),
    role_waiting_draft_mcq as (
      select rns.job_title_id, count(distinct q.id) as cnt
      from role_all_non_archived_skills rns
      join question_skills qs on qs.skill_id = rns.skill_id
      join questions q on q.id = qs.question_id
      where rns.publish_status = 'DRAFT'
        and q.publish_status = 'LIVE'
        and q.active = true
        and not exists (
          select 1 from eligible_mcq em where em.id = q.id
        )
      group by rns.job_title_id
    ),
    role_jd_counts as (
      select job_title_id,
        count(*) filter (where publish_status = 'LIVE' and active = true) as live_cnt,
        count(*) filter (where publish_status = 'DRAFT' and active = true) as draft_cnt
      from job_descriptions
      where created_by_user_id is null
      group by job_title_id
    )
    select
      jt.id,
      jt.name,
      jt.slug,
      a.id as area_id,
      a.name as area_name,
      c.id as category_id,
      c.name as category_name,
      jt.assessment_flow,
      jt.publish_status,
      jt.active,
      jt.updated_at,
      coalesce(rm.easy, 0)::bigint as rel_easy,
      coalesce(rm.medium, 0)::bigint as rel_medium,
      coalesce(rm.hard, 0)::bigint as rel_hard,
      coalesce(am.easy, 0)::bigint as avail_easy,
      coalesce(am.medium, 0)::bigint as avail_medium,
      coalesce(am.hard, 0)::bigint as avail_hard,
      coalesce(djt.cnt, 0)::bigint as direct_jt_mcq,
      coalesce(rc.coding_easy, 0)::bigint as coding_easy,
      coalesce(rc.coding_medium, 0)::bigint as coding_medium,
      coalesce(rc.coding_hard, 0)::bigint as coding_hard,
      coalesce(rc.role_specific_coding, 0)::bigint as role_specific_coding,
      coalesce(jtc.cnt, 0)::bigint as jt_coding_links,
      coalesce(sc.live_cnt, 0)::bigint as live_skills_count,
      coalesce(sc.draft_cnt, 0)::bigint as draft_skills_count,
      coalesce(wdm.cnt, 0)::bigint as waiting_draft_mcq,
      coalesce(jdc.draft_cnt, 0)::bigint as waiting_draft_jds,
      coalesce(jdc.live_cnt, 0)::bigint as live_lib_jds
    from job_titles jt
    join areas_of_interest a on a.id = jt.area_of_interest_id
    join categories c on c.id = a.category_id
    left join role_rel_mcq rm on rm.job_title_id = jt.id
    left join role_avail_mcq am on am.job_title_id = jt.id
    left join role_direct_jt djt on djt.job_title_id = jt.id
    left join role_rel_coding rc on rc.job_title_id = jt.id
    left join role_jt_coding jtc on jtc.job_title_id = jt.id
    left join role_skill_counts sc on sc.job_title_id = jt.id
    left join role_waiting_draft_mcq wdm on wdm.job_title_id = jt.id
    left join role_jd_counts jdc on jdc.job_title_id = jt.id
    order by jt.name asc
  `;

  return rows.map((r) => {
    const rel = toCounts(Number(r.rel_easy), Number(r.rel_medium), Number(r.rel_hard));
    const avail = toCounts(
      Math.max(Number(r.avail_easy), rel.easy),
      Math.max(Number(r.avail_medium), rel.medium),
      Math.max(Number(r.avail_hard), rel.hard)
    );
    const fallback = toCounts(
      Math.max(0, avail.easy - rel.easy),
      Math.max(0, avail.medium - rel.medium),
      Math.max(0, avail.hard - rel.hard)
    );
    const relCoding = toCounts(
      Number(r.coding_easy),
      Number(r.coding_medium),
      Number(r.coding_hard)
    );
    const roleSpecificCodingCount = Number(r.role_specific_coding);
    const genericLanguageCodingCount = Math.max(
      0,
      relCoding.total - roleSpecificCodingCount
    );
    const { state, reasons, mcqState, codingState } = computeCoverageState({
      flow: r.assessment_flow,
      relevantMcq: rel,
      relevantCoding: relCoding,
      thresholds,
    });

    return {
      id: r.id,
      name: r.name,
      slug: r.slug,
      areaId: r.area_id,
      areaName: r.area_name,
      categoryId: r.category_id,
      categoryName: r.category_name,
      assessmentFlow: r.assessment_flow,
      publishStatus: r.publish_status,
      active: r.active,
      updatedAt: r.updated_at ? r.updated_at.toISOString() : null,
      relevantMcq: rel,
      areaFallbackOnlyMcq: fallback,
      availableMcq: avail,
      directJobTitleMcqCount: Number(r.direct_jt_mcq),
      relevantCodingCount: relCoding.total,
      relevantCoding: relCoding,
      roleSpecificCodingCount,
      genericLanguageCodingCount,
      codingJobTitleLinksCount: Number(r.jt_coding_links),
      liveSkillsCount: Number(r.live_skills_count),
      draftSkillsCount: Number(r.draft_skills_count),
      waitingDraftMcqCount: Number(r.waiting_draft_mcq),
      waitingDraftJdCount: Number(r.waiting_draft_jds),
      liveLibraryJdCount: Number(r.live_lib_jds),
      state,
      mcqState,
      codingState,
      reasons,
    };
  });
}

async function computeAllAreaCoverageRows(
  db: DbClient = prisma
): Promise<AreaCoverageRowDTO[]> {
  const thresholds = getCoverageThresholds();
  const rows = await db.$queryRaw<
    Array<{
      id: string;
      name: string;
      slug: string;
      category_name: string;
      publish_status: string;
      active: boolean;
      easy: bigint;
      medium: bigint;
      hard: bigint;
    }>
  >`
    with eligible_mcq as (
      select distinct q.id, q.difficulty
      from questions q
      join question_skills qs on qs.question_id = q.id
      join skills s on s.id = qs.skill_id
      where q.publish_status = 'LIVE'
        and q.active = true
        and s.publish_status = 'LIVE'
        and s.active = true
    )
    select
      a.id,
      a.name,
      a.slug,
      c.name as category_name,
      a.publish_status,
      a.active,
      count(distinct em.id) filter (where em.difficulty = 'EASY')::bigint as easy,
      count(distinct em.id) filter (where em.difficulty = 'MEDIUM')::bigint as medium,
      count(distinct em.id) filter (where em.difficulty = 'HARD')::bigint as hard
    from areas_of_interest a
    join categories c on c.id = a.category_id
    left join question_areas qa on qa.area_of_interest_id = a.id
    left join eligible_mcq em on em.id = qa.question_id
    where a.assessment_classification = 'GENERAL'
    group by a.id, a.name, a.slug, c.name, a.publish_status, a.active
    order by a.display_order asc, a.name asc
  `;

  return rows.map((r) => {
    const counts = toCounts(Number(r.easy), Number(r.medium), Number(r.hard));
    const shortage = toCounts(
      Math.max(0, thresholds.targetPerDifficulty - counts.easy),
      Math.max(0, thresholds.targetPerDifficulty - counts.medium),
      Math.max(0, thresholds.targetPerDifficulty - counts.hard)
    );
    const { state } = computeCoverageState({
      flow: "GENERAL",
      relevantMcq: counts,
      codingCount: 0,
      thresholds,
    });
    return {
      id: r.id,
      name: r.name,
      slug: r.slug,
      categoryName: r.category_name,
      publishStatus: r.publish_status,
      active: r.active,
      counts,
      shortage,
      state,
    };
  });
}

async function computeAllSkillCoverageRows(
  db: DbClient = prisma
): Promise<SkillCoverageRowDTO[]> {
  const thresholds = getCoverageThresholds();
  const rows = await db.$queryRaw<
    Array<{
      id: string;
      name: string;
      slug: string;
      group_name: string | null;
      area_id: string | null;
      area_name: string | null;
      publish_status: string;
      active: boolean;
      easy: bigint;
      medium: bigint;
      hard: bigint;
      coding_total: bigint;
      live_roles: bigint;
      draft_roles: bigint;
    }>
  >`
    with mcq_by_skill as (
      select
        qs.skill_id,
        count(distinct q.id) filter (where q.difficulty = 'EASY') as easy,
        count(distinct q.id) filter (where q.difficulty = 'MEDIUM') as medium,
        count(distinct q.id) filter (where q.difficulty = 'HARD') as hard
      from question_skills qs
      join questions q on q.id = qs.question_id
      where q.publish_status = 'LIVE' and q.active = true
      group by qs.skill_id
    ),
    coding_by_skill as (
      select
        cqs.skill_id,
        count(distinct cq.id) as cnt
      from coding_question_skills cqs
      join coding_questions cq on cq.id = cqs.coding_question_id
      where cq.publish_status = 'LIVE' and cq.active = true
      group by cqs.skill_id
    ),
    roles_by_skill as (
      select
        jts.skill_id,
        count(distinct jt.id) filter (where jt.publish_status = 'LIVE' and jt.active = true) as live_roles,
        count(distinct jt.id) filter (where jt.publish_status = 'DRAFT' and jt.active = true) as draft_roles
      from job_title_skills jts
      join job_titles jt on jt.id = jts.job_title_id
      group by jts.skill_id
    )
    select
      s.id,
      s.name,
      s.slug,
      s.group_name,
      s.area_of_interest_id as area_id,
      a.name as area_name,
      s.publish_status,
      s.active,
      coalesce(m.easy, 0)::bigint as easy,
      coalesce(m.medium, 0)::bigint as medium,
      coalesce(m.hard, 0)::bigint as hard,
      coalesce(c.cnt, 0)::bigint as coding_total,
      coalesce(r.live_roles, 0)::bigint as live_roles,
      coalesce(r.draft_roles, 0)::bigint as draft_roles
    from skills s
    left join areas_of_interest a on a.id = s.area_of_interest_id
    left join mcq_by_skill m on m.skill_id = s.id
    left join coding_by_skill c on c.skill_id = s.id
    left join roles_by_skill r on r.skill_id = s.id
    order by s.name asc
  `;

  return rows.map((r) => {
    const mcq = toCounts(Number(r.easy), Number(r.medium), Number(r.hard));
    const codingTotal = Number(r.coding_total);
    const shortageTotal =
      Math.max(0, thresholds.targetPerDifficulty - mcq.easy) +
      Math.max(0, thresholds.targetPerDifficulty - mcq.medium) +
      Math.max(0, thresholds.targetPerDifficulty - mcq.hard);

    return {
      id: r.id,
      name: r.name,
      slug: r.slug,
      groupName: r.group_name,
      areaId: r.area_id,
      areaName: r.area_name,
      publishStatus: r.publish_status,
      active: r.active,
      mcq,
      codingTotal,
      liveRolesCount: Number(r.live_roles),
      draftRolesCount: Number(r.draft_roles),
      shortageTotal,
    };
  });
}

async function computeAiDependency(
  windowDays: number,
  db: DbClient = prisma
): Promise<AiDependencyDTO> {
  const since = new Date(Date.now() - windowDays * 24 * 60 * 60 * 1000);

  const [overallRows, roleRows, areaRows] = await Promise.all([
    db.$queryRaw<
      Array<{
        ai_cnt: bigint;
        lib_cnt: bigint;
        assessments_cnt: bigint;
      }>
    >`
      select
        count(*) filter (where aq.source = 'AI')::bigint as ai_cnt,
        count(*) filter (where aq.source = 'LIBRARY')::bigint as lib_cnt,
        count(distinct a.id)::bigint as assessments_cnt
      from assessments a
      join assessment_questions aq on aq.assessment_id = a.id
      where a.created_at >= ${since}
    `,
    db.$queryRaw<
      Array<{
        id: string;
        name: string;
        assessments_cnt: bigint;
        distinct_users_cnt: bigint;
        ai_cnt: bigint;
        lib_cnt: bigint;
      }>
    >`
      select
        jt.id,
        jt.name,
        count(distinct a.id)::bigint as assessments_cnt,
        count(distinct a.user_id)::bigint as distinct_users_cnt,
        count(*) filter (where aq.source = 'AI')::bigint as ai_cnt,
        count(*) filter (where aq.source = 'LIBRARY')::bigint as lib_cnt
      from assessments a
      join job_titles jt on jt.id = a.job_title_id
      join assessment_questions aq on aq.assessment_id = a.id
      where a.created_at >= ${since}
        and a.job_title_id is not null
      group by jt.id, jt.name
      order by ai_cnt desc, assessments_cnt desc
      limit 10
    `,
    db.$queryRaw<
      Array<{
        id: string;
        name: string;
        assessments_cnt: bigint;
        distinct_users_cnt: bigint;
        ai_cnt: bigint;
        lib_cnt: bigint;
      }>
    >`
      select
        ar.id,
        ar.name,
        count(distinct a.id)::bigint as assessments_cnt,
        count(distinct a.user_id)::bigint as distinct_users_cnt,
        count(*) filter (where aq.source = 'AI')::bigint as ai_cnt,
        count(*) filter (where aq.source = 'LIBRARY')::bigint as lib_cnt
      from assessments a
      join areas_of_interest ar on ar.id = a.area_of_interest_id
      join assessment_questions aq on aq.assessment_id = a.id
      where a.created_at >= ${since}
      group by ar.id, ar.name
      order by ai_cnt desc, assessments_cnt desc
      limit 10
    `,
  ]);

  const ov = overallRows[0];
  const aiCount = Number(ov?.ai_cnt ?? 0);
  const libraryCount = Number(ov?.lib_cnt ?? 0);
  const totalQuestions = aiCount + libraryCount;
  const aiPercent =
    totalQuestions > 0 ? Math.round((aiCount / totalQuestions) * 1000) / 10 : 0;

  const mapPrivacyRow = (r: {
    id: string;
    name: string;
    assessments_cnt: bigint;
    distinct_users_cnt: bigint;
    ai_cnt: bigint;
    lib_cnt: bigint;
  }): AiDependencyRowDTO => {
    const aCnt = Number(r.assessments_cnt);
    const uCnt = Number(r.distinct_users_cnt);
    if (aCnt < 5 || uCnt < 5) {
      return {
        id: r.id,
        name: r.name,
        hiddenForPrivacy: true,
        privacyReason: "fewer than 5 assessments",
        assessmentsCount: null,
        aiCount: null,
        libraryCount: null,
        aiPercent: null,
      };
    }
    const ai = Number(r.ai_cnt);
    const lib = Number(r.lib_cnt);
    const tot = ai + lib;
    return {
      id: r.id,
      name: r.name,
      hiddenForPrivacy: false,
      privacyReason: null,
      assessmentsCount: aCnt,
      aiCount: ai,
      libraryCount: lib,
      aiPercent: tot > 0 ? Math.round((ai / tot) * 1000) / 10 : 0,
    };
  };

  return {
    windowDays,
    overall: {
      totalQuestions,
      aiCount,
      libraryCount,
      aiPercent,
      assessmentsCount: Number(ov?.assessments_cnt ?? 0),
    },
    topRoles: roleRows.map(mapPrivacyRow),
    topAreas: areaRows.map(mapPrivacyRow),
  };
}

const getCachedRoles = unstable_cache(
  async () => computeAllRoleCoverageRows(prisma),
  ["admin-coverage-roles"],
  { revalidate: CACHE_TTL_SECONDS, tags: COVERAGE_CACHE_TAGS }
);

const getCachedAreas = unstable_cache(
  async () => computeAllAreaCoverageRows(prisma),
  ["admin-coverage-areas"],
  { revalidate: CACHE_TTL_SECONDS, tags: COVERAGE_CACHE_TAGS }
);

const getCachedSkills = unstable_cache(
  async () => computeAllSkillCoverageRows(prisma),
  ["admin-coverage-skills"],
  { revalidate: CACHE_TTL_SECONDS, tags: COVERAGE_CACHE_TAGS }
);

const getCachedAiDependency30 = unstable_cache(
  async () => computeAiDependency(30, prisma),
  ["admin-coverage-ai-30"],
  { revalidate: CACHE_TTL_SECONDS, tags: COVERAGE_CACHE_TAGS }
);

async function withCatalogCache<T>(
  cachedFn: () => Promise<T>,
  uncachedFn: () => Promise<T>,
  useCache: boolean
): Promise<T> {
  if (!useCache) return uncachedFn();
  try {
    return await cachedFn();
  } catch (err) {
    if (
      err instanceof Error &&
      err.message.includes("incrementalCache missing")
    ) {
      return uncachedFn();
    }
    throw err;
  }
}

export async function getSharedCoverageOverview(
  db: DbClient = prisma
): Promise<
  Omit<
    CoverageOverviewDTO,
    | "adminAiRemaining"
    | "adminAiDailyLimit"
    | "candidateAiUsedToday"
    | "candidateAiDailyLimit"
    | "candidateCodeRunsRemaining"
    | "candidateCodeRunsDailyLimit"
  >
> {
  const thresholds = getCoverageThresholds();
  const useCache = db === prisma;

  const [roles, areas, skills, ai30, draftQCount] = await Promise.all([
    withCatalogCache(getCachedRoles, () => computeAllRoleCoverageRows(db), useCache),
    withCatalogCache(getCachedAreas, () => computeAllAreaCoverageRows(db), useCache),
    withCatalogCache(getCachedSkills, () => computeAllSkillCoverageRows(db), useCache),
    withCatalogCache(getCachedAiDependency30, () => computeAiDependency(30, db), useCache),
    db.question.count({ where: { publish_status: "DRAFT", active: true } }),
  ]);

  const liveRolesByState: Record<CoverageState, number> = {
    READY: 0,
    USABLE: 0,
    NOT_READY: 0,
  };
  const draftRolesByState: Record<CoverageState, number> = {
    READY: 0,
    USABLE: 0,
    NOT_READY: 0,
  };
  const liveCodingRolesByMcqState: Record<CoverageState, number> = {
    READY: 0,
    USABLE: 0,
    NOT_READY: 0,
  };
  const liveCodingRolesByCodingState: Record<CoverageState, number> = {
    READY: 0,
    USABLE: 0,
    NOT_READY: 0,
  };
  const draftCodingRolesByMcqState: Record<CoverageState, number> = {
    READY: 0,
    USABLE: 0,
    NOT_READY: 0,
  };
  const draftCodingRolesByCodingState: Record<CoverageState, number> = {
    READY: 0,
    USABLE: 0,
    NOT_READY: 0,
  };

  for (const r of roles) {
    if (!r.active) continue;
    if (r.publishStatus === "LIVE") {
      liveRolesByState[r.state]++;
      if (r.assessmentFlow === "CODING" && r.codingState) {
        liveCodingRolesByMcqState[r.mcqState]++;
        liveCodingRolesByCodingState[r.codingState]++;
      }
    } else if (r.publishStatus === "DRAFT") {
      draftRolesByState[r.state]++;
      if (r.assessmentFlow === "CODING" && r.codingState) {
        draftCodingRolesByMcqState[r.mcqState]++;
        draftCodingRolesByCodingState[r.codingState]++;
      }
    }
  }

  const zeroQuestionSkillsCount = skills.filter(
    (s) => s.active && s.mcq.total === 0 && s.codingTotal === 0
  ).length;

  let generalPairsUnderMinCount = 0;
  for (const a of areas) {
    if (!a.active) continue;
    if (a.counts.easy < thresholds.minPerDifficulty) generalPairsUnderMinCount++;
    if (a.counts.medium < thresholds.minPerDifficulty) generalPairsUnderMinCount++;
    if (a.counts.hard < thresholds.minPerDifficulty) generalPairsUnderMinCount++;
  }

  return {
    thresholds,
    liveRolesByState,
    draftRolesByState,
    liveCodingRolesByMcqState,
    liveCodingRolesByCodingState,
    draftCodingRolesByMcqState,
    draftCodingRolesByCodingState,
    zeroQuestionSkillsCount,
    generalPairsUnderMinCount,
    aiShare30dPercent: ai30.overall.aiPercent,
    draftQuestionsWaitingCount: draftQCount,
  };
}

/**
 * Combines cached shared coverage overview with uncached per-admin & candidate AI usage.
 */
export async function getCoverageOverview(
  admin: AdminUser,
  db: DbClient = prisma
): Promise<CoverageOverviewDTO> {
  assertCanView(admin);

  const [shared, adminAi, candidateAi, candidateCode] = await Promise.all([
    getSharedCoverageOverview(db),
    getAdminAiBudgetStatus(admin.userId),
    getDailyAiQuotaStatus(),
    getCandidateCodeRunsQuotaStatus(),
  ]);

  return {
    ...shared,
    adminAiRemaining: adminAi.remainingToday,
    adminAiDailyLimit: adminAi.dailyLimit,
    candidateAiUsedToday: candidateAi.requestsToday,
    candidateAiDailyLimit: candidateAi.dailyLimit,
    candidateCodeRunsRemaining: candidateCode.remaining24h,
    candidateCodeRunsDailyLimit: candidateCode.dailyLimit,
  };
}

function filterAndSortRoles(
  all: RoleCoverageRowDTO[],
  query: CoverageRolesQueryInput
): RoleCoverageRowDTO[] {
  let list = all;
  if (query.status && query.status !== "ALL") {
    if (query.status === "ARCHIVED") list = list.filter((r) => !r.active);
    else list = list.filter((r) => r.active && r.publishStatus === query.status);
  } else {
    list = list.filter((r) => r.active);
  }

  if (query.categoryId) list = list.filter((r) => r.categoryId === query.categoryId);
  if (query.areaId) list = list.filter((r) => r.areaId === query.areaId);
  if (query.flow && query.flow !== "ALL") {
    list = list.filter((r) => r.assessmentFlow === query.flow);
  }
  if (query.readiness && query.readiness !== "ALL") {
    list = list.filter((r) => r.state === query.readiness);
  }
  if (query.onlyGaps) {
    list = list.filter((r) => r.state !== "READY");
  }
  if (query.search) {
    const q = query.search.toLowerCase();
    list = list.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.areaName.toLowerCase().includes(q)
    );
  }

  const rank: Record<CoverageState, number> = {
    NOT_READY: 0,
    USABLE: 1,
    READY: 2,
  };
  const sortMode = query.sort ?? "readiness";
  return [...list].sort((a, b) => {
    if (sortMode === "readiness") {
      const diff = rank[a.state] - rank[b.state];
      if (diff !== 0) return diff;
    } else if (sortMode === "total") {
      const aTot =
        a.assessmentFlow === "CODING"
          ? a.relevantCodingCount
          : a.relevantMcq.total;
      const bTot =
        b.assessmentFlow === "CODING"
          ? b.relevantCodingCount
          : b.relevantMcq.total;
      if (aTot !== bTot) return aTot - bTot;
    }
    return a.name.localeCompare(b.name);
  });
}

export async function listRoleCoverage(
  admin: AdminUser,
  query: CoverageRolesQueryInput,
  db: DbClient = prisma
): Promise<{
  items: RoleCoverageRowDTO[];
  totalCount: number;
  page: number;
  pageSize: number;
}> {
  assertCanView(admin);
  const all = await withCatalogCache(
    getCachedRoles,
    () => computeAllRoleCoverageRows(db),
    db === prisma
  );
  const filtered = filterAndSortRoles(all, query);
  const offset = (query.page - 1) * PAGE_SIZE;
  return {
    items: filtered.slice(offset, offset + PAGE_SIZE),
    totalCount: filtered.length,
    page: query.page,
    pageSize: PAGE_SIZE,
  };
}

export async function getRoleCoverageDetail(
  admin: AdminUser,
  roleId: string,
  db: DbClient = prisma
): Promise<RoleCoverageDetailDTO> {
  assertCanView(admin);
  const thresholds = getCoverageThresholds();
  const all = await withCatalogCache(
    getCachedRoles,
    () => computeAllRoleCoverageRows(db),
    db === prisma
  );
  const base = all.find((r) => r.id === roleId);
  if (!base) {
    throw new AdminApiError("Role not found.", 404);
  }

  const [jtRow, linkedSkills, postCounts] = await Promise.all([
    db.jobTitle.findUnique({
      where: { id: roleId },
      select: {
        areaOfInterest: {
          select: {
            publish_status: true,
            active: true,
            category: { select: { publish_status: true, active: true } },
          },
        },
      },
    }),
    db.jobTitleSkill.findMany({
      where: { jobTitleId: roleId },
      select: {
        skill: {
          select: {
            id: true,
            name: true,
            publish_status: true,
            active: true,
            _count: {
              select: {
                jobTitleSkills: {
                  where: { jobTitleId: { not: roleId } },
                },
              },
            },
          },
        },
      },
    }),
    db.$queryRaw<
      Array<{
        easy: bigint;
        medium: bigint;
        hard: bigint;
        coding_easy: bigint;
        coding_medium: bigint;
        coding_hard: bigint;
      }>
    >`
      with post_skills as (
        select jts.skill_id
        from job_title_skills jts
        join skills s on s.id = jts.skill_id
        where jts.job_title_id = ${roleId}
          and s.active = true
        union
        select js.skill_id
        from job_descriptions jd
        join jd_skills js on js.job_description_id = jd.id
        join skills s on s.id = js.skill_id
        where jd.job_title_id = ${roleId}
          and jd.created_by_user_id is null
          and jd.publish_status = 'LIVE'
          and jd.active = true
          and s.publish_status = 'LIVE'
          and s.active = true
      ),
      post_mcq as (
        select distinct q.id, q.difficulty
        from questions q
        join question_skills qs on qs.question_id = q.id
        join post_skills ps on ps.skill_id = qs.skill_id
        where q.publish_status = 'LIVE' and q.active = true
        union
        select distinct q.id, q.difficulty
        from questions q
        join question_job_titles qjt on qjt.question_id = q.id
        join question_skills qs on qs.question_id = q.id
        join skills s on s.id = qs.skill_id
        where qjt.job_title_id = ${roleId}
          and q.publish_status = 'LIVE'
          and q.active = true
          and ((s.publish_status = 'LIVE' and s.active = true) or s.id in (select skill_id from post_skills))
      ),
      post_coding as (
        select distinct cq.id, cq.difficulty
        from coding_questions cq
        join coding_question_skills cqs on cqs.coding_question_id = cq.id
        join post_skills ps on ps.skill_id = cqs.skill_id
        where cq.publish_status = 'LIVE'
          and cq.active = true
          and lower(cq.language) in ('javascript', 'python')
      )
      select
        (select count(*) filter (where difficulty = 'EASY') from post_mcq)::bigint as easy,
        (select count(*) filter (where difficulty = 'MEDIUM') from post_mcq)::bigint as medium,
        (select count(*) filter (where difficulty = 'HARD') from post_mcq)::bigint as hard,
        (select count(*) filter (where difficulty = 'EASY') from post_coding)::bigint as coding_easy,
        (select count(*) filter (where difficulty = 'MEDIUM') from post_coding)::bigint as coding_medium,
        (select count(*) filter (where difficulty = 'HARD') from post_coding)::bigint as coding_hard
    `,
  ]);

  const pc = postCounts[0];
  const postPublishMcq = toCounts(
    Number(pc?.easy ?? 0),
    Number(pc?.medium ?? 0),
    Number(pc?.hard ?? 0)
  );
  const postPublishCoding = toCounts(
    Number(pc?.coding_easy ?? 0),
    Number(pc?.coding_medium ?? 0),
    Number(pc?.coding_hard ?? 0)
  );
  const postPublishCodingCount = postPublishCoding.total;
  const postEval = computeCoverageState({
    flow: base.assessmentFlow,
    relevantMcq: postPublishMcq,
    relevantCoding: postPublishCoding,
    thresholds,
  });

  const draftSkills = linkedSkills
    .filter((l) => l.skill.active && l.skill.publish_status === "DRAFT")
    .map((l) => ({
      id: l.skill.id,
      name: l.skill.name,
      otherRolesCount: l.skill._count.jobTitleSkills,
    }));

  const liveSkills = linkedSkills
    .filter((l) => l.skill.active && l.skill.publish_status === "LIVE")
    .map((l) => ({ id: l.skill.id, name: l.skill.name }));

  return {
    ...base,
    areaLive: Boolean(
      jtRow?.areaOfInterest.active &&
        jtRow?.areaOfInterest.publish_status === "LIVE"
    ),
    categoryLive: Boolean(
      jtRow?.areaOfInterest.category.active &&
        jtRow?.areaOfInterest.category.publish_status === "LIVE"
    ),
    draftSkills,
    liveSkills,
    postPublishMcq,
    postPublishCodingCount,
    postPublishCoding,
    postPublishState: postEval.state,
    postPublishMcqState: postEval.mcqState,
    postPublishCodingState: postEval.codingState,
    postPublishReasons: postEval.reasons,
  };
}

export async function listAreaCoverage(
  admin: AdminUser,
  db: DbClient = prisma
): Promise<{ items: AreaCoverageRowDTO[] }> {
  assertCanView(admin);
  const items = await withCatalogCache(
    getCachedAreas,
    () => computeAllAreaCoverageRows(db),
    db === prisma
  );
  return { items };
}

function filterSkills(
  all: SkillCoverageRowDTO[],
  query: CoverageSkillsQueryInput
): SkillCoverageRowDTO[] {
  let list = all;
  if (query.status && query.status !== "ALL") {
    if (query.status === "ARCHIVED") list = list.filter((s) => !s.active);
    else list = list.filter((s) => s.active && s.publishStatus === query.status);
  } else {
    list = list.filter((s) => s.active);
  }
  if (query.group) list = list.filter((s) => s.groupName === query.group);
  if (query.areaId) list = list.filter((s) => s.areaId === query.areaId);
  if (query.kind === "MCQ") list = list.filter((s) => s.mcq.total > 0);
  else if (query.kind === "CODING") list = list.filter((s) => s.codingTotal > 0);
  if (query.onlyZero) {
    list = list.filter((s) => s.mcq.total === 0 && s.codingTotal === 0);
  }
  if (query.usedByLiveRoles) {
    list = list.filter((s) => s.liveRolesCount > 0);
  }
  if (query.search) {
    const q = query.search.toLowerCase();
    list = list.filter((s) => s.name.toLowerCase().includes(q));
  }
  return list;
}

export async function listSkillCoverage(
  admin: AdminUser,
  query: CoverageSkillsQueryInput,
  db: DbClient = prisma
): Promise<{
  items: SkillCoverageRowDTO[];
  totalCount: number;
  page: number;
  pageSize: number;
}> {
  assertCanView(admin);
  const all = await withCatalogCache(
    getCachedSkills,
    () => computeAllSkillCoverageRows(db),
    db === prisma
  );
  const filtered = filterSkills(all, query);
  const offset = (query.page - 1) * PAGE_SIZE;
  return {
    items: filtered.slice(offset, offset + PAGE_SIZE),
    totalCount: filtered.length,
    page: query.page,
    pageSize: PAGE_SIZE,
  };
}

export async function getAiDependency(
  admin: AdminUser,
  windowDays: number = 30,
  db: DbClient = prisma
): Promise<AiDependencyDTO> {
  assertCanView(admin);
  if (windowDays === 30 && db === prisma) {
    return withCatalogCache(
      getCachedAiDependency30,
      () => computeAiDependency(30, prisma),
      true
    );
  }
  return computeAiDependency(windowDays, db);
}

export async function exportCoverageGapsCsv(
  admin: AdminUser,
  scope: "roles" | "areas" | "skills",
  filters: Record<string, unknown>,
  db: PrismaClient = prisma
): Promise<{ csv: string; rowCount: number }> {
  assertCanView(admin);

  const rl = await checkAdminCoverageExportRateLimit(admin.userId);
  if (!rl.allowed) {
    throw new AdminApiError(
      "Coverage export rate limit reached (10 per hour). Please wait before exporting again.",
      429
    );
  }

  const thresholds = getCoverageThresholds();
  const rows: Array<Array<string | number>> = [];

  if (scope === "roles") {
    const all = await computeAllRoleCoverageRows(db);
    const filtered = filterAndSortRoles(all, filters as CoverageRolesQueryInput);
    for (const r of filtered) {
      for (const [diff, cur, avail] of [
        ["EASY", r.relevantMcq.easy, r.availableMcq.easy],
        ["MEDIUM", r.relevantMcq.medium, r.availableMcq.medium],
        ["HARD", r.relevantMcq.hard, r.availableMcq.hard],
      ] as const) {
        rows.push([
          "MCQ",
          "Role",
          r.name,
          diff,
          cur,
          thresholds.targetPerDifficulty,
          Math.max(0, thresholds.targetPerDifficulty - cur),
          avail,
          `${estimateLibrarySharePct(avail, 10)}%`,
          `${estimateLibrarySharePct(avail, 20)}%`,
        ]);
      }
      if (r.assessmentFlow === "CODING") {
        for (const [diff, cur] of [
          ["EASY", r.relevantCoding.easy],
          ["MEDIUM", r.relevantCoding.medium],
          ["HARD", r.relevantCoding.hard],
        ] as const) {
          rows.push([
            "CODING",
            "Role",
            r.name,
            diff,
            cur,
            thresholds.minCodingPerDifficulty,
            Math.max(0, thresholds.minCodingPerDifficulty - cur),
            "",
            "",
            "",
          ]);
        }
      }
      if (rows.length >= MAX_EXPORT_ROWS) break;
    }
  } else if (scope === "areas") {
    const all = await computeAllAreaCoverageRows(db);
    for (const a of all) {
      for (const [diff, cur, sh] of [
        ["EASY", a.counts.easy, a.shortage.easy],
        ["MEDIUM", a.counts.medium, a.shortage.medium],
        ["HARD", a.counts.hard, a.shortage.hard],
      ] as const) {
        rows.push([
          "MCQ",
          "Topic area",
          a.name,
          diff,
          cur,
          thresholds.targetPerDifficulty,
          sh,
          cur,
          `${estimateLibrarySharePct(cur, 10)}%`,
          `${estimateLibrarySharePct(cur, 20)}%`,
        ]);
      }
      if (rows.length >= MAX_EXPORT_ROWS) break;
    }
  } else {
    const all = await computeAllSkillCoverageRows(db);
    const filtered = filterSkills(all, filters as CoverageSkillsQueryInput);
    for (const s of filtered) {
      for (const [diff, cur] of [
        ["EASY", s.mcq.easy],
        ["MEDIUM", s.mcq.medium],
        ["HARD", s.mcq.hard],
      ] as const) {
        rows.push([
          "MCQ",
          "Skill",
          s.name,
          diff,
          cur,
          thresholds.targetPerDifficulty,
          Math.max(0, thresholds.targetPerDifficulty - cur),
          "",
          "",
          "",
        ]);
      }
      if (rows.length >= MAX_EXPORT_ROWS) break;
    }
  }

  const trimmed = rows.slice(0, MAX_EXPORT_ROWS);
  const csv = buildInjectionSafeCsv(
    [
      "kind",
      "scope_type",
      "name",
      "difficulty",
      "current",
      "target",
      "shortage",
      "available_with_fallback",
      "library_share_10_pct",
      "library_share_20_pct",
    ],
    trimmed.map((row) => row.map((cell) => String(cell)))
  );

  await db.$transaction(async (tx) => {
    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "EXPORT",
      entityType: "COVERAGE_REPORT",
      entityId: null,
      before: null,
      after: { scope, filters, rowCount: trimmed.length },
    });
  });

  return { csv, rowCount: trimmed.length };
}

export async function publishRolePackage(
  admin: AdminUser,
  roleId: string,
  input: PublishRolePackageInput,
  db: PrismaClient = prisma
): Promise<{
  roleId: string;
  publishedRole: boolean;
  publishedSkillIds: string[];
  postPublishState: CoverageState;
  forced: boolean;
}> {
  assertCanPublish(admin);
  const thresholds = getCoverageThresholds();

  const result = await db.$transaction(async (tx) => {
    const lockedRows = await tx.$queryRaw<
      Array<{
        id: string;
        name: string;
        assessment_flow: string;
        publish_status: string;
        active: boolean;
        updated_at: Date | null;
        area_id: string;
      }>
    >`
      select id, name, assessment_flow, publish_status, active, updated_at, area_of_interest_id as area_id
      from job_titles
      where id = ${roleId}
      for update
    `;
    const role = lockedRows[0];
    if (!role) {
      throw new AdminApiError("Role not found.", 404);
    }
    if (!role.active) {
      throw new AdminApiError(
        "Archived roles cannot be published. Restore it first.",
        400
      );
    }

    const currentUpdatedAt = role.updated_at ? role.updated_at.toISOString() : null;
    if (currentUpdatedAt !== input.expectedUpdatedAt) {
      throw new AdminApiError(
        "This role was modified by another admin. Refresh and try again.",
        409
      );
    }

    if (
      input.confirmName.trim().toLowerCase() !== role.name.trim().toLowerCase()
    ) {
      throw new AdminApiError(
        "Typed role name does not match. Enter the exact role name to confirm.",
        400
      );
    }

    const area = await tx.areaOfInterest.findUnique({
      where: { id: role.area_id },
      select: {
        id: true,
        name: true,
        publish_status: true,
        active: true,
        category: {
          select: { id: true, name: true, publish_status: true, active: true },
        },
      },
    });

    if (
      !area ||
      !area.active ||
      area.publish_status !== "LIVE" ||
      !area.category.active ||
      area.category.publish_status !== "LIVE"
    ) {
      throw new AdminApiError(
        "Publish the parent category and area first before publishing this role.",
        400
      );
    }

    // Collect ONLY this role's linked skills that are DRAFT and active (never archived skills)
    const linkedSkills = await tx.jobTitleSkill.findMany({
      where: { jobTitleId: role.id },
      select: {
        skill: {
          select: {
            id: true,
            name: true,
            publish_status: true,
            active: true,
            updated_at: true,
          },
        },
      },
    });

    const draftActiveSkills = linkedSkills
      .map((l) => l.skill)
      .filter((s) => s.active && s.publish_status === "DRAFT");

    const needsRolePublish = role.publish_status === "DRAFT";
    if (!needsRolePublish && draftActiveSkills.length === 0) {
      throw new AdminApiError(
        "This role and all its active linked skills are already LIVE.",
        400
      );
    }

    // Recompute readiness AS IF draftActiveSkills were LIVE
    const postCounts = await tx.$queryRaw<
      Array<{
        easy: bigint;
        medium: bigint;
        hard: bigint;
        coding_easy: bigint;
        coding_medium: bigint;
        coding_hard: bigint;
      }>
    >`
      with post_skills as (
        select jts.skill_id
        from job_title_skills jts
        join skills s on s.id = jts.skill_id
        where jts.job_title_id = ${role.id}
          and s.active = true
        union
        select js.skill_id
        from job_descriptions jd
        join jd_skills js on js.job_description_id = jd.id
        join skills s on s.id = js.skill_id
        where jd.job_title_id = ${role.id}
          and jd.created_by_user_id is null
          and jd.publish_status = 'LIVE'
          and jd.active = true
          and s.publish_status = 'LIVE'
          and s.active = true
      ),
      post_mcq as (
        select distinct q.id, q.difficulty
        from questions q
        join question_skills qs on qs.question_id = q.id
        join post_skills ps on ps.skill_id = qs.skill_id
        where q.publish_status = 'LIVE' and q.active = true
        union
        select distinct q.id, q.difficulty
        from questions q
        join question_job_titles qjt on qjt.question_id = q.id
        join question_skills qs on qs.question_id = q.id
        join skills s on s.id = qs.skill_id
        where qjt.job_title_id = ${role.id}
          and q.publish_status = 'LIVE'
          and q.active = true
          and ((s.publish_status = 'LIVE' and s.active = true) or s.id in (select skill_id from post_skills))
      ),
      post_coding as (
        select distinct cq.id, cq.difficulty
        from coding_questions cq
        join coding_question_skills cqs on cqs.coding_question_id = cq.id
        join post_skills ps on ps.skill_id = cqs.skill_id
        where cq.publish_status = 'LIVE'
          and cq.active = true
          and lower(cq.language) in ('javascript', 'python')
      )
      select
        (select count(*) filter (where difficulty = 'EASY') from post_mcq)::bigint as easy,
        (select count(*) filter (where difficulty = 'MEDIUM') from post_mcq)::bigint as medium,
        (select count(*) filter (where difficulty = 'HARD') from post_mcq)::bigint as hard,
        (select count(*) filter (where difficulty = 'EASY') from post_coding)::bigint as coding_easy,
        (select count(*) filter (where difficulty = 'MEDIUM') from post_coding)::bigint as coding_medium,
        (select count(*) filter (where difficulty = 'HARD') from post_coding)::bigint as coding_hard
    `;

    const pc = postCounts[0];
    const postMcq = toCounts(
      Number(pc?.easy ?? 0),
      Number(pc?.medium ?? 0),
      Number(pc?.hard ?? 0)
    );
    const postCodingCounts = toCounts(
      Number(pc?.coding_easy ?? 0),
      Number(pc?.coding_medium ?? 0),
      Number(pc?.coding_hard ?? 0)
    );
    const postCoding = postCodingCounts.total;
    const postEval = computeCoverageState({
      flow: role.assessment_flow,
      relevantMcq: postMcq,
      relevantCoding: postCodingCounts,
      thresholds,
    });

    const forced = Boolean(input.force);
    if (postEval.state === "NOT_READY") {
      if (!forced) {
        throw new AdminApiError(
          "Role is NOT READY after publishing its draft skills.",
          422,
          {
            state: postEval.state,
            reasons: postEval.reasons,
            relevantMcq: postMcq,
            relevantCoding: postCoding,
          }
        );
      }
      if (input.confirmForce !== "PUBLISH ANYWAY") {
        throw new AdminApiError(
          'Type "PUBLISH ANYWAY" to force publishing a Not ready role.',
          400
        );
      }
    }

    const now = new Date();
    const publishedSkillIds: string[] = [];

    for (const sk of draftActiveSkills) {
      await tx.skill.update({
        where: { id: sk.id },
        data: {
          publish_status: "LIVE",
          published_at: now,
          published_by: admin.userId,
          updated_at: now,
          updated_by: admin.userId,
        },
      });
      publishedSkillIds.push(sk.id);
      await writeAudit(tx, {
        adminUserId: admin.userId,
        action: "SKILL_PUBLISH",
        entityType: "SKILL",
        entityId: sk.id,
        before: { name: sk.name, publish_status: "DRAFT" },
        after: { name: sk.name, publish_status: "LIVE", via: "PUBLISH_PACKAGE" },
      });
    }

    if (needsRolePublish) {
      await tx.jobTitle.update({
        where: { id: role.id },
        data: {
          publish_status: "LIVE",
          published_at: now,
          published_by: admin.userId,
          updated_at: now,
          updated_by: admin.userId,
        },
      });
      await writeAudit(tx, {
        adminUserId: admin.userId,
        action: "JOB_TITLE_PUBLISH",
        entityType: "JOB_TITLE",
        entityId: role.id,
        before: { name: role.name, publish_status: "DRAFT" },
        after: { name: role.name, publish_status: "LIVE", via: "PUBLISH_PACKAGE" },
      });
    }

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "PUBLISH_PACKAGE",
      entityType: "JOB_TITLE",
      entityId: role.id,
      before: { publish_status: role.publish_status },
      after: {
        roleName: role.name,
        publishedRole: needsRolePublish,
        publishedSkillIds,
        publishedSkillsCount: publishedSkillIds.length,
        postPublishState: postEval.state,
        relevantMcq: postMcq,
        relevantCoding: postCoding,
        forced,
      },
    });

    return {
      roleId: role.id,
      publishedRole: needsRolePublish,
      publishedSkillIds,
      postPublishState: postEval.state,
      forced,
    };
  });

  revalidateCatalog();
  return result;
}
