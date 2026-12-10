-- 007_rollback.sql
-- Reverts only the objects created by 007_admin_ai_usage.sql.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DROP INDEX IF EXISTS public.uq_jd_default_per_job_title;
DROP TABLE IF EXISTS public.admin_ai_daily_usage;

COMMIT;
