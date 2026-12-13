-- Read-only readiness check (no updates, no begin/commit).
-- Leave role_names empty (array[]::text[]) to inspect all DRAFT roles created via bulk SQL / admin,
-- or fill in specific role names (e.g. array['Python Developer', 'JavaScript Developer']) to filter.

with params as (
  select array[]::text[] as role_names
),
target_roles as (
  select
    jt.id as job_title_id,
    jt.name as role_name,
    a.name as area_name,
    jt.assessment_flow,
    jt.publish_status
  from job_titles jt
  join areas_of_interest a on a.id = jt.area_of_interest_id
  cross join params p
  where jt.active = true
    and (
      (coalesce(array_length(p.role_names, 1), 0) > 0
        and lower(trim(jt.name)) = any(select lower(trim(x)) from unnest(p.role_names) as x))
      or
      (coalesce(array_length(p.role_names, 1), 0) = 0
        and jt.publish_status = 'DRAFT'
        and jt.created_by is not null)
    )
)
select
  tr.role_name,
  tr.area_name,
  tr.assessment_flow,
  tr.publish_status,
  count(distinct case when s.active = true then s.id end) as linked_skills_count,
  count(distinct case when s.active = true and s.publish_status = 'LIVE' then s.id end) as live_skills_count,
  count(distinct case when s.active = true and s.publish_status = 'DRAFT' then s.id end) as draft_skills_count,
  coalesce(
    string_agg(distinct case when s.active = true and s.publish_status = 'DRAFT' then s.name end, ', '),
    ''
  ) as draft_skill_names,
  count(distinct case when q.active = true and q.publish_status = 'LIVE' then q.id end) as live_mcq_count,
  count(distinct case when q.active = true and q.publish_status = 'DRAFT' then q.id end) as draft_mcq_count,
  count(distinct case when s.active = true and s.publish_status = 'LIVE' and cq.active = true and cq.publish_status = 'LIVE' then cq.id end) as live_coding_count,
  count(distinct case when cjt_cq.active = true and cjt_cq.publish_status = 'LIVE' then cjt_cq.id end) as coding_job_title_links
from target_roles tr
left join job_title_skills jts on jts.job_title_id = tr.job_title_id
left join skills s on s.id = jts.skill_id
left join question_skills qs on qs.skill_id = s.id and s.active = true
left join questions q on q.id = qs.question_id
left join coding_question_skills cqs on cqs.skill_id = s.id and s.active = true
left join coding_questions cq on cq.id = cqs.coding_question_id
left join coding_question_job_titles cjt on cjt.job_title_id = tr.job_title_id
left join coding_questions cjt_cq on cjt_cq.id = cjt.coding_question_id
group by tr.job_title_id, tr.role_name, tr.area_name, tr.assessment_flow, tr.publish_status
order by tr.role_name;
