import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AdminUser } from "@/lib/admin/auth";
import { can } from "@/lib/admin/permissions";
import { AdminApiError } from "@/lib/admin/api";
import { writeAudit } from "@/lib/admin/audit";
import {
  getAuditActionLabel,
  getEntityTypeLabel,
} from "@/lib/admin/auditLabels";
import { buildInjectionSafeCsv } from "@/lib/admin/imports/csv";
import { checkAdminAuditExportRateLimit } from "@/lib/rate-limit";
import type { AuditListQueryInput } from "@/lib/admin/validations/audit";

type DbClient = PrismaClient | Prisma.TransactionClient;

const AUDIT_PAGE_SIZE = 50;
const MAX_RANGE_DAYS = 90;
const MAX_EXPORT_ROWS = 5000;
const DISPLAY_SENSITIVE_KEY_RE =
  /(password|secret|token|key|apikey|authorization|cookie)/i;
const MAX_DISPLAY_STR_LEN = 500;

export interface AuditEntryDTO {
  id: string;
  createdAt: string;
  adminUserId: string;
  adminName: string;
  adminEmail: string | null;
  action: string;
  actionLabel: string;
  entityType: string;
  entityTypeLabel: string;
  entityId: string | null;
  entityName: string | null;
  entityDeleted: boolean;
  entityHref: string | null;
  summary: string;
  before: unknown;
  after: unknown;
}

export interface AuditListResultDTO {
  items: AuditEntryDTO[];
  nextCursor: { createdAt: string; id: string } | null;
  appliedRange: { from: string; to: string };
}

function assertCanViewAudit(admin: AdminUser): void {
  if (!can(admin.role, "view_audit")) {
    throw new AdminApiError("Forbidden", 403);
  }
}

