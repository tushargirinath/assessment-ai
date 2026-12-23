# Admin Setup & Management Guide

Admins in **Assessment AI** are identified strictly by their **Supabase User ID** (`profiles.id` / `auth.users.id`) in the `admins` table—never by email matching at request time.

> [!IMPORTANT]
> **Enable Email Confirmation First**: Before creating real admin accounts in production, ensure **Email confirmation** is enabled in **Supabase Dashboard → Authentication → Providers → Email** so unverified signups cannot claim an address.

> [!NOTE]
> **Future Hardening (2FA)**: Enforcing two-factor authentication (MFA/2FA) for admin accounts is planned for the hardening phase.

---

## 1. Find the User's Supabase ID

The user must have signed up at least once (or exist in `auth.users` and `profiles`).
Run this in **Supabase Dashboard → SQL Editor**:

```sql
select id, email
from auth.users
where email = 'admin@example.com';
```

Make sure a matching `profiles` row exists (created automatically on first sign-in, or insert it if needed):

```sql
insert into profiles (id, email)
values ('<SUPABASE_USER_UUID>', 'admin@example.com')
on conflict (id) do nothing;
```

---

## 2. Create an Admin

Choose one of the two roles:
- **`ADMIN_FULL`**: Full access—create, edit any item, publish (`LIVE`), unpublish (`DRAFT`), archive, view `admin_audit_log`, and manage admins.
- **`ADMIN_ADD_ONLY`**: Can view catalog, create/import/AI-generate `DRAFT` items, and edit only their own `DRAFT` items. Cannot publish, unpublish, archive, or view audit logs/admins.

```sql
insert into admins (id, user_id, email, name, role, is_active)
values (
  'adm_' || replace(gen_random_uuid()::text, '-', ''),
  '<SUPABASE_USER_UUID>',
  'admin@example.com',
  'Admin Name',
  'ADMIN_FULL',
  true
);
```

---

## 3. Change an Admin's Role

```sql
update admins
set role = 'ADMIN_ADD_ONLY'
where user_id = '<SUPABASE_USER_UUID>';
```

---

## 4. Disable or Re-Enable an Admin

Never hard-delete an admin if you want to preserve operational history; set `is_active = false` instead:

```sql
-- Disable admin access immediately
update admins
set is_active = false
where user_id = '<SUPABASE_USER_UUID>';

-- Re-enable admin access
update admins
set is_active = true
where user_id = '<SUPABASE_USER_UUID>';
```

---

## 5. Catalog Cache Behavior

If you change catalog data directly in SQL, candidates may see the old catalog for up to 60 seconds. Admin screens clear the cache immediately.

---

## 6. Bulk Import Limits

Per-file limits remain fixed at **2 MB** and **500 rows** (200 for coding questions). Admin rate limits and daily row caps can be tuned via environment variables:

- `IMPORT_VALIDATE_PER_HOUR` (default `120`): Maximum fresh file validations per admin per rolling hour. Resolving unknown names on an already-validated job updates it in-place and does not consume a validation slot.
- `IMPORT_COMMIT_PER_HOUR` (default `60`): Maximum import commits per admin per rolling hour.
- `ADMIN_IMPORT_ROWS_PER_DAY` (default `10000`): Maximum total rows an admin can commit per UTC day (computed from `admin_import_jobs` committed since `00:00 UTC`).
- `IMPORT_MAX_NEW_SKILLS` (default `30`), `IMPORT_MAX_NEW_JOB_TITLES` (default `10`), `IMPORT_MAX_NEW_AREAS` (default `5`), `IMPORT_MAX_NEW_CATEGORIES` (default `1`): Maximum new catalog entities that One-Click Import can create in a single import.
- `IMPORT_LIVE_MAX_PROBLEM_RATE` (default `0.2`): Maximum share of skipped or auto-fixed rows before One-Click Import saves the whole batch as `DRAFT` for review.

---

## 7. Adding Roles and Skills in Bulk

