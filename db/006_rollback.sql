-- ==============================================================================
-- DESTRUCTIVE ROLLBACK SCRIPT — FOR EMERGENCIES ONLY!
-- File: db/006_rollback.sql
-- Removes ONLY the tables, columns, indexes, triggers, and functions added by
-- db/006_admin_foundation.sql.
-- WARNING: Running this will permanently delete all rows in admins,
-- admin_audit_log, question_job_titles, question_areas, and
-- coding_question_job_titles, as well as all publishing/audit columns added
-- in migration 006.
-- ==============================================================================

begin;

-- 1. Drop hot-path indexes added in 006
drop index if exists idx_questions_publish_active;
drop index if exists idx_coding_questions_publish_active;
drop index if exists idx_job_titles_area_publish_active;
drop index if exists idx_areas_category_publish_active;

-- 2. Drop audit log triggers, function, and table
drop trigger if exists trg_admin_audit_log_no_update_delete on admin_audit_log;
drop trigger if exists trg_admin_audit_log_no_truncate on admin_audit_log;
drop function if exists prevent_admin_audit_log_mutation();
drop table if exists admin_audit_log;

-- 3. Drop link tables and admins table
drop table if exists coding_question_job_titles;
drop table if exists question_areas;
drop table if exists question_job_titles;
drop table if exists admins;

-- 4. Drop columns added to job_descriptions
alter table job_descriptions drop constraint if exists job_descriptions_experience_band_chk;
alter table job_descriptions drop constraint if exists job_descriptions_origin_chk;
alter table job_descriptions drop column if exists experience_band;
alter table job_descriptions drop column if exists origin;

-- 5. Drop kind column on categories
alter table categories drop constraint if exists categories_kind_chk;
alter table categories drop column if exists kind;

-- 6. Drop publishing & audit metadata columns from content tables
alter table categories drop constraint if exists categories_publish_status_chk;
alter table categories
  drop column if exists publish_status,
  drop column if exists created_by,
  drop column if exists updated_by,
  drop column if exists updated_at,
  drop column if exists published_at,
  drop column if exists published_by,
  drop column if exists archived_at;

alter table areas_of_interest drop constraint if exists areas_of_interest_publish_status_chk;
alter table areas_of_interest
  drop column if exists publish_status,
  drop column if exists created_by,
  drop column if exists updated_by,
  drop column if exists updated_at,
  drop column if exists published_at,
  drop column if exists published_by,
  drop column if exists archived_at;

alter table job_titles drop constraint if exists job_titles_publish_status_chk;
alter table job_titles
  drop column if exists publish_status,
  drop column if exists created_by,
  drop column if exists updated_by,
  drop column if exists updated_at,
  drop column if exists published_at,
  drop column if exists published_by,
  drop column if exists archived_at;

alter table job_descriptions drop constraint if exists job_descriptions_publish_status_chk;
alter table job_descriptions
  drop column if exists publish_status,
  drop column if exists created_by,
  drop column if exists updated_by,
  drop column if exists updated_at,
  drop column if exists published_at,
  drop column if exists published_by,
  drop column if exists archived_at;

alter table skills drop constraint if exists skills_publish_status_chk;
alter table skills
  drop column if exists publish_status,
  drop column if exists created_by,
  drop column if exists updated_by,
  drop column if exists updated_at,
  drop column if exists published_at,
  drop column if exists published_by,
  drop column if exists archived_at;

alter table questions drop constraint if exists questions_publish_status_chk;
alter table questions
  drop column if exists publish_status,
  drop column if exists created_by,
  drop column if exists updated_by,
  drop column if exists updated_at,
  drop column if exists published_at,
  drop column if exists published_by,
  drop column if exists archived_at;

alter table coding_questions drop constraint if exists coding_questions_publish_status_chk;
alter table coding_questions
  drop column if exists publish_status,
  drop column if exists created_by,
  drop column if exists updated_by,
  drop column if exists updated_at,
  drop column if exists published_at,
  drop column if exists published_by,
  drop column if exists archived_at;

commit;
