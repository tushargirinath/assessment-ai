-- STAGING ONLY: Template to insert the two E2E admin rows after creating the auth users.
-- Run manually in the STAGING Supabase SQL Editor (never against production).
-- Replace the email literals only if you customized E2E_ADMIN_FULL_EMAIL / E2E_ADMIN_ADD_EMAIL.

BEGIN;

INSERT INTO public.profiles (id, email)
SELECT u.id, u.email
FROM auth.users u
WHERE lower(u.email) = 'e2e-admin-full@staging.local'
ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email;

INSERT INTO public.admins (id, user_id, email, name, role, is_active)
SELECT 'adm-admin_full-e2e', u.id, u.email, 'E2E Full Admin', 'ADMIN_FULL', true
FROM auth.users u
WHERE lower(u.email) = 'e2e-admin-full@staging.local'
ON CONFLICT (user_id) DO UPDATE
SET role = 'ADMIN_FULL', is_active = true, email = EXCLUDED.email;

INSERT INTO public.profiles (id, email)
SELECT u.id, u.email
FROM auth.users u
WHERE lower(u.email) = 'e2e-admin-add@staging.local'
ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email;

INSERT INTO public.admins (id, user_id, email, name, role, is_active)
SELECT 'adm-admin_add_only-e2e', u.id, u.email, 'E2E Add-Only Admin', 'ADMIN_ADD_ONLY', true
FROM auth.users u
WHERE lower(u.email) = 'e2e-admin-add@staging.local'
ON CONFLICT (user_id) DO UPDATE
SET role = 'ADMIN_ADD_ONLY', is_active = true, email = EXCLUDED.email;

COMMIT;