Bulk SQL additions (such as [010_add_roles_and_skills.sql](file:///c:/Users/Tushar%20D%20C/Desktop/Projects/assessment-ai/db/010_add_roles_and_skills.sql)) follow a strict safety workflow:

- **Drafts first:** New roles and skills are inserted with `publish_status = 'DRAFT'`, `published_at = null`, and `created_by` set to the admin's `profiles.id` (never `null`, so seed-integrity checks remain untouched).
- **Audit rows:** Every inserted row and rollback writes an entry to `admin_audit_log` (which is append-only; rollbacks append a `DELETE` summary row rather than deleting audit rows).
- **Publish later (recommended: in-app Publish role package):** Use **Publish role package** in `/admin/coverage` (recommended) to publish a role and its active `DRAFT` skills together using the calibrated coverage thresholds. [010_publish.sql](file:///c:/Users/Tushar%20D%20C/Desktop/Projects/assessment-ai/db/010_publish.sql) remains available for bulk SQL publishing, but enforces its own stricter gate (`30` MCQ / `3` coding). Skills must be `LIVE` before their linked questions become eligible for candidates.
- **Manual execution only:** Bulk SQL and migrations must **never** be executed automatically against the database; always write/review the SQL file first and wait for an explicit **`applied`** confirmation.

---

## 8. Two-Step Sign-In (MFA) for Admins

Admin MFA uses Supabase Auth TOTP (`ADMIN_REQUIRE_MFA`, opt-in, default `"0"` in every environment; only literal `"1"` turns it on).

### Production rollout order
1. Confirm **TOTP MFA** is enabled in Supabase Dashboard → **Authentication → Multi-Factor Authentication**.
2. Sign in as your first Full admin and visit `/admin/security/setup`.
3. Enroll **two** authenticator devices (primary phone + backup device/password manager) and verify both work.
4. Set `ADMIN_REQUIRE_MFA="1"` in Vercel environment variables and redeploy.
5. **Break-glass:** If all Full admins lose MFA access, set `ADMIN_REQUIRE_MFA="0"` in Vercel and redeploy to temporarily restore access.

### Lost-device recovery for an individual admin
1. **Verify the person's identity** out-of-band before removing any factor.
2. Either remove their factors in **Supabase Dashboard → Authentication → Users → select user → MFA Factors**, or run in Supabase SQL Editor (after verifying their `user_id`):
   ```sql
   delete from auth.mfa_factors
   where user_id = '<SUPABASE_USER_UUID>';
   ```
3. On their next sign-in, they will be prompted to enroll a new device at `/admin/security/setup`.

---

## 9. Email Confirmation & Custom SMTP

- **Production:** Turn on **Confirm email** in **Supabase Dashboard → Authentication → Providers → Email**. Adding an admin in `/admin/admins` rejects any account whose `email_confirmed_at` is null.
- **SMTP:** Supabase's built-in mail sender is heavily rate-limited (intended for development only). Configure a custom SMTP provider in **Project Settings → Authentication → SMTP Settings** before production launch.
- **Local development:** You can leave email confirmation off or confirm test users manually in **Authentication → Users** when testing locally.

---

## 10. Library Coverage, Thresholds & Publish Role Package

- **Eligible questions:** `publish_status = 'LIVE'`, `active = true`, and tagged with at least one `LIVE` (`active = true`) skill.
- **Role pool (`RELEVANT`):** Questions tagged with at least one `LIVE` skill from `job_title_skills UNION live library jd_skills`, plus questions linked directly via `question_job_titles` (each question counted once). Area-fallback-only questions (`question_areas`) are shown separately and do not count toward readiness.
- **Thresholds (env-configurable):**
  - `COVERAGE_MIN_PER_DIFFICULTY` (default `5`)
  - `COVERAGE_TARGET_PER_DIFFICULTY` (default `25`)
  - `COVERAGE_MIN_TOTAL_MCQ` (default `15`)
  - `COVERAGE_MIN_MEDIUM` (default `8`)
  - `COVERAGE_MIN_CODING` (default `3`)
  - `COVERAGE_MIN_CODING_PER_DIFFICULTY` (default `3`)
- **States:**
  - **MCQ mode:** `Ready` (`EASY` ≥ `COVERAGE_MIN_PER_DIFFICULTY`, `MEDIUM` ≥ max(`COVERAGE_MIN_PER_DIFFICULTY`, `COVERAGE_MIN_MEDIUM`), `HARD` ≥ `COVERAGE_MIN_PER_DIFFICULTY`), `Usable` (total ≥ `COVERAGE_MIN_TOTAL_MCQ` and `MEDIUM` ≥ `COVERAGE_MIN_MEDIUM`), `Not ready` (otherwise).
  - **Coding mode (`CODING` roles only, `javascript`/`python`):** `Ready` (`EASY`, `MEDIUM`, `HARD` each ≥ `COVERAGE_MIN_CODING_PER_DIFFICULTY`), `Usable` (total ≥ `COVERAGE_MIN_CODING` and `MEDIUM` ≥ `3`), `Not ready` (otherwise).
  - **Overall state for `CODING` roles:** the **lower** of MCQ mode and Coding mode (`Ready` > `Usable` > `Not ready`), used by **Publish role package**.
- **Publish role package:** Full admins can publish a role together with its active `DRAFT` skills in one transaction from `/admin/coverage`. Draft job descriptions and draft questions are **not** published by this action.
