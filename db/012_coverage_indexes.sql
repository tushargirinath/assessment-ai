-- Migration 012: Coverage & AI-dependency indexes (indexes only, idempotent).
-- Do NOT run automatically; apply manually in Supabase SQL Editor.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
begin
  if not exists (
    select 1 from pg_indexes
    where schemaname = 'public' and indexname = 'idx_assessments_created_at_desc'
  ) then
    execute 'create index idx_assessments_created_at_desc on assessments (created_at desc)';
  end if;

  if not exists (
    select 1 from pg_indexes
    where schemaname = 'public' and indexname = 'idx_aq_assessment_source'
  ) then
    execute 'create index idx_aq_assessment_source on assessment_questions (assessment_id, source)';
  end if;

  if not exists (
    select 1 from pg_indexes
    where schemaname = 'public' and indexname = 'idx_assessments_job_title_created'
  ) then
    execute 'create index idx_assessments_job_title_created on assessments (job_title_id, created_at desc)';
  end if;

  if not exists (
    select 1 from pg_indexes
    where schemaname = 'public' and indexname = 'idx_assessments_area_created'
  ) then
    execute 'create index idx_assessments_area_created on assessments (area_of_interest_id, created_at desc)';
  end if;
end $$;

commit;
