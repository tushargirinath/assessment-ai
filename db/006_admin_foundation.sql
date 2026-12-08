-- ==============================================================================
-- Migration 006: Admin Foundation (Additive & Idempotent)
-- Safe to re-run: all DDL uses IF NOT EXISTS, guarded pg_constraint/pg_trigger
-- checks, CREATE OR REPLACE FUNCTION, and ON CONFLICT DO NOTHING.
--
-- IMPORTANT NOTES FOR APPLICATION CODE:
-- 1. Archive rule:
--    Archiving sets active = false and archived_at = now().
--    Candidates may see an item ONLY when publish_status = 'LIVE' and active = true.
-- 2. Private candidate JDs:
--    Rows in job_descriptions with created_by_user_id IS NOT NULL are PRIVATE
--    candidate-created JDs. New rows default to publish_status = 'DRAFT', so
--    candidate-side code in later prompts MUST treat private candidate JDs
--    (created_by_user_id IS NOT NULL) as exempt from the LIVE filter, and the
--    admin feature must NEVER show or modify them.
-- 3. Category kinds:
--    TOPIC_TRACK categories contain GENERAL areas and no job titles.
--    JOB_TRACK categories contain ROLE_BASED areas.
-- 4. Legacy question link columns:
--    questions.job_title_id and questions.area_of_interest_id are legacy columns
--    kept unchanged for backward compatibility; application code will move to
--    the question_job_titles and question_areas link tables in a later step.
-- ==============================================================================

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

-- ------------------------------------------------------------------------------
-- 1. Admins Table (identified by Supabase profiles.id / auth.users UUID)
-- ------------------------------------------------------------------------------
create table if not exists admins (
  id text primary key,
  user_id text not null unique references profiles(id) on delete cascade,
  email text not null,
  name text,
  role text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'admins_role_chk') then
    alter table admins add constraint admins_role_chk
      check (role in ('ADMIN_ADD_ONLY', 'ADMIN_FULL'));
  end if;
end $$;

-- ------------------------------------------------------------------------------
-- 2. Publishing & Audit Metadata Columns on Content Tables
--    Add publish_status with DEFAULT 'LIVE' so existing rows become LIVE,
--    then ALTER DEFAULT to 'DRAFT' for new rows.
-- ------------------------------------------------------------------------------

-- categories
alter table categories add column if not exists publish_status text not null default 'LIVE';
alter table categories alter column publish_status set default 'DRAFT';
alter table categories add column if not exists created_by text;
alter table categories add column if not exists updated_by text;
alter table categories add column if not exists updated_at timestamptz;
alter table categories add column if not exists published_at timestamptz;
alter table categories add column if not exists published_by text;
alter table categories add column if not exists archived_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'categories_publish_status_chk') then
    alter table categories add constraint categories_publish_status_chk
      check (publish_status in ('DRAFT', 'LIVE'));
  end if;
end $$;

update categories set published_at = now() where published_at is null and publish_status = 'LIVE';
update categories set archived_at = now() where active = false and archived_at is null;

-- areas_of_interest
alter table areas_of_interest add column if not exists publish_status text not null default 'LIVE';
alter table areas_of_interest alter column publish_status set default 'DRAFT';
alter table areas_of_interest add column if not exists created_by text;
alter table areas_of_interest add column if not exists updated_by text;
alter table areas_of_interest add column if not exists updated_at timestamptz;
alter table areas_of_interest add column if not exists published_at timestamptz;
alter table areas_of_interest add column if not exists published_by text;
alter table areas_of_interest add column if not exists archived_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'areas_of_interest_publish_status_chk') then
    alter table areas_of_interest add constraint areas_of_interest_publish_status_chk
      check (publish_status in ('DRAFT', 'LIVE'));
  end if;
end $$;

update areas_of_interest set published_at = now() where published_at is null and publish_status = 'LIVE';
update areas_of_interest set archived_at = now() where active = false and archived_at is null;

-- job_titles
alter table job_titles add column if not exists publish_status text not null default 'LIVE';
alter table job_titles alter column publish_status set default 'DRAFT';
alter table job_titles add column if not exists created_by text;
alter table job_titles add column if not exists updated_by text;
alter table job_titles add column if not exists updated_at timestamptz;
alter table job_titles add column if not exists published_at timestamptz;
alter table job_titles add column if not exists published_by text;
alter table job_titles add column if not exists archived_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'job_titles_publish_status_chk') then
    alter table job_titles add constraint job_titles_publish_status_chk
      check (publish_status in ('DRAFT', 'LIVE'));
  end if;
