-- Migration 004: Timer, Marked for Review, and AI Result Reports
-- Idempotent script for schema extensions

alter table assessments add column if not exists time_limit_seconds integer;
alter table assessments add column if not exists report jsonb;
alter table assessments add column if not exists report_generated_at timestamptz;
alter table assessment_questions add column if not exists marked_for_review boolean not null default false;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'assessments_time_limit_chk') then
    alter table assessments add constraint assessments_time_limit_chk
      check (time_limit_seconds is null or time_limit_seconds between 300 and 18000);
  end if;
end $$;
