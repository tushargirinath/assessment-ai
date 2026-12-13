-- Migration 011: Audit log & admins query indexes (idempotent, indexes only).
-- Do NOT run automatically; apply manually in Supabase SQL Editor.

begin;

set local lock_timeout = '5s';
set local statement_timeout = '60s';

create index if not exists idx_admin_audit_log_created_id
  on admin_audit_log (created_at desc, id desc);

create index if not exists idx_admin_audit_log_action_created
  on admin_audit_log (action, created_at desc);

create index if not exists idx_admins_lower_email
  on admins (lower(email));

commit;
