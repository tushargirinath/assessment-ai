-- 007_admin_ai_usage.sql
-- Idempotent migration for Admin Prompt 7 (Job Descriptions & Admin AI Budget):
-- 1. Pre-check that no job_title_id has multiple default library JDs.
-- 2. Create public.admin_ai_daily_usage with RLS enabled and no policies.
-- 3. Create partial unique index uq_jd_default_per_job_title on public.job_descriptions.

BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $$
DECLARE
  v_offending text;
BEGIN
  SELECT string_agg(job_title_id || ' (' || cnt || ')', ', ' ORDER BY job_title_id)
  INTO v_offending
  FROM (
    SELECT job_title_id, COUNT(*) AS cnt
    FROM public.job_descriptions
    WHERE is_default = true
      AND created_by_user_id IS NULL
    GROUP BY job_title_id
    HAVING COUNT(*) > 1
  ) dupes;

  IF v_offending IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot create uq_jd_default_per_job_title: multiple default library JDs found for job_title_id(s): %', v_offending;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.admin_ai_daily_usage (
  date_utc date NOT NULL,
  admin_user_id text NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  requests integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (date_utc, admin_user_id)
);

ALTER TABLE public.admin_ai_daily_usage ENABLE ROW LEVEL SECURITY;

CREATE UNIQUE INDEX IF NOT EXISTS uq_jd_default_per_job_title
  ON public.job_descriptions (job_title_id)
  WHERE is_default = true AND created_by_user_id IS NULL;

COMMIT;
