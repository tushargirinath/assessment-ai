import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import { generateId } from "@/lib/id";
import type { AdminRole, AdminUser } from "@/lib/admin/auth";
import { can } from "@/lib/admin/permissions";
import { AdminApiError } from "@/lib/admin/api";
import { writeAudit } from "@/lib/admin/audit";
import { verifySupabaseUserEmailConfirmed } from "@/lib/admin/supabase-admin";
import type {
  AddAdminInput,
  AdminListQueryInput,
  UpdateAdminInput,
} from "@/lib/admin/validations/admins";

type DbClient = PrismaClient | Prisma.TransactionClient;

const MAX_ADMINS = 50;

export interface AdminListItemDTO {
  id: string;
  userId: string;
  email: string;
  name: string | null;
  role: AdminRole;
  isActive: boolean;
  createdAt: string;
  lastActivityAt: string | null;
  draftsCreatedCount: number;
}

export type EmailConfirmedVerifier = (
  userId: string,
  expectedEmail: string
) => Promise<{ confirmed: boolean; reason?: string }>;

function assertCanManageAdmins(admin: AdminUser): void {
  if (!can(admin.role, "manage_admins")) {
    throw new AdminApiError("Forbidden", 403);
  }
}

export async function listAdmins(
  admin: AdminUser,
  query: AdminListQueryInput = {},
  db: DbClient = prisma
): Promise<{ items: AdminListItemDTO[] }> {
  assertCanManageAdmins(admin);

  const where: Prisma.adminsWhereInput = {};
  if (query.role && query.role !== "ALL") {
    where.role = query.role;
  }
  if (query.status === "ACTIVE") {
    where.is_active = true;
  } else if (query.status === "DISABLED") {
    where.is_active = false;
  }

  const rows = await db.admins.findMany({
    where,
    orderBy: [{ is_active: "desc" }, { created_at: "asc" }],
  });

  if (rows.length === 0) {
    return { items: [] };
  }

  const userIds = rows.map((r) => r.user_id);

  const [auditMaxRows, draftCountRows] = await Promise.all([
    db.admin_audit_log.groupBy({
      by: ["admin_user_id"],
      where: { admin_user_id: { in: userIds } },
      _max: { created_at: true },
    }),
    db.$queryRaw<Array<{ user_id: string; cnt: bigint }>>`
      select created_by as user_id, count(*)::bigint as cnt
      from (
        select created_by from categories where publish_status = 'DRAFT' and active = true and created_by = any(${userIds})
        union all
        select created_by from areas_of_interest where publish_status = 'DRAFT' and active = true and created_by = any(${userIds})
        union all
        select created_by from job_titles where publish_status = 'DRAFT' and active = true and created_by = any(${userIds})
        union all
        select created_by from skills where publish_status = 'DRAFT' and active = true and created_by = any(${userIds})
        union all
        select created_by from job_descriptions where publish_status = 'DRAFT' and active = true and created_by_user_id is null and created_by = any(${userIds})
        union all
        select created_by from questions where publish_status = 'DRAFT' and active = true and created_by = any(${userIds})
        union all
        select created_by from coding_questions where publish_status = 'DRAFT' and active = true and created_by = any(${userIds})
      ) d
      group by created_by
    `,
  ]);

  const lastActMap = new Map(
    auditMaxRows.map((r) => [r.admin_user_id, r._max.created_at?.toISOString() ?? null])
  );
  const draftCountMap = new Map(
    draftCountRows.map((r) => [r.user_id, Number(r.cnt)])
  );

  return {
    items: rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      email: r.email,
      name: r.name,
      role: r.role as AdminRole,
      isActive: r.is_active,
      createdAt: r.created_at.toISOString(),
      lastActivityAt: lastActMap.get(r.user_id) ?? null,
      draftsCreatedCount: draftCountMap.get(r.user_id) ?? 0,
    })),
  };
}

