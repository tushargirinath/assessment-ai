import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import {
  getVerifiedAdminMfaState,
  isAdminMfaRequired,
  sanitizeAdminRedirectTo,
} from "@/lib/admin/mfa";

export type AdminRole = "ADMIN_ADD_ONLY" | "ADMIN_FULL";

export interface AdminUser {
  userId: string;
  email: string;
  name: string | null;
  role: AdminRole;
}

export type AdminApiAuthResult =
  | { ok: true; admin: AdminUser }
  | { ok: false; response: NextResponse };

function parseAdminRole(role: string): AdminRole | null {
  if (role === "ADMIN_ADD_ONLY" || role === "ADMIN_FULL") {
    return role;
  }
  return null;
}

/**
 * Server-side helper to retrieve the active admin record for the current user.
 * Wrapped in React cache() to deduplicate DB lookups within a single request.
 * Identifies admins strictly by Supabase user_id (profiles.id), never by email or client headers.
 */
export const getAdmin = cache(async (): Promise<AdminUser | null> => {
  const user = await getCurrentUser();
  if (!user) {
    return null;
  }

  const record = await prisma.admins.findFirst({
    where: {
      user_id: user.id,
      is_active: true,
    },
    select: {
      user_id: true,
      email: true,
      name: true,
      role: true,
    },
  });

  if (!record) {
    return null;
  }

  const parsedRole = parseAdminRole(record.role);
  if (!parsedRole) {
    return null;
  }

  return {
    userId: record.user_id,
    email: record.email,
    name: record.name,
    role: parsedRole,
  };
});

export interface RequireAdminOptions {
  redirectTo?: string;
  allowAal1?: boolean;
}

/**
 * Server Component / Layout guard:
 * - If not signed in, redirects to /login?redirectTo=...
 * - If signed in but not an active admin, calls notFound() so /admin existence is not revealed.
 * - When ADMIN_REQUIRE_MFA=1 and !allowAal1, enforces server-verified aal2.
 */
export async function requireAdmin(
  redirectToOrOptions: string | RequireAdminOptions = "/admin",
  maybeOptions?: RequireAdminOptions
): Promise<AdminUser> {
  const opts =
    typeof redirectToOrOptions === "string"
      ? { ...maybeOptions, redirectTo: redirectToOrOptions }
      : redirectToOrOptions;
  const redirectTo = opts.redirectTo ?? "/admin";

  const user = await getCurrentUser();
  if (!user) {
    redirect(`/login?redirectTo=${encodeURIComponent(redirectTo)}`);
  }

  const admin = await getAdmin();
  if (!admin) {
    notFound();
  }

  if (isAdminMfaRequired() && !opts.allowAal1) {
    const mfa = await getVerifiedAdminMfaState();
    if (mfa.aal !== "aal2") {
      const safeTarget = sanitizeAdminRedirectTo(redirectTo);
      if (!mfa.hasVerifiedFactor) {
        redirect(`/admin/security/setup?redirectTo=${encodeURIComponent(safeTarget)}`);
      }
      redirect(`/admin/security/verify?redirectTo=${encodeURIComponent(safeTarget)}`);
    }
  }

  return admin;
}

/**
 * Server Component / Layout guard requiring ADMIN_FULL.
 */
export async function requireFullAdmin(
  redirectToOrOptions: string | RequireAdminOptions = "/admin",
  maybeOptions?: RequireAdminOptions
): Promise<AdminUser> {
  const admin = await requireAdmin(redirectToOrOptions, maybeOptions);
  if (admin.role !== "ADMIN_FULL") {
    notFound();
  }
  return admin;
}

/**
 * Route Handler guard returning either an authorized AdminUser or a generic 401/403 JSON response.
 */
export async function requireAdminApi(
  minRole?: AdminRole,
  options?: { allowAal1?: boolean }
): Promise<AdminApiAuthResult> {
  const user = await getCurrentUser();
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }),
    };
  }

  const admin = await getAdmin();
  if (!admin) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    };
  }

  if (minRole === "ADMIN_FULL" && admin.role !== "ADMIN_FULL") {
    return {
      ok: false,
      response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
    };
  }

  if (isAdminMfaRequired() && !options?.allowAal1) {
    const mfa = await getVerifiedAdminMfaState();
    if (mfa.aal !== "aal2") {
      return {
        ok: false,
        response: NextResponse.json(
          {
            error: "Two-step verification required",
            code: mfa.hasVerifiedFactor ? "MFA_REQUIRED" : "MFA_SETUP_REQUIRED",
          },
          { status: 401 }
        ),
      };
    }
  }

  return { ok: true, admin };
}

/**
 * Route Handler guard requiring ADMIN_FULL.
 */
export async function requireFullAdminApi(): Promise<AdminApiAuthResult> {
  return requireAdminApi("ADMIN_FULL");
}
