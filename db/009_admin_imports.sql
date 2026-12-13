-- 009_admin_imports.sql
-- Idempotent migration for Admin Prompt 9 (Bulk Import):
-- 1. Create public.admin_import_jobs with RLS enabled and no policies.
-- 2. Add indexes on admin_import_jobs (admin_user_id, created_at desc) and
--    unique partial index on (admin_user_id, kind, file_hash) where status = 'COMMITTED'.
-- 3. Add nullable import_job_id text column + index on questions, coding_questions, and job_descriptions.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE TABLE IF NOT EXISTS public.admin_import_jobs (
  id text PRIMARY KEY,
  admin_user_id text NOT NULL REFERENCES public.profiles(id),
  kind text NOT NULL CHECK (kind IN ('MCQ', 'CODING', 'JOB_DESCRIPTION')),
  file_name text NOT NULL,
  file_hash text NOT NULL,
  status text NOT NULL CHECK (status IN ('VALIDATED', 'COMMITTED', 'FAILED', 'UNDONE')),
  total_rows integer,
  valid_rows integer,
  error_rows integer,
  created_count integer,
  options jsonb,
  summary jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  committed_at timestamptz
);

ALTER TABLE public.admin_import_jobs ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_admin_import_jobs_admin_created
  ON public.admin_import_jobs (admin_user_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS uq_admin_import_jobs_committed
  ON public.admin_import_jobs (admin_user_id, kind, file_hash)
  WHERE status = 'COMMITTED';

ALTER TABLE public.questions
  ADD COLUMN IF NOT EXISTS import_job_id text NULL;

CREATE INDEX IF NOT EXISTS idx_questions_import_job_id
  ON public.questions (import_job_id)
  WHERE import_job_id IS NOT NULL;

ALTER TABLE public.coding_questions
  ADD COLUMN IF NOT EXISTS import_job_id text NULL;

CREATE INDEX IF NOT EXISTS idx_coding_questions_import_job_id
  ON public.coding_questions (import_job_id)
  WHERE import_job_id IS NOT NULL;

ALTER TABLE public.job_descriptions
  ADD COLUMN IF NOT EXISTS import_job_id text NULL;

CREATE INDEX IF NOT EXISTS idx_job_descriptions_import_job_id
  ON public.job_descriptions (import_job_id)
  WHERE import_job_id IS NOT NULL;

COMMIT;
