import { prisma } from "@/lib/db";
import { generateId } from "@/lib/id";

/**
 * Database-backed sliding window rate limiter per user (serverless-safe).
 * Opportunistically prunes events older than 24 hours on write.
 * Privacy rule: Never logs prompts, answers, or user text.
 */

export function getMaxCallsPerHour(): number {
  const envVal = process.env.AI_RATE_LIMIT_PER_HOUR;
  if (envVal) {
    const parsed = parseInt(envVal, 10);
    if (!isNaN(parsed) && parsed > 0) return parsed;
  }
  return 30;
}

const WINDOW_DURATION_MS = 60 * 60 * 1000; // 1 hour
const CODING_WINDOW_DURATION_MS = 10 * 60 * 1000; // 10 minutes
const WARMUP_WINDOW_DURATION_MS = 60 * 1000; // 1 minute
const PRUNE_AGE_MS = 24 * 60 * 60 * 1000; // 24 hours

async function checkAndRecordRateLimit(
  userId: string,
  kind: string,
  windowMs: number,
  maxCalls: number
): Promise<{
  allowed: boolean;
  remaining: number;
  resetTimeMs?: number;
}> {
  const now = new Date();
  const windowStart = new Date(now.getTime() - windowMs);
  const pruneBefore = new Date(now.getTime() - PRUNE_AGE_MS);

  return prisma.$transaction(async (tx) => {
    // Opportunistically prune events older than 24 hours
    await tx.userRateLimit.deleteMany({
      where: {
        createdAt: { lt: pruneBefore },
      },
    });

    const active = await tx.userRateLimit.findMany({
      where: {
        userId,
        kind,
        createdAt: { gte: windowStart },
      },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    });

    if (active.length >= maxCalls) {
      const oldestTimestamp = active[0].createdAt.getTime();
      return {
        allowed: false,
        remaining: 0,
        resetTimeMs: oldestTimestamp + windowMs,
      };
    }

    await tx.userRateLimit.create({
      data: {
        id: generateId("rl"),
        userId,
        kind,
        createdAt: now,
      },
    });

    return {
      allowed: true,
      remaining: Math.max(0, maxCalls - (active.length + 1)),
    };
  });
}

export async function checkUserAiRateLimit(userId: string): Promise<{
  allowed: boolean;
  remaining: number;
  resetTimeMs?: number;
}> {
  return checkAndRecordRateLimit(
    userId,
    "ai",
    WINDOW_DURATION_MS,
    getMaxCallsPerHour()
  );
}

export async function checkUserCodingExecutionRateLimit(userId: string): Promise<{
  allowed: boolean;
  remaining: number;
  resetTimeMs?: number;
}> {
  const envVal = process.env.CODING_RATE_LIMIT_PER_10_MIN;
  const maxExecutions = envVal ? parseInt(envVal, 10) || 30 : 30;
  return checkAndRecordRateLimit(
    userId,
    "coding",
    CODING_WINDOW_DURATION_MS,
    maxExecutions
  );
}

export async function checkUserWarmupRateLimit(userId: string): Promise<{
  allowed: boolean;
  remaining: number;
  resetTimeMs?: number;
}> {
  return checkAndRecordRateLimit(userId, "warmup", WARMUP_WINDOW_DURATION_MS, 6);
}

export async function checkAdminWriteRateLimit(userId: string): Promise<{
  allowed: boolean;
  remaining: number;
  resetTimeMs?: number;
}> {
  const envVal = process.env.ADMIN_WRITE_RATE_LIMIT_PER_10_MIN;
  const maxWrites = envVal ? parseInt(envVal, 10) || 120 : 120;
  return checkAndRecordRateLimit(
    userId,
    "admin_write",
    CODING_WINDOW_DURATION_MS,
    maxWrites
  );
}

export async function checkAdminAiRateLimit(userId: string): Promise<{
  allowed: boolean;
  remaining: number;
  resetTimeMs?: number;
}> {
  return checkAndRecordRateLimit(
    userId,
    "admin_ai",
    CODING_WINDOW_DURATION_MS,
    10
  );
}

export async function checkAdminCodeRunRateLimits(userId: string): Promise<{
  allowed: boolean;
  reason?: string;
}> {
  const shortWin = await checkAndRecordRateLimit(
    userId,
    "admin_code_run_10m",
    CODING_WINDOW_DURATION_MS,
    20
  );
  if (!shortWin.allowed) {
    return {
      allowed: false,
      reason:
        "You have reached the 10-minute code runner limit (20 runs). Please wait a few minutes.",
    };
  }

  const dayWin = await checkAndRecordRateLimit(
    userId,
    "admin_code_run_24h",
    PRUNE_AGE_MS,
    100
  );
  if (!dayWin.allowed) {
    return {
      allowed: false,
      reason:
        "You have reached your 24-hour code runner limit (100 runs).",
    };
  }
  return { allowed: true };
}

function parsePositiveIntEnv(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getAdminImportRateLimitConfig(): {
  validatePerHour: number;
  commitPerHour: number;
} {
  return {
    validatePerHour: parsePositiveIntEnv(process.env.IMPORT_VALIDATE_PER_HOUR, 120),
    commitPerHour: parsePositiveIntEnv(process.env.IMPORT_COMMIT_PER_HOUR, 60),
  };
}

export async function checkAdminImportRateLimit(
  userId: string,
  kind: "validate" | "commit"
): Promise<{
  allowed: boolean;
  remaining: number;
  resetTimeMs?: number;
}> {
  const { validatePerHour, commitPerHour } = getAdminImportRateLimitConfig();
  const limit = kind === "validate" ? validatePerHour : commitPerHour;
  const dbKind =
    kind === "validate" ? "admin_import_validate" : "admin_import_commit";
  return checkAndRecordRateLimit(userId, dbKind, WINDOW_DURATION_MS, limit);
}

export async function checkAdminMfaVerifyRateLimit(userId: string): Promise<{
  allowed: boolean;
  remaining: number;
  resetTimeMs?: number;
}> {
  return checkAndRecordRateLimit(
    userId,
    "admin_mfa_verify",
    CODING_WINDOW_DURATION_MS,
    10
  );
}

export async function checkAdminAuditExportRateLimit(userId: string): Promise<{
  allowed: boolean;
  remaining: number;
  resetTimeMs?: number;
}> {
  return checkAndRecordRateLimit(
    userId,
    "admin_audit_export",
    WINDOW_DURATION_MS,
    5
  );
}

export async function checkAdminCoverageExportRateLimit(userId: string): Promise<{
  allowed: boolean;
  remaining: number;
  resetTimeMs?: number;
}> {
  return checkAndRecordRateLimit(
    userId,
    "admin_coverage_export",
    WINDOW_DURATION_MS,
    10
  );
}
