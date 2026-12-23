import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/db";
import { CATALOG_CACHE_TAGS } from "@/lib/catalog/cache";
import { getCoverageThresholds } from "@/lib/admin/coverage/definitions";

export function isCandidateCodingRequiresLibrary(): boolean {
  return process.env.CANDIDATE_CODING_REQUIRES_LIBRARY !== "0";
}

/**
 * Computes whether a role has enough eligible LIVE coding questions
 * (language in {'javascript', 'python'}, reachable through the role's LIVE skills,
 * at least COVERAGE_MIN_CODING) using the exact same rules as lib/admin/coverage.
 * Returns only a boolean, never counts.
 */
export async function computeRoleCodingAvailable(
  jobTitleId: string
): Promise<boolean> {
  const { minCoding } = getCoverageThresholds();
  const rows = await prisma.$queryRaw<Array<{ cnt: bigint }>>`
    with role_live_skills as (
      select jts.skill_id
      from job_title_skills jts
      join skills s on s.id = jts.skill_id
      where jts.job_title_id = ${jobTitleId}
        and s.publish_status = 'LIVE'
        and s.active = true
      union
      select js.skill_id
      from job_descriptions jd
      join jd_skills js on js.job_description_id = jd.id
      join skills s on s.id = js.skill_id
      where jd.job_title_id = ${jobTitleId}
        and jd.created_by_user_id is null
        and jd.publish_status = 'LIVE'
        and jd.active = true
        and s.publish_status = 'LIVE'
        and s.active = true
    )
    select count(distinct cq.id)::bigint as cnt
    from coding_questions cq
    join coding_question_skills cqs on cqs.coding_question_id = cq.id
    join role_live_skills rls on rls.skill_id = cqs.skill_id
    where cq.publish_status = 'LIVE'
      and cq.active = true
      and lower(cq.language) in ('javascript', 'python')
  `;
  return Number(rows[0]?.cnt ?? 0) >= minCoding;
}

export async function isRoleCodingAvailable(
  jobTitleId: string
): Promise<boolean> {
  const cached = unstable_cache(
    async () => computeRoleCodingAvailable(jobTitleId),
    ["catalog-role-coding-available", jobTitleId],
    {
      revalidate: 60,
      tags: [
        CATALOG_CACHE_TAGS.jobTitles,
        CATALOG_CACHE_TAGS.skills,
        CATALOG_CACHE_TAGS.jds,
        CATALOG_CACHE_TAGS.questions,
      ],
    }
  );

  try {
    return await cached();
  } catch (err) {
    if (
      err instanceof Error &&
      err.message.includes("incrementalCache missing")
    ) {
      return computeRoleCodingAvailable(jobTitleId);
    }
    throw err;
  }
}