export function redactAuditForDisplay(value: unknown, depth: number = 0): unknown {
  if (value === null || value === undefined) return null;
  if (depth > 8) return "[MAX_DEPTH]";
  if (typeof value === "string") {
    if (value.length > MAX_DISPLAY_STR_LEN) {
      return `${value.slice(0, MAX_DISPLAY_STR_LEN)}… (truncated)`;
    }
    return value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactAuditForDisplay(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (DISPLAY_SENSITIVE_KEY_RE.test(k)) {
        out[k] = "[hidden]";
      } else {
        out[k] = redactAuditForDisplay(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

function parseDateRange(fromRaw?: string, toRaw?: string): { from: Date; to: Date } {
  const now = new Date();
  const to = toRaw ? new Date(toRaw) : now;
  if (Number.isNaN(to.getTime())) {
    throw new AdminApiError("Invalid end date.", 400);
  }
  if (toRaw && /^\d{4}-\d{2}-\d{2}$/.test(toRaw.trim())) {
    to.setUTCHours(23, 59, 59, 999);
  }

  const defaultFrom = new Date(to.getTime() - 7 * 24 * 60 * 60 * 1000);
  const from = fromRaw ? new Date(fromRaw) : defaultFrom;
  if (Number.isNaN(from.getTime())) {
    throw new AdminApiError("Invalid start date.", 400);
  }

  if (from.getTime() > to.getTime()) {
    throw new AdminApiError("Start date must be before end date.", 400);
  }

  const diffDays = (to.getTime() - from.getTime()) / (24 * 60 * 60 * 1000);
  if (diffDays > MAX_RANGE_DAYS) {
    throw new AdminApiError(
      `Date range cannot exceed ${MAX_RANGE_DAYS} days per query.`,
      400
    );
  }

  return { from, to };
}

function buildEntityHref(
  entityType: string,
  entityId: string | null,
  deleted: boolean
): string | null {
  if (!entityId || deleted) return null;
  switch (entityType) {
    case "CATEGORY":
      return `/admin/categories/${encodeURIComponent(entityId)}`;
    case "AREA":
      return `/admin/areas/${encodeURIComponent(entityId)}`;
    case "JOB_TITLE":
      return `/admin/job-titles/${encodeURIComponent(entityId)}`;
    case "SKILL":
      return `/admin/skills/${encodeURIComponent(entityId)}`;
    case "QUESTION":
    case "CODING_QUESTION":
      return `/admin/questions/${encodeURIComponent(entityId)}`;
    case "IMPORT_JOB":
      return "/admin/imports";
    case "ADMIN":
      return "/admin/admins";
    default:
      return null;
  }
}

function summarizeAuditRow(
  actionLabel: string,
  entityName: string | null,
  after: unknown
): string {
  if (entityName) {
    return `${actionLabel}: ${entityName}`;
  }
  if (after && typeof after === "object") {
    const rec = after as Record<string, unknown>;
    if (typeof rec.name === "string" && rec.name.trim()) {
      return `${actionLabel}: ${rec.name}`;
    }
    if (typeof rec.rowCount === "number") {
      return `${actionLabel} (${rec.rowCount} rows)`;
    }
  }
  return actionLabel;
}

export async function resolveAuditEntries(
  rows: Array<{
    id: string;
    admin_user_id: string;
    action: string;
    entity_type: string;
    entity_id: string | null;
    before: Prisma.JsonValue | null;
    after: Prisma.JsonValue | null;
    created_at: Date;
  }>,
  db: DbClient = prisma
): Promise<AuditEntryDTO[]> {
  if (rows.length === 0) return [];

  const adminIds = Array.from(new Set(rows.map((r) => r.admin_user_id)));
  const idsByType = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!r.entity_id) continue;
    let set = idsByType.get(r.entity_type);
    if (!set) {
      set = new Set<string>();
      idsByType.set(r.entity_type, set);
    }
    set.add(r.entity_id);
  }

  // 1 query for admin names/emails
  const profiles = await db.profile.findMany({
    where: { id: { in: adminIds } },
    select: {
      id: true,
      email: true,
      admins: { select: { name: true, email: true } },
    },
  });
  const adminMap = new Map(
    profiles.map((p) => [
      p.id,
      {
        name: p.admins?.name?.trim() || p.admins?.email || p.email,
        email: p.admins?.email || p.email,
      },
    ])
  );

  // 1 query per entity type present in this page
  const entityNameMap = new Map<string, string>();
  const fetches: Promise<void>[] = [];

  const catIds = Array.from(idsByType.get("CATEGORY") ?? []);
  if (catIds.length > 0) {
    fetches.push(
      db.category
        .findMany({ where: { id: { in: catIds } }, select: { id: true, name: true } })
        .then((list) => {
          for (const x of list) entityNameMap.set(`CATEGORY:${x.id}`, x.name);
        })
    );
  }

  const areaIds = Array.from(idsByType.get("AREA") ?? []);
  if (areaIds.length > 0) {
    fetches.push(
      db.areaOfInterest
        .findMany({ where: { id: { in: areaIds } }, select: { id: true, name: true } })
        .then((list) => {
          for (const x of list) entityNameMap.set(`AREA:${x.id}`, x.name);
        })
    );
  }

  const jobIds = Array.from(idsByType.get("JOB_TITLE") ?? []);
  if (jobIds.length > 0) {
    fetches.push(
      db.jobTitle
        .findMany({ where: { id: { in: jobIds } }, select: { id: true, name: true } })
        .then((list) => {
          for (const x of list) entityNameMap.set(`JOB_TITLE:${x.id}`, x.name);
        })
    );
  }

  const skillIds = Array.from(idsByType.get("SKILL") ?? []);
  if (skillIds.length > 0) {
    fetches.push(
      db.skill
        .findMany({ where: { id: { in: skillIds } }, select: { id: true, name: true } })
        .then((list) => {
          for (const x of list) entityNameMap.set(`SKILL:${x.id}`, x.name);
        })
    );
  }

  const jdIds = Array.from(idsByType.get("JOB_DESCRIPTION") ?? []);
  if (jdIds.length > 0) {
    fetches.push(
      db.jobDescription
        .findMany({
          where: { id: { in: jdIds } },
          select: { id: true, title: true, createdByUserId: true },
        })
        .then((list) => {
          for (const x of list) {
            entityNameMap.set(
              `JOB_DESCRIPTION:${x.id}`,
              x.createdByUserId !== null
                ? "private job description"
                : x.title || x.id
            );
          }
        })
    );
  }

  const qIds = Array.from(idsByType.get("QUESTION") ?? []);
  if (qIds.length > 0) {
    fetches.push(
      db.question
        .findMany({
          where: { id: { in: qIds } },
          select: { id: true, questionText: true },
        })
        .then((list) => {
          for (const x of list) {
            entityNameMap.set(
              `QUESTION:${x.id}`,
              x.questionText.length > 80
                ? `${x.questionText.slice(0, 80)}…`
                : x.questionText
            );
          }
        })
    );
  }

  const cqIds = Array.from(idsByType.get("CODING_QUESTION") ?? []);
  if (cqIds.length > 0) {
    fetches.push(
      db.codingQuestion
        .findMany({
          where: { id: { in: cqIds } },
          select: { id: true, title: true },
        })
        .then((list) => {
          for (const x of list) entityNameMap.set(`CODING_QUESTION:${x.id}`, x.title);
        })
    );
  }

  const impIds = Array.from(idsByType.get("IMPORT_JOB") ?? []);
  if (impIds.length > 0) {
    fetches.push(
      db.admin_import_jobs
        .findMany({
          where: { id: { in: impIds } },
          select: { id: true, file_name: true },
        })
        .then((list) => {
          for (const x of list) entityNameMap.set(`IMPORT_JOB:${x.id}`, x.file_name);
        })
    );
  }

  const admIds = Array.from(idsByType.get("ADMIN") ?? []);
  if (admIds.length > 0) {
    fetches.push(
      db.admins
        .findMany({
          where: { id: { in: admIds } },
          select: { id: true, email: true },
        })
        .then((list) => {
          for (const x of list) entityNameMap.set(`ADMIN:${x.id}`, x.email);
        })
    );
  }

  await Promise.all(fetches);

  return rows.map((r) => {
    const adm = adminMap.get(r.admin_user_id);
    const actionLabel = getAuditActionLabel(r.action, r.entity_type);
    const entityTypeLabel = getEntityTypeLabel(r.entity_type);

    let entityName: string | null = null;
    let entityDeleted = false;
    if (r.entity_id) {
      const resolved = entityNameMap.get(`${r.entity_type}:${r.entity_id}`);
      if (resolved !== undefined) {
        entityName = resolved;
      } else if (
        r.entity_type !== "BULK_SQL" &&
        r.entity_type !== "AUDIT_LOG"
      ) {
        entityName = `${r.entity_id} (deleted)`;
        entityDeleted = true;
      } else {
        entityName = r.entity_id;
      }
    }

    const safeBefore = redactAuditForDisplay(r.before);
    const safeAfter = redactAuditForDisplay(r.after);

    return {
      id: r.id,
      createdAt: r.created_at.toISOString(),
      adminUserId: r.admin_user_id,
      adminName: adm?.name ?? r.admin_user_id,
      adminEmail: adm?.email ?? null,
      action: r.action,
      actionLabel,
      entityType: r.entity_type,
      entityTypeLabel,
      entityId: r.entity_id,
      entityName,
      entityDeleted,
      entityHref: buildEntityHref(r.entity_type, r.entity_id, entityDeleted),
      summary: summarizeAuditRow(actionLabel, entityName, safeAfter),
      before: safeBefore,
      after: safeAfter,
    };
  });
}

function buildAuditWhere(
  query: AuditListQueryInput,
  from: Date,
  to: Date
): Prisma.admin_audit_logWhereInput {
  if (query.entityId && !query.entityType) {
    throw new AdminApiError(
      "Entity type is required when filtering by entity ID.",
      400
    );
  }

  const andConditions: Prisma.admin_audit_logWhereInput[] = [
    { created_at: { gte: from, lte: to } },
  ];

  if (query.adminId) {
    andConditions.push({ admin_user_id: query.adminId });
  }
  if (query.action) {
    andConditions.push({ action: query.action });
  }
  if (query.entityType) {
    andConditions.push({ entity_type: query.entityType });
  }
  if (query.entityId) {
    andConditions.push({ entity_id: query.entityId });
  }

  if (query.cursorCreatedAt && query.cursorId) {
    const cursorDate = new Date(query.cursorCreatedAt);
    if (Number.isNaN(cursorDate.getTime())) {
      throw new AdminApiError("Invalid pagination cursor.", 400);
    }
    andConditions.push({
      OR: [
        { created_at: { lt: cursorDate } },
        { created_at: cursorDate, id: { lt: query.cursorId } },
      ],
    });
  }

  return { AND: andConditions };
}

export async function listAuditEntries(
  admin: AdminUser,
  query: AuditListQueryInput,
  db: DbClient = prisma
): Promise<AuditListResultDTO> {
  assertCanViewAudit(admin);
  const { from, to } = parseDateRange(query.from, query.to);
  const where = buildAuditWhere(query, from, to);

  const rawRows = await db.admin_audit_log.findMany({
    where,
    orderBy: [{ created_at: "desc" }, { id: "desc" }],
    take: AUDIT_PAGE_SIZE + 1,
  });

  const hasMore = rawRows.length > AUDIT_PAGE_SIZE;
  const pageRows = hasMore ? rawRows.slice(0, AUDIT_PAGE_SIZE) : rawRows;
  const lastRow = pageRows[pageRows.length - 1];

  const items = await resolveAuditEntries(pageRows, db);

  return {
    items,
    nextCursor:
      hasMore && lastRow
        ? { createdAt: lastRow.created_at.toISOString(), id: lastRow.id }
        : null,
    appliedRange: { from: from.toISOString(), to: to.toISOString() },
  };
}

export async function exportAuditCsv(
  admin: AdminUser,
  query: AuditListQueryInput,
  db: PrismaClient = prisma
): Promise<{ csv: string; rowCount: number }> {
  assertCanViewAudit(admin);

  const rl = await checkAdminAuditExportRateLimit(admin.userId);
  if (!rl.allowed) {
    throw new AdminApiError(
      "Audit export rate limit reached (5 per hour). Please wait before exporting again.",
      429
    );
  }

  const { from, to } = parseDateRange(query.from, query.to);
  const where = buildAuditWhere(
    { ...query, cursorCreatedAt: undefined, cursorId: undefined },
    from,
    to
  );

  const rawRows = await db.admin_audit_log.findMany({
    where,
    orderBy: [{ created_at: "desc" }, { id: "desc" }],
    take: MAX_EXPORT_ROWS,
  });

  const resolved = await resolveAuditEntries(rawRows, db);
  const headers = [
    "time",
    "admin_email",
    "action",
    "entity_type",
    "entity_id",
    "summary",
  ];
  const csvRows = resolved.map((r) => [
    r.createdAt,
    r.adminEmail ?? r.adminUserId,
    r.actionLabel,
    r.entityTypeLabel,
    r.entityId ?? "",
    r.summary,
  ]);
  const csv = buildInjectionSafeCsv(headers, csvRows);

  await db.$transaction(async (tx) => {
    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "EXPORT",
      entityType: "AUDIT_LOG",
      entityId: null,
      before: null,
      after: {
        filters: {
          adminId: query.adminId ?? null,
          action: query.action ?? null,
          entityType: query.entityType ?? null,
          entityId: query.entityId ?? null,
          from: from.toISOString(),
          to: to.toISOString(),
        },
        rowCount: resolved.length,
      },
    });
  });

  return { csv, rowCount: resolved.length };
}
