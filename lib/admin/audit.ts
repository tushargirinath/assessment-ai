import type { Prisma } from "@prisma/client";
import { generateId } from "@/lib/id";

export interface WriteAuditInput {
  adminUserId: string;
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
}

const SENSITIVE_KEY_PATTERN = /(password|secret|token|key)/i;
const MAX_AUDIT_JSON_CHARS = 16_000;
const TRUNCATED_PREVIEW_CHARS = 4_000;

function sanitizeValue(value: unknown, depth: number = 0): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (depth > 8) {
    return "[MAX_DEPTH]";
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) {
        continue;
      }
      out[k] = sanitizeValue(v, depth + 1);
    }
    return out;
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  return value;
}

export function sanitizeAuditPayload(payload: unknown): Prisma.InputJsonValue | undefined {
  if (payload === undefined || payload === null) {
    return undefined;
  }
  const cleaned = sanitizeValue(payload);
  try {
    const serialized = JSON.stringify(cleaned);
    if (serialized.length > MAX_AUDIT_JSON_CHARS) {
      return {
        _truncated: true,
        originalLength: serialized.length,
        preview: serialized.slice(0, TRUNCATED_PREVIEW_CHARS),
      };
    }
    return JSON.parse(serialized) as Prisma.InputJsonValue;
  } catch {
    return { _unserializable: true };
  }
}

/**
 * Writes an append-only audit log row inside the caller's Prisma transaction.
 * IMPORTANT: Every admin mutation in later prompts MUST call writeAudit(tx, ...)
 * inside the same Prisma transaction as the data change.
 */
export async function writeAudit(
  tx: Prisma.TransactionClient,
  input: WriteAuditInput
): Promise<void> {
  const beforeJson = sanitizeAuditPayload(input.before);
  const afterJson = sanitizeAuditPayload(input.after);

  await tx.admin_audit_log.create({
    data: {
      id: generateId("audit"),
      admin_user_id: input.adminUserId,
      action: input.action,
      entity_type: input.entityType,
      entity_id: input.entityId ?? null,
      ...(beforeJson !== undefined ? { before: beforeJson } : {}),
      ...(afterJson !== undefined ? { after: afterJson } : {}),
    },
  });
}
