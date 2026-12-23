-- Read-only RLS verification for all 30 tables in prisma/schema.prisma.
-- Run in Supabase SQL Editor; does not modify any data or schema.

SELECT
  t.table_name,
  COALESCE(c.relrowsecurity, false) AS rls_enabled,
  COALESCE(c.relforcerowsecurity, false) AS rls_forced,
  COALESCE(p.policy_count, 0) AS policy_count
FROM (
  VALUES
    ('Assessment Data'),
    ('admin_ai_daily_usage'),
    ('admin_audit_log'),
    ('admin_code_daily_usage'),
    ('admin_import_jobs'),
    ('admins'),
    ('ai_daily_quota'),
    ('areas_of_interest'),
    ('assessment_questions'),
    ('assessment_skills'),
    ('assessments'),
    ('categories'),
    ('coding_question_job_titles'),
    ('coding_question_skills'),
    ('coding_questions'),
    ('coding_test_cases'),
    ('jd_skills'),
    ('job_descriptions'),
    ('job_title_skills'),
    ('job_titles'),
    ('profiles'),
    ('question_areas'),
    ('question_job_titles'),
    ('question_options'),
    ('question_skills'),
    ('questions'),
    ('skills'),
    ('user_answers'),
    ('user_question_history'),
    ('user_rate_limits')
) AS t(table_name)
LEFT JOIN pg_namespace n
  ON n.nspname = 'public'
LEFT JOIN pg_class c
  ON c.relnamespace = n.oid
 AND c.relname = t.table_name
 AND c.relkind = 'r'
LEFT JOIN (
  SELECT tablename, COUNT(*)::int AS policy_count
  FROM pg_policies
  WHERE schemaname = 'public'
  GROUP BY tablename
) p
  ON p.tablename = t.table_name
ORDER BY rls_enabled ASC, policy_count DESC, t.table_name ASC;
