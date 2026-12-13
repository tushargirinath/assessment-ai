-- Rollback for db/011_audit_indexes.sql
-- Drops only the 3 indexes created by 011.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

drop index if exists idx_admin_audit_log_created_id;
drop index if exists idx_admin_audit_log_action_created;
drop index if exists idx_admins_lower_email;

commit;
