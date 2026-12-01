-- ==============================================================================
-- Assessment AI - Application Tables & Row Level Security (RLS)
-- File: db/002_app_tables.sql
-- Idempotent script: Safe to re-run with IF NOT EXISTS.
--
-- NOTE ON PRIMARY KEYS:
-- Application code generates text IDs (e.g. nanoid, cuid2, or uuidv4) for
-- assessments, assessment_skills, assessment_questions, and user_answers.
-- The tables have no database default for ID to ensure strict client/app traceability.
-- profiles.id matches the Supabase auth.users UUID string.
--
-- NOTE ON ROW LEVEL SECURITY:
-- Row Level Security (RLS) is ENABLED on all 19 tables (both seed tables and
-- application tables) with NO PERMISSIVE POLICIES defined for the public/anon roles.
-- As a result, direct requests via the Supabase Client using the public anon key
-- will return 0 rows (denied by default).
-- Prisma connects via the direct/pooled PostgreSQL connection string using the
-- `postgres` superuser/role, which has the `BYPASSRLS` attribute and bypasses RLS.
-- ==============================================================================

begin;

-- 1. Profiles (linked to Supabase auth user)
create table if not exists profiles (
  id text primary key, -- Supabase auth.users UUID string
  email text not null,
  created_at timestamptz not null default now()
);

-- 2. Assessments
create table if not exists assessments (
  id text primary key,
  user_id text not null references profiles(id) on delete cascade,
  flow text not null check (flow in ('GENERAL','BASIC_MCQ','BASIC_SKILLS_MCQ','CODING')),
  mode text not null check (mode in ('MCQ','CODING')),
  status text not null default 'CONFIGURING' check (status in ('CONFIGURING','GENERATED','PREVIEW','IN_PROGRESS','COMPLETED','ABANDONED')),
  category_id text not null references categories(id) on delete restrict,
  area_of_interest_id text not null references areas_of_interest(id) on delete restrict,
  job_title_id text references job_titles(id) on delete set null,
  job_description_id text references job_descriptions(id) on delete set null,
  jd_source text check (jd_source in ('LIBRARY','AI_GENERATED','USER_PASTED')),
  jd_text text,
  difficulty text not null check (difficulty in ('EASY','MEDIUM','HARD')),
  experience_level text check (experience_level in ('JUNIOR','MID','SENIOR')),
  requested_count integer not null check (requested_count > 0),
  preview_enabled boolean not null default true,
  score numeric(5,2),
  total integer,
  percentage numeric(5,2),
  skill_scores jsonb,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz
);

-- 3. Assessment Skills (normalized skills tested in this assessment)
create table if not exists assessment_skills (
  id text primary key,
  assessment_id text not null references assessments(id) on delete cascade,
  skill_id text not null references skills(id) on delete cascade,
  origin text not null check (origin in ('USER_SELECTED','JD','JOB_TITLE')),
  unique (assessment_id, skill_id, origin)
);

-- 4. Assessment Questions (immutable snapshot of questions for an assessment)
create table if not exists assessment_questions (
  id text primary key,
  assessment_id text not null references assessments(id) on delete cascade,
  sequence integer not null,
  kind text not null check (kind in ('MCQ','CODING')),
  source text not null check (source in ('LIBRARY','AI')),
  library_question_id text references questions(id) on delete set null,
  coding_question_id text references coding_questions(id) on delete set null,
  skill_id text not null references skills(id) on delete restrict,
  snapshot jsonb not null,
  replaced_question_id text,
  unique (assessment_id, sequence)
);

-- 5. User Answers (answers submitted during assessment)
create table if not exists user_answers (
  id text primary key,
  assessment_question_id text not null references assessment_questions(id) on delete cascade,
  user_id text not null references profiles(id) on delete cascade,
  selected_option_key text,
  submitted_code text,
  language text,
  is_correct boolean not null,
  score numeric(5,2) not null default 0.0,
  passed_tests integer,
  failed_tests integer,
  result jsonb,
  submitted_at timestamptz not null default now()
);

-- 6. User Question History (for 30-day repetition exclusion)
create table if not exists user_question_history (
  user_id text not null references profiles(id) on delete cascade,
  question_kind text not null check (question_kind in ('MCQ','CODING')),
  question_id text not null,
  last_result text not null check (last_result in ('CORRECT','INCORRECT')),
  last_answered_at timestamptz not null default now(),
  last_correct_at timestamptz,
  primary key (user_id, question_kind, question_id)
);

-- Indexes for performance & spec requirements
create index if not exists idx_assessments_user on assessments(user_id);
create index if not exists idx_assessments_user_status on assessments(user_id, status);
create index if not exists idx_assessments_user_created on assessments(user_id, created_at desc);
create index if not exists idx_assessments_status on assessments(status);

create index if not exists idx_as_assessment on assessment_skills(assessment_id);
create index if not exists idx_as_skill on assessment_skills(skill_id);

create index if not exists idx_aq_assessment on assessment_questions(assessment_id);
create index if not exists idx_aq_library_q on assessment_questions(library_question_id);
create index if not exists idx_aq_coding_q on assessment_questions(coding_question_id);
create index if not exists idx_aq_skill on assessment_questions(skill_id);

create index if not exists idx_ua_question on user_answers(assessment_question_id);
create index if not exists idx_ua_user on user_answers(user_id);

create index if not exists idx_uqh_user on user_question_history(user_id);
create index if not exists idx_uqh_30day_lookup on user_question_history(user_id, question_kind, question_id, last_correct_at);

-- ==============================================================================
-- ROW LEVEL SECURITY (RLS)
-- Enable RLS on every table (seed tables + application tables).
-- With NO policies created, requests using anon/public keys are completely blocked
-- from reading or writing table rows via PostgREST / Supabase Client.
-- Prisma communicates as the `postgres` role which bypasses RLS.
-- ==============================================================================

-- Seed tables
alter table categories enable row level security;
alter table areas_of_interest enable row level security;
alter table job_titles enable row level security;
alter table skills enable row level security;
alter table job_title_skills enable row level security;
alter table job_descriptions enable row level security;
alter table jd_skills enable row level security;
alter table questions enable row level security;
alter table question_options enable row level security;
alter table question_skills enable row level security;
alter table coding_questions enable row level security;
alter table coding_question_skills enable row level security;
alter table coding_test_cases enable row level security;

-- Application tables
alter table profiles enable row level security;
alter table assessments enable row level security;
alter table assessment_skills enable row level security;
alter table assessment_questions enable row level security;
alter table user_answers enable row level security;
alter table user_question_history enable row level security;

commit;
