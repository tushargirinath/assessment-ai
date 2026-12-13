-- 008_rollback.sql
-- Reverts only the objects and columns added by 008_admin_questions.sql.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DROP TABLE IF EXISTS public.admin_code_daily_usage;
DROP INDEX IF EXISTS public.idx_cqs_skill;

ALTER TABLE public.coding_questions
  DROP CONSTRAINT IF EXISTS coding_questions_origin_chk,
  DROP COLUMN IF EXISTS origin,
  DROP COLUMN IF EXISTS reference_solution,
  DROP COLUMN IF EXISTS reference_verified_hash,
  DROP COLUMN IF EXISTS reference_verified_at,
  DROP COLUMN IF EXISTS reference_verified_by;

ALTER TABLE public.questions
  DROP CONSTRAINT IF EXISTS questions_origin_chk,
  DROP COLUMN IF EXISTS origin;

COMMIT;