end $$;

update job_titles set published_at = now() where published_at is null and publish_status = 'LIVE';
update job_titles set archived_at = now() where active = false and archived_at is null;

-- job_descriptions
alter table job_descriptions add column if not exists publish_status text not null default 'LIVE';
alter table job_descriptions alter column publish_status set default 'DRAFT';
alter table job_descriptions add column if not exists created_by text;
alter table job_descriptions add column if not exists updated_by text;
alter table job_descriptions add column if not exists updated_at timestamptz;
alter table job_descriptions add column if not exists published_at timestamptz;
alter table job_descriptions add column if not exists published_by text;
alter table job_descriptions add column if not exists archived_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'job_descriptions_publish_status_chk') then
    alter table job_descriptions add constraint job_descriptions_publish_status_chk
      check (publish_status in ('DRAFT', 'LIVE'));
  end if;
end $$;

update job_descriptions set published_at = now() where published_at is null and publish_status = 'LIVE';
update job_descriptions set archived_at = now() where active = false and archived_at is null;

-- skills
alter table skills add column if not exists publish_status text not null default 'LIVE';
alter table skills alter column publish_status set default 'DRAFT';
alter table skills add column if not exists created_by text;
alter table skills add column if not exists updated_by text;
alter table skills add column if not exists updated_at timestamptz;
alter table skills add column if not exists published_at timestamptz;
alter table skills add column if not exists published_by text;
alter table skills add column if not exists archived_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'skills_publish_status_chk') then
    alter table skills add constraint skills_publish_status_chk
      check (publish_status in ('DRAFT', 'LIVE'));
  end if;
end $$;

update skills set published_at = now() where published_at is null and publish_status = 'LIVE';
update skills set archived_at = now() where active = false and archived_at is null;

-- questions
alter table questions add column if not exists publish_status text not null default 'LIVE';
alter table questions alter column publish_status set default 'DRAFT';
alter table questions add column if not exists created_by text;
alter table questions add column if not exists updated_by text;
alter table questions add column if not exists updated_at timestamptz;
alter table questions add column if not exists published_at timestamptz;
alter table questions add column if not exists published_by text;
alter table questions add column if not exists archived_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'questions_publish_status_chk') then
    alter table questions add constraint questions_publish_status_chk
      check (publish_status in ('DRAFT', 'LIVE'));
  end if;
end $$;

update questions set published_at = now() where published_at is null and publish_status = 'LIVE';
update questions set archived_at = now() where active = false and archived_at is null;

-- coding_questions
alter table coding_questions add column if not exists publish_status text not null default 'LIVE';
alter table coding_questions alter column publish_status set default 'DRAFT';
alter table coding_questions add column if not exists created_by text;
alter table coding_questions add column if not exists updated_by text;
alter table coding_questions add column if not exists updated_at timestamptz;
alter table coding_questions add column if not exists published_at timestamptz;
alter table coding_questions add column if not exists published_by text;
alter table coding_questions add column if not exists archived_at timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'coding_questions_publish_status_chk') then
    alter table coding_questions add constraint coding_questions_publish_status_chk
      check (publish_status in ('DRAFT', 'LIVE'));
  end if;
end $$;

update coding_questions set published_at = now() where published_at is null and publish_status = 'LIVE';
update coding_questions set archived_at = now() where active = false and archived_at is null;

-- ------------------------------------------------------------------------------
-- 3. categories.kind ('JOB_TRACK' | 'TOPIC_TRACK')
-- ------------------------------------------------------------------------------
alter table categories add column if not exists kind text not null default 'JOB_TRACK';

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'categories_kind_chk') then
    alter table categories add constraint categories_kind_chk
      check (kind in ('JOB_TRACK', 'TOPIC_TRACK'));
  end if;
end $$;

update categories c
set kind = 'TOPIC_TRACK'
where exists (
  select 1
  from areas_of_interest a
  where a.category_id = c.id
    and a.assessment_classification = 'GENERAL'
)
and c.kind <> 'TOPIC_TRACK';

