-- Rollback for db/012_coverage_indexes.sql
-- Drops only the 4 indexes created by 012.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop index if exists idx_assessments_created_at_desc;
drop index if exists idx_aq_assessment_source;
drop index if exists idx_assessments_job_title_created;
drop index if exists idx_assessments_area_created;

commit;
