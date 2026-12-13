-- 008_admin_questions.sql
-- Idempotent migration for Admin Prompt 8 (Questions and the Question Library):
-- 1. Add origin column (+ CHECK constraint) to public.questions.
-- 2. Add origin (+ CHECK constraint) and reference_solution verification columns to public.coding_questions.
-- 3. Add missing index on coding_question_skills(skill_id).
-- 4. Create public.admin_code_daily_usage for global daily admin code-run cap with RLS enabled and no policies.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE public.questions
  ADD COLUMN IF NOT EXISTS origin text NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'questions_origin_chk'
  ) THEN
    ALTER TABLE public.questions
      ADD CONSTRAINT questions_origin_chk
      CHECK (origin IS NULL OR origin IN ('MANUAL', 'AI', 'CSV'));
  END IF;
END $$;

ALTER TABLE public.coding_questions
  ADD COLUMN IF NOT EXISTS origin text NULL,
  ADD COLUMN IF NOT EXISTS reference_solution text NULL,
  ADD COLUMN IF NOT EXISTS reference_verified_hash text NULL,
  ADD COLUMN IF NOT EXISTS reference_verified_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS reference_verified_by text NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'coding_questions_origin_chk'
  ) THEN
    ALTER TABLE public.coding_questions
      ADD CONSTRAINT coding_questions_origin_chk
      CHECK (origin IS NULL OR origin IN ('MANUAL', 'AI', 'CSV'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_cqs_skill
  ON public.coding_question_skills USING btree (skill_id);

CREATE TABLE IF NOT EXISTS public.admin_code_daily_usage (
  date_utc date PRIMARY KEY,
  runs integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.admin_code_daily_usage ENABLE ROW LEVEL SECURITY;

COMMIT;
