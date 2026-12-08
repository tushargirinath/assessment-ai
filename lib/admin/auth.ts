import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";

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

/**
 * Server Component / Layout guard:
 * - If not signed in, redirects to /login?redirectTo=...
 * - If signed in but not an active admin, calls notFound() so /admin existence is not revealed.
 */
export async function requireAdmin(redirectTo: string = "/admin"): Promise<AdminUser> {
  const user = await getCurrentUser();
  if (!user) {
    redirect(`/login?redirectTo=${encodeURIComponent(redirectTo)}`);
  }

  const admin = await getAdmin();
  if (!admin) {
    notFound();
  }

  return admin;
}

/**
 * Server Component / Layout guard requiring ADMIN_FULL.
 */
export async function requireFullAdmin(redirectTo: string = "/admin"): Promise<AdminUser> {
  const admin = await requireAdmin(redirectTo);
  if (admin.role !== "ADMIN_FULL") {
    notFound();
  }
  return admin;
}

/**
 * Route Handler guard returning either an authorized AdminUser or a generic 401/403 JSON response.
 */
export async function requireAdminApi(minRole?: AdminRole): Promise<AdminApiAuthResult> {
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

  return { ok: true, admin };
}

/**
 * Route Handler guard requiring ADMIN_FULL.
 */
export async function requireFullAdminApi(): Promise<AdminApiAuthResult> {
  return requireAdminApi("ADMIN_FULL");
}
