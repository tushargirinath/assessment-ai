-- Template: Publish selected roles and skills by explicit name (NOT to be run now).
-- HOW TO USE:
--   1. Uncomment the block below (remove /* and */).
--   2. Edit v_role_names and/or v_skill_names with the exact role/skill names to publish.
--   3. Review the entire script after every edit before running it once in Supabase SQL Editor.
-- IMPORTANT:
--   - Skills must be published (LIVE) before questions linked to them become eligible for candidates.
--   - Refuses to run when both name arrays are empty.
--   - Refuses to run if any listed name matches 0 or more than 1 row.
--   - Refuses to publish any archived skill or archived role (active = false).
--   - Refuses to publish any job title whose parent area or category is not LIVE (and active = true).
--   - Readiness gate checks minimum eligible questions BEFORE any update (override only with v_force := true).

/*
begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

create temp table _pub_010_target_roles (
  job_title_id text not null,
  role_name text not null,
  area_name text not null,
  assessment_flow text not null
) on commit drop;

do $$
declare
  v_admin_id text;
  v_bad_roles text;
  v_bad_skills text;
  v_archived_skills text;
  v_archived_roles text;
  v_unlive_parents text;
  v_draft_skill_changes integer := 0;
  v_draft_role_changes integer := 0;
  v_below_min text;

  v_role_names text[] := array[]::text[];
  v_skill_names text[] := array[]::text[];

  v_min_live_mcq integer := 30;
  v_min_live_coding integer := 3;
  v_force boolean := false;

  r record;
begin
  -- 1. Require at least one role or skill name
  if coalesce(array_length(v_role_names, 1), 0) = 0
     and coalesce(array_length(v_skill_names, 1), 0) = 0 then
    raise exception 'Both v_role_names and v_skill_names are empty; edit the lists first.';
  end if;

  -- 2. Resolve admin user id
  select id into v_admin_id
  from profiles
  where email = 'tushargirinath26@gmail.com'
  limit 1;

  if v_admin_id is null then
    raise exception 'Profile not found for email tushargirinath26@gmail.com. Aborting.';
  end if;

  -- 3. Validate every listed role name matches exactly one job_title (case-insensitive)
  if coalesce(array_length(v_role_names, 1), 0) > 0 then
    select string_agg(req.name || ' (matches=' || req.cnt || ')', ', ')
    into v_bad_roles
    from (
      select
        trim(x) as name,
        (select count(*) from job_titles jt where lower(trim(jt.name)) = lower(trim(x))) as cnt
      from unnest(v_role_names) as x
    ) req
    where req.cnt <> 1;

    if v_bad_roles is not null then
      raise exception 'Each listed role must match exactly one job_title: %', v_bad_roles;
    end if;
  end if;

  -- 4. Validate every listed skill name matches exactly one skill (case-insensitive)
  if coalesce(array_length(v_skill_names, 1), 0) > 0 then
    select string_agg(req.name || ' (matches=' || req.cnt || ')', ', ')
    into v_bad_skills
    from (
      select
        trim(x) as name,
        (select count(*) from skills s where lower(trim(s.name)) = lower(trim(x))) as cnt
      from unnest(v_skill_names) as x
    ) req
    where req.cnt <> 1;

    if v_bad_skills is not null then
      raise exception 'Each listed skill must match exactly one skill: %', v_bad_skills;
    end if;
  end if;

  -- 5. Guard: Refuse archived skills and archived roles
  select string_agg(s.name, ', ')
  into v_archived_skills
  from skills s
  where s.active = false
    and lower(trim(s.name)) = any(
      select lower(trim(x)) from unnest(v_skill_names) as x
    );

  if v_archived_skills is not null then
    raise exception 'Cannot publish archived skill(s): %. Restore them first.', v_archived_skills;
  end if;

  select string_agg(jt.name, ', ')
  into v_archived_roles
  from job_titles jt
  where jt.active = false
    and lower(trim(jt.name)) = any(
      select lower(trim(x)) from unnest(v_role_names) as x
    );

  if v_archived_roles is not null then
    raise exception 'Cannot publish archived role(s): %. Restore them first.', v_archived_roles;
  end if;

  -- 6. Guard: Refuse if nothing in either list is DRAFT (all already LIVE)
  select count(*) into v_draft_skill_changes
  from skills s
  where s.active = true
    and s.publish_status = 'DRAFT'
    and lower(trim(s.name)) = any(select lower(trim(x)) from unnest(v_skill_names) as x);

  select count(*) into v_draft_role_changes
  from job_titles jt
  where jt.active = true
    and jt.publish_status = 'DRAFT'
    and lower(trim(jt.name)) = any(select lower(trim(x)) from unnest(v_role_names) as x);

  if v_draft_skill_changes = 0 and v_draft_role_changes = 0 then
    raise exception 'Nothing to publish: all listed roles and skills are already LIVE.';
  end if;

  -- 7. Guard: Refuse to publish any DRAFT job title whose area or category is not LIVE and active
  select string_agg(jt.name || ' (area=' || a.publish_status || '/active=' || a.active || ', cat=' || c.publish_status || '/active=' || c.active || ')', '; ')
  into v_unlive_parents
  from job_titles jt
  join areas_of_interest a on a.id = jt.area_of_interest_id
  join categories c on c.id = a.category_id
  where jt.active = true
    and jt.publish_status = 'DRAFT'
    and lower(trim(jt.name)) = any(
      select lower(trim(x)) from unnest(v_role_names) as x
    )
    and (a.publish_status <> 'LIVE' or a.active = false or c.publish_status <> 'LIVE' or c.active = false);

  if v_unlive_parents is not null then
    raise exception 'Cannot publish job title(s) because parent area or category is not LIVE: %', v_unlive_parents;
  end if;

  -- 8. Readiness gate BEFORE any update (checks post-publish eligible counts)
  if coalesce(array_length(v_role_names, 1), 0) > 0 then
    with target_roles as (
      select jt.id, jt.name, jt.assessment_flow
      from job_titles jt
      where jt.active = true
        and lower(trim(jt.name)) = any(select lower(trim(x)) from unnest(v_role_names) as x)
    ),
    post_skills as (
      select jts.job_title_id, s.id as skill_id
      from job_title_skills jts
      join skills s on s.id = jts.skill_id
      where s.active = true
        and (
          s.publish_status = 'LIVE'
          or lower(trim(s.name)) = any(select lower(trim(x)) from unnest(v_skill_names) as x)
        )
    ),
    role_counts as (
      select
        tr.name,
        tr.assessment_flow,
        count(distinct q.id) as eligible_mcq,
        count(distinct cq.id) as eligible_coding
      from target_roles tr
      left join post_skills ps on ps.job_title_id = tr.id
      left join question_skills qs on qs.skill_id = ps.skill_id
      left join questions q on q.id = qs.question_id and q.active = true and q.publish_status = 'LIVE'
      left join coding_question_skills cqs on cqs.skill_id = ps.skill_id
      left join coding_questions cq on cq.id = cqs.coding_question_id and cq.active = true and cq.publish_status = 'LIVE'
      group by tr.id, tr.name, tr.assessment_flow
    )
    select string_agg(
      case
        when rc.assessment_flow = 'CODING'
          then rc.name || ' [CODING: coding=' || rc.eligible_coding || '/' || v_min_live_coding || ', mcq=' || rc.eligible_mcq || ']'
        else rc.name || ' [' || rc.assessment_flow || ': mcq=' || rc.eligible_mcq || '/' || v_min_live_mcq || ']'
      end,
      '; '
    )
    into v_below_min
    from role_counts rc
    where (rc.assessment_flow = 'CODING' and rc.eligible_coding < v_min_live_coding)
       or (rc.assessment_flow <> 'CODING' and rc.eligible_mcq < v_min_live_mcq);

    if v_below_min is not null and not v_force then
      raise exception 'Readiness gate failed (below minimum LIVE questions after publish): %. Set v_force := true only if you really want to publish anyway.', v_below_min;
    end if;
  end if;

  -- 9. Publish requested skills first
  for r in
    update skills
    set publish_status = 'LIVE',
        published_at = coalesce(published_at, now()),
        published_by = coalesce(published_by, v_admin_id),
        updated_at = now(),
        updated_by = v_admin_id
    where active = true
      and publish_status = 'DRAFT'
      and lower(trim(name)) = any(
        select lower(trim(x)) from unnest(v_skill_names) as x
      )
    returning id, name
  loop
    insert into admin_audit_log (id, admin_user_id, action, entity_type, entity_id, before, after)
    values (
      'aud-' || substring(md5('010-pub-skill-' || r.id || '-' || clock_timestamp()::text), 1, 16),
      v_admin_id,
      'PUBLISH',
      'SKILL',
      r.id,
      jsonb_build_object('publish_status', 'DRAFT'),
      jsonb_build_object('name', r.name, 'publish_status', 'LIVE', 'source', 'bulk-sql-publish')
    );
  end loop;

  -- 10. Publish requested DRAFT job titles (only when parent area & category are LIVE)
  for r in
    update job_titles jt
    set publish_status = 'LIVE',
        published_at = coalesce(published_at, now()),
        published_by = coalesce(published_by, v_admin_id),
        updated_at = now(),
        updated_by = v_admin_id
    from areas_of_interest a
    join categories c on c.id = a.category_id
    where jt.area_of_interest_id = a.id
      and a.publish_status = 'LIVE'
      and a.active = true
      and c.publish_status = 'LIVE'
      and c.active = true
      and jt.active = true
      and jt.publish_status = 'DRAFT'
      and lower(trim(jt.name)) = any(
        select lower(trim(x)) from unnest(v_role_names) as x
      )
    returning jt.id, jt.name
  loop
    insert into admin_audit_log (id, admin_user_id, action, entity_type, entity_id, before, after)
    values (
      'aud-' || substring(md5('010-pub-job-' || r.id || '-' || clock_timestamp()::text), 1, 16),
      v_admin_id,
      'PUBLISH',
      'JOB_TITLE',
      r.id,
      jsonb_build_object('publish_status', 'DRAFT'),
      jsonb_build_object('name', r.name, 'publish_status', 'LIVE', 'source', 'bulk-sql-publish', 'forced', v_force)
    );
  end loop;

  -- 11. Record target roles for readiness report
  insert into _pub_010_target_roles (job_title_id, role_name, area_name, assessment_flow)
  select jt.id, jt.name, a.name, jt.assessment_flow
  from job_titles jt
  join areas_of_interest a on a.id = jt.area_of_interest_id
  where lower(trim(jt.name)) = any(
    select lower(trim(x)) from unnest(v_role_names) as x
  );
end $$;

-- 12. Readiness report: one row per listed role
select
  tr.role_name,
  tr.area_name,
  tr.assessment_flow,
  count(distinct case when s.active = true and s.publish_status = 'LIVE' then s.id end) as live_skills_count,
  count(distinct case when s.active = true and s.publish_status = 'DRAFT' then s.id end) as draft_skills_count,
  coalesce(
    string_agg(distinct case when s.active = true and s.publish_status = 'DRAFT' then s.name end, ', '),
    ''
  ) as draft_skill_names,
  count(distinct q.id) as live_mcq_total,
  count(distinct case when q.difficulty = 'EASY' then q.id end) as easy_mcq_count,
  count(distinct case when q.difficulty = 'MEDIUM' then q.id end) as medium_mcq_count,
  count(distinct case when q.difficulty = 'HARD' then q.id end) as hard_mcq_count,
  count(distinct cq.id) as live_coding_questions,
  count(distinct cjt_cq.id) as coding_job_title_links
from _pub_010_target_roles tr
left join job_title_skills jts on jts.job_title_id = tr.job_title_id
left join skills s on s.id = jts.skill_id
left join question_skills qs
  on qs.skill_id = s.id
 and s.active = true
 and s.publish_status = 'LIVE'
left join questions q
  on q.id = qs.question_id
 and q.active = true
 and q.publish_status = 'LIVE'
left join coding_question_skills cqs
  on cqs.skill_id = s.id
 and s.active = true
 and s.publish_status = 'LIVE'
left join coding_questions cq
  on cq.id = cqs.coding_question_id
 and cq.active = true
 and cq.publish_status = 'LIVE'
left join coding_question_job_titles cjt
  on cjt.job_title_id = tr.job_title_id
left join coding_questions cjt_cq
  on cjt_cq.id = cjt.coding_question_id
 and cjt_cq.active = true
 and cjt_cq.publish_status = 'LIVE'
group by tr.job_title_id, tr.role_name, tr.area_name, tr.assessment_flow
order by tr.role_name;

commit;
*/
