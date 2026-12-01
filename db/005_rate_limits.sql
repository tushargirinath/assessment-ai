-- Migration 005: Database-Backed Per-User Rate Limits & Daily AI Quota
-- Idempotent migration for serverless deployment (Vercel + Supabase).
-- Row Level Security (RLS) is ENABLED with NO public policies so anon-key REST requests return 0 rows.

create table if not exists user_rate_limits (
  id text primary key,
  user_id text not null,
  kind text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_user_rate_limits_lookup
  on user_rate_limits (user_id, kind, created_at);

create index if not exists idx_user_rate_limits_created_at
  on user_rate_limits (created_at);

alter table user_rate_limits enable row level security;

create table if not exists ai_daily_quota (
  date_utc text primary key,
  count integer not null default 0,
  updated_at timestamptz not null default now()
);

alter table ai_daily_quota enable row level security;
