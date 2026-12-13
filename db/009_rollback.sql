-- 009_rollback.sql
-- Reverts only the objects and columns added by 009_admin_imports.sql.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DROP INDEX IF EXISTS public.idx_job_descriptions_import_job_id;
ALTER TABLE public.job_descriptions
  DROP COLUMN IF EXISTS import_job_id;

DROP INDEX IF EXISTS public.idx_coding_questions_import_job_id;
ALTER TABLE public.coding_questions
  DROP COLUMN IF EXISTS import_job_id;

DROP INDEX IF EXISTS public.idx_questions_import_job_id;
ALTER TABLE public.questions
  DROP COLUMN IF EXISTS import_job_id;

DROP INDEX IF EXISTS public.uq_admin_import_jobs_committed;
DROP INDEX IF EXISTS public.idx_admin_import_jobs_admin_created;
DROP TABLE IF EXISTS public.admin_import_jobs;

COMMIT;