-- ------------------------------------------------------------------------------
-- 4. job_descriptions: experience_band & origin
-- ------------------------------------------------------------------------------
alter table job_descriptions add column if not exists experience_band text;
alter table job_descriptions add column if not exists origin text;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'job_descriptions_experience_band_chk') then
    alter table job_descriptions add constraint job_descriptions_experience_band_chk
      check (experience_band is null or experience_band in ('0-2', '2-5', '5+'));
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'job_descriptions_origin_chk') then
    alter table job_descriptions add constraint job_descriptions_origin_chk
      check (origin is null or origin in ('MANUAL', 'AI', 'CSV'));
  end if;
end $$;

update job_descriptions
set experience_band = case experience_level
  when 'JUNIOR' then '0-2'
  when 'MID' then '2-5'
  when 'SENIOR' then '5+'
  else null
end
where experience_band is null
  and experience_level is not null;

-- ------------------------------------------------------------------------------
-- 5. Question & Coding Question Link Tables
--    Legacy columns questions.job_title_id and questions.area_of_interest_id
--    are kept unchanged for now; code will migrate in a later step.
-- ------------------------------------------------------------------------------
create table if not exists question_job_titles (
  question_id text not null references questions(id) on delete cascade,
  job_title_id text not null references job_titles(id) on delete cascade,
  primary key (question_id, job_title_id)
);

create index if not exists idx_question_job_titles_job_title
  on question_job_titles(job_title_id);

insert into question_job_titles (question_id, job_title_id)
select id, job_title_id
from questions
where job_title_id is not null
on conflict do nothing;

create table if not exists question_areas (
  question_id text not null references questions(id) on delete cascade,
  area_of_interest_id text not null references areas_of_interest(id) on delete cascade,
  primary key (question_id, area_of_interest_id)
);

create index if not exists idx_question_areas_area
  on question_areas(area_of_interest_id);

insert into question_areas (question_id, area_of_interest_id)
select id, area_of_interest_id
from questions
where area_of_interest_id is not null
on conflict do nothing;

create table if not exists coding_question_job_titles (
  coding_question_id text not null references coding_questions(id) on delete cascade,
  job_title_id text not null references job_titles(id) on delete cascade,
  primary key (coding_question_id, job_title_id)
);

create index if not exists idx_coding_question_job_titles_job_title
  on coding_question_job_titles(job_title_id);

-- ------------------------------------------------------------------------------
-- 6. Admin Audit Log (Append-Only via Row & Statement Triggers)
-- ------------------------------------------------------------------------------
create table if not exists admin_audit_log (
  id text primary key,
  admin_user_id text not null,
  action text not null,
  entity_type text not null,
  entity_id text,
  before jsonb,
  after jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_admin_audit_log_entity
  on admin_audit_log(entity_type, entity_id);

create index if not exists idx_admin_audit_log_admin_created
  on admin_audit_log(admin_user_id, created_at desc);

create or replace function prevent_admin_audit_log_mutation()
returns trigger
language plpgsql
as $$
begin
  raise exception 'admin_audit_log is append-only: % is forbidden', tg_op;
end;
$$;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'trg_admin_audit_log_no_update_delete') then
    create trigger trg_admin_audit_log_no_update_delete
      before update or delete on admin_audit_log
      for each row
      execute function prevent_admin_audit_log_mutation();
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_trigger where tgname = 'trg_admin_audit_log_no_truncate') then
    create trigger trg_admin_audit_log_no_truncate
      before truncate on admin_audit_log
      for each statement
      execute function prevent_admin_audit_log_mutation();
  end if;
end $$;

-- ------------------------------------------------------------------------------
-- 7. Candidate Hot-Path Indexes
-- ------------------------------------------------------------------------------
create index if not exists idx_questions_publish_active
  on questions(publish_status, active);

create index if not exists idx_coding_questions_publish_active
  on coding_questions(publish_status, active);

create index if not exists idx_job_titles_area_publish_active
  on job_titles(area_of_interest_id, publish_status, active);

create index if not exists idx_areas_category_publish_active
  on areas_of_interest(category_id, publish_status, active);

-- ------------------------------------------------------------------------------
-- 8. Row Level Security (RLS) on New Tables Only (No Public Policies)
-- ------------------------------------------------------------------------------
alter table admins enable row level security;
alter table question_job_titles enable row level security;
alter table question_areas enable row level security;
alter table coding_question_job_titles enable row level security;
alter table admin_audit_log enable row level security;

commit;
