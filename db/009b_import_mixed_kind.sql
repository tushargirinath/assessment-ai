-- 009b_import_mixed_kind.sql
-- Idempotent migration for Prompt 9b:
-- Widens admin_import_jobs.kind CHECK constraint to allow 'QUESTIONS'
-- (mixed MCQ + Coding in one sheet).

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.admin_import_jobs
  DROP CONSTRAINT IF EXISTS admin_import_jobs_kind_check;

ALTER TABLE public.admin_import_jobs
  ADD CONSTRAINT admin_import_jobs_kind_check
  CHECK (kind IN ('MCQ', 'CODING', 'JOB_DESCRIPTION', 'QUESTIONS'));

COMMIT;
