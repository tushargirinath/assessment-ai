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
