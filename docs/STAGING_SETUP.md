# Staging Database & Test Environment Setup

> [!CAUTION]
> **Never point staging scripts at production.** Every staging script (`dev:staging`, `e2e:staging`, `e2e:staging:cleanup`, `staging-create-users.ts`, `staging-reset-test-history.ts`, `staging-verify.ts`) enforces `lib/staging/guard.ts`, which refuses to run if `E2E_STAGING_PROJECT_REF` is missing, does not match both `NEXT_PUBLIC_SUPABASE_URL` and `DATABASE_URL`, or matches `PRODUCTION_SUPABASE_REF` (`rgczqnhwcgfygacmjtrh`).

---

## 1. Create a New Staging Supabase Project

1. In the **Supabase Dashboard**, create a new project (e.g. `assessment-ai-staging`).
2. Note its **Project Ref** (`https://<STAGING-REF>.supabase.co`).

---

## 2. Run SQL Files in Exact Order (Supabase SQL Editor)

Open **Supabase Dashboard → SQL Editor** on the **STAGING** project and run each file in order:

### A. Seed Data (`db/supabase_seed.sql`, 572 KB)
Run `db/supabase_seed.sql` first (creates the 13 seed tables and inserts 8 categories, 32 areas, 97 job titles, 362 skills, 624 `job_title_skills`, 67 library JDs, 372 `jd_skills`, 556 MCQs, 2,224 options, 556 `question_skills`, 51 coding questions, 113 `coding_question_skills`, and 255 test cases).

If the SQL Editor times out or struggles with the 572 KB file, split `db/supabase_seed.sql` at these exact section comments into 5 parts (run in order):
1. **Part 1 (Lines 1–144):** Schema DDL (`CREATE TABLE ...`)
2. **Part 2 (Lines 145–1287):** `categories`, `areas_of_interest`, `job_titles`, `skills`, `job_title_skills`
3. **Part 3 (Lines 1288–2672):** `job_descriptions`, `jd_skills`
4. **Part 4 (Lines 2673–6020):** `questions`, `question_options`, `question_skills`
5. **Part 5 (Lines 6021–end):** `coding_questions`, `coding_question_skills`, `coding_test_cases`

### B. Required Schema Migrations (Run in Order)
1. `db/002_app_tables.sql` — Application tables (`profiles`, `assessments`, `assessment_skills`, `assessment_questions`, `user_answers`, `user_question_history`) + RLS on all 19 tables.
2. `db/003_indexes.sql` — Candidate query & history indexes.
3. `db/004_features.sql` — Feature columns.
4. `db/005_rate_limits.sql` — `user_rate_limits` and `ai_daily_quota` + RLS.
5. `db/006_admin_foundation.sql` — `admins`, `admin_audit_log` (append-only triggers), link tables, `publish_status`, `active`, `archived_at`, RLS.
6. `db/007_admin_ai_usage.sql` — `admin_ai_daily_usage` + `uq_jd_default_per_job_title` + RLS.
7. `db/008_admin_questions.sql` — `origin`, `reference_solution`, `admin_code_daily_usage` + indexes + RLS.
8. `db/009_admin_imports.sql` — `admin_import_jobs` + `import_job_id` columns + RLS.
9. `db/009b_import_mixed_kind.sql` — Mixed `QUESTIONS` import kind constraint.
10. `db/011_audit_indexes.sql` — Audit log keyset & admin email indexes.
11. `db/012_coverage_indexes.sql` — Coverage & AI dependency indexes.

### C. Optional Data Scripts (Do NOT run for baseline seed parity)
- `db/010_add_roles_and_skills.sql` *(optional: adds 20 DRAFT roles + 26 DRAFT skills; `staging-verify.ts` scopes seed checks to `created_by IS NULL`, so baseline seed checks still pass either way)*.
- `db/010_publish.sql` / `db/010_readiness_check.sql` *(optional)*.
- **Do NOT run** any `*_rollback.sql` files.

---

## 3. Create `.env.staging.local` (Git-Ignored)

Create `.env.staging.local` at the repository root with these variable names (never commit it):

- `PRODUCTION_SUPABASE_REF` — `rgczqnhwcgfygacmjtrh` *(your production project ref)*
- `E2E_STAGING_PROJECT_REF` — your staging project ref *(from **Project Settings → General → Reference ID**)*
- `DATABASE_URL` — staging **Transaction pooler** URI (`port 6543` with `?pgbouncer=true`, from **Project Settings → Database → Connection string → Transaction pooler**)
- `DIRECT_URL` — staging **Session pooler** URI (`port 5432`, from **Project Settings → Database → Connection string → Session pooler**)
- `NEXT_PUBLIC_SUPABASE_URL` — `https://<STAGING-REF>.supabase.co` *(from **Project Settings → API → Project URL**)*
- `NEXT_PUBLIC_SUPABASE_ANON_KEY` — staging anon public key *(from **Project Settings → API → Project API keys → anon public**)*
- `SUPABASE_SERVICE_ROLE_KEY` — staging service role key *(from **Project Settings → API → Project API keys → service_role**)*
- `AI_SERVICE_URL` — `http://localhost:8000` *(or staging Render URL)*
- `AI_SERVICE_SECRET` — shared secret matching `ai-service`
- `ADMIN_REQUIRE_MFA` — `"0"` initially (`"1"` when running MFA tests)
- `CRON_SECRET` — random test secret

---

## 4. Configure Staging Auth Settings (STAGING ONLY)

In the **STAGING** Supabase Dashboard (**Authentication → Providers → Email**):
- **Turn OFF** **Confirm email** (staging only, so test accounts can sign in immediately).
- In **Authentication → Multi-Factor Authentication**, enable **TOTP** (needed for MFA E2E tests).

---

## 5. Create Test Accounts & Admin Rows

Run the guarded setup script (creates/reuses `e2e-candidate@staging.local`, `e2e-admin-full@staging.local`, `e2e-admin-add@staging.local` with random passwords written only to `.env.staging.local`, and upserts `profiles` and `admins`):

```bash
pnpm exec tsx scripts/staging-create-users.ts
```

*(Alternatively, if you prefer inserting the `admins` rows manually in the SQL Editor, run [001_admin_rows.sql](file:///c:/Users/Tushar%20D%20C/Desktop/Projects/assessment-ai/db/staging/001_admin_rows.sql) after creating the auth users.)*

---

## 6. Verify Staging & Run Commands

```bash
# 1. Verify seed counts and RLS on staging (read-only, guarded)
pnpm exec tsx scripts/staging-verify.ts

# 2. Start dev server against staging (guarded)
pnpm dev:staging

# 3. Reset test account history/assessments/imports (guarded)
pnpm e2e:staging:cleanup

# 4. Run Playwright against staging (guarded)
pnpm e2e:staging
```
