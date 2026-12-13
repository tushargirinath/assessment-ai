-- Rollback for db/010_add_roles_and_skills.sql
-- WARNING: Do not run after content has been imported for the new roles (cascades remove job descriptions and question tags).
-- Removes only the jts010-* links and DRAFT roles/skills created by 010.
-- Does NOT delete from admin_audit_log (append-only); appends a DELETE summary row instead.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
declare
  v_admin_id text;
  v_links_deleted integer := 0;
  v_jobs_deleted integer := 0;
  v_skills_deleted integer := 0;
  v_new_job_ids text[] := array[
    'job-python-developer',
    'job-javascript-developer',
    'job-react-developer',
    'job-java-developer',
    'job-android-developer',
    'job-ios-developer',
    'job-dotnet-developer',
    'job-embedded-systems-engineer',
    'job-network-engineer',
    'job-database-administrator',
    'job-systems-engineer',
    'job-it-support-engineer',
    'job-cybersecurity-analyst',
    'job-qa-engineer-software-tester',
    'job-automation-test-engineer',
    'job-ai-ml-research-engineer',
    'job-ai-engineer',
    'job-mis-executive',
    'job-statistical-analyst',
    'job-product-manager'
  ];
  v_new_skill_ids text[] := array[
    'skill-webpack',
    'skill-multimodal-ai',
    'skill-fine-tuning',
    'skill-artificial-intelligence',
    'skill-generative-ai',
    'skill-agentic-ai',
    'skill-product-strategy',
    'skill-product-analytics',
    'skill-computer-networking',
    'skill-ip-networking',
    'skill-network-infrastructure',
    'skill-network-troubleshooting',
    'skill-vanilla-javascript',
    'skill-dom-manipulation',
    'skill-functional-programming',
    'skill-oracle-database',
    'skill-sql-server',
    'skill-database-backup-and-recovery',
    'skill-database-security',
    'skill-replication',
    'skill-performance-tuning',
    'skill-embedded-c',
    'skill-rtos',
    'skill-android-sdk',
    'skill-ios-sdk',
    'skill-aspnet-core'
  ];
begin
  select id into v_admin_id
  from profiles
  where email = 'tushargirinath26@gmail.com'
  limit 1;

  if v_admin_id is null then
    raise exception 'Profile not found for email tushargirinath26@gmail.com. Aborting.';
  end if;

  -- Remove deterministic jts010-* links created by 010 (for both new and existing roles)
  delete from job_title_skills
  where id like 'jts010-%'
     or job_title_id = any(v_new_job_ids)
     or skill_id = any(v_new_skill_ids);
  get diagnostics v_links_deleted = row_count;

  -- Remove only DRAFT job_titles and skills created by 010
  delete from job_titles
  where id = any(v_new_job_ids)
    and created_by = v_admin_id
    and publish_status = 'DRAFT';
  get diagnostics v_jobs_deleted = row_count;

  delete from skills
  where id = any(v_new_skill_ids)
    and created_by = v_admin_id
    and publish_status = 'DRAFT';
  get diagnostics v_skills_deleted = row_count;

  -- Append a DELETE audit record (admin_audit_log is append-only)
  insert into admin_audit_log (id, admin_user_id, action, entity_type, entity_id, before, after)
  values (
    'aud-' || substring(md5('010-rollback-' || clock_timestamp()::text), 1, 16),
    v_admin_id,
    'DELETE',
    'BULK_SQL',
    '010_rollback',
    null,
    jsonb_build_object(
      'source', 'bulk-sql',
      'links_deleted', v_links_deleted,
      'job_titles_deleted', v_jobs_deleted,
      'skills_deleted', v_skills_deleted
    )
  );
end $$;

commit;