export async function addAdmin(
  admin: AdminUser,
  input: AddAdminInput,
  db: PrismaClient = prisma,
  verifyEmail: EmailConfirmedVerifier = verifySupabaseUserEmailConfirmed
): Promise<AdminListItemDTO> {
  assertCanManageAdmins(admin);

  const normalizedEmail = input.email.trim().toLowerCase();
  if (input.role === "ADMIN_FULL") {
    if (
      !input.confirmEmail ||
      input.confirmEmail.trim().toLowerCase() !== normalizedEmail
    ) {
      throw new AdminApiError(
        "Type the user's email address to confirm granting Full admin access.",
        400
      );
    }
  }

  const profile = await db.profile.findFirst({
    where: { email: { equals: normalizedEmail, mode: "insensitive" } },
    select: { id: true, email: true },
  });

  if (!profile) {
    throw new AdminApiError(
      "No account with this email. Ask the person to sign up first.",
      404
    );
  }

  const emailCheck = await verifyEmail(profile.id, profile.email);
  if (!emailCheck.confirmed) {
    throw new AdminApiError(
      emailCheck.reason ||
        "This user has not confirmed their email address yet.",
      400
    );
  }

  const created = await db.$transaction(async (tx) => {
    const existing = await tx.admins.findFirst({
      where: {
        OR: [
          { user_id: profile.id },
          { email: { equals: normalizedEmail, mode: "insensitive" } },
        ],
      },
    });

    if (existing) {
      if (existing.is_active) {
        throw new AdminApiError("This user is already an active admin.", 409);
      }
      throw new AdminApiError(
        "This user is already in the admin list (currently disabled). Re-enable them instead.",
        409,
        {
          existingAdminId: existing.id,
          canReenable: true,
        }
      );
    }

    const totalAdmins = await tx.admins.count();
    if (totalAdmins >= MAX_ADMINS) {
      throw new AdminApiError(
        `Maximum limit of ${MAX_ADMINS} admins reached.`,
        400
      );
    }

    const row = await tx.admins.create({
      data: {
        id: generateId("adm"),
        user_id: profile.id,
        email: profile.email,
        name: input.name?.trim() || null,
        role: input.role,
        is_active: true,
      },
    });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "CREATE",
      entityType: "ADMIN",
      entityId: row.id,
      before: null,
      after: {
        email: row.email,
        name: row.name,
        role: row.role,
        isActive: row.is_active,
      },
    });

    return row;
  });

  return {
    id: created.id,
    userId: created.user_id,
    email: created.email,
    name: created.name,
    role: created.role as AdminRole,
    isActive: created.is_active,
    createdAt: created.created_at.toISOString(),
    lastActivityAt: null,
    draftsCreatedCount: 0,
  };
}

export async function updateAdmin(
  admin: AdminUser,
  id: string,
  input: UpdateAdminInput,
  db: PrismaClient = prisma
): Promise<AdminListItemDTO> {
  assertCanManageAdmins(admin);

  const updated = await db.$transaction(async (tx) => {
    // Lock all active full admins + target row to prevent concurrent removal of last active full admin
    const lockedFullAdmins = await tx.$queryRaw<
      Array<{ id: string; user_id: string }>
    >`
      select id, user_id
      from admins
      where role = 'ADMIN_FULL' and is_active = true
      for update
    `;

    const targetRows = await tx.$queryRaw<
      Array<{
        id: string;
        user_id: string;
        email: string;
        name: string | null;
        role: string;
        is_active: boolean;
        created_at: Date;
      }>
    >`
      select id, user_id, email, name, role, is_active, created_at
      from admins
      where id = ${id}
      for update
    `;

    const target = targetRows[0];
    if (!target) {
      throw new AdminApiError("Admin not found.", 404);
    }

    if (
      target.role !== input.expectedRole ||
      target.is_active !== input.expectedIsActive
    ) {
      throw new AdminApiError(
        "This admin record changed while you were editing it. Refresh and try again.",
        409
      );
    }

    if (target.user_id === admin.userId) {
      if (input.role !== target.role) {
        throw new AdminApiError("You cannot change your own role.", 400);
      }
      if (!input.isActive) {
        throw new AdminApiError("You cannot disable your own account.", 400);
      }
    }

    const removesFullAdmin =
      target.role === "ADMIN_FULL" &&
      target.is_active &&
      (input.role !== "ADMIN_FULL" || !input.isActive);

    if (removesFullAdmin) {
      if (
        !input.confirmEmail ||
        input.confirmEmail.trim().toLowerCase() !==
          target.email.trim().toLowerCase()
      ) {
        throw new AdminApiError(
          "Type the admin's email address to confirm demoting or disabling a full admin.",
          400
        );
      }

      if (lockedFullAdmins.length <= 1) {
        throw new AdminApiError(
          "Cannot demote or disable the last active full admin.",
          400
        );
      }
    }

    const row = await tx.admins.update({
      where: { id: target.id },
      data: {
        role: input.role,
        is_active: input.isActive,
      },
    });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "UPDATE",
      entityType: "ADMIN",
      entityId: row.id,
      before: {
        email: target.email,
        role: target.role,
        isActive: target.is_active,
      },
      after: {
        email: row.email,
        role: row.role,
        isActive: row.is_active,
      },
    });

    return row;
  });

  return {
    id: updated.id,
    userId: updated.user_id,
    email: updated.email,
    name: updated.name,
    role: updated.role as AdminRole,
    isActive: updated.is_active,
    createdAt: updated.created_at.toISOString(),
    lastActivityAt: null,
    draftsCreatedCount: 0,
  };
}
