-- 009b_rollback.sql
-- Reverts admin_import_jobs_kind_check to Prompt 9 values.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.admin_import_jobs
  DROP CONSTRAINT IF EXISTS admin_import_jobs_kind_check;

ALTER TABLE public.admin_import_jobs
  ADD CONSTRAINT admin_import_jobs_kind_check
  CHECK (kind IN ('MCQ', 'CODING', 'JOB_DESCRIPTION'));

COMMIT;
