import { NextResponse } from "next/server";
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
const DAY_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours
const PRUNE_AGE_MS = 48 * 60 * 60 * 1000; // 48 hours (matches cleanup cron retention)

export function getCandidateAiPerUserDailyLimit(): number {
  return parsePositiveIntEnv(process.env.CANDIDATE_AI_REQUESTS_PER_USER_PER_DAY, 8);
}

export function getCandidateCodeRunsPerUserDailyLimit(): number {
  return parsePositiveIntEnv(process.env.CANDIDATE_CODE_RUNS_PER_USER_PER_DAY, 150);
}

export function getCandidateCodeRunsGlobalDailyLimit(): number {
  return parsePositiveIntEnv(process.env.CANDIDATE_CODE_RUNS_PER_DAY, 400);
}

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
  message?: string;
}> {
  const now = new Date();
  const hourStart = new Date(now.getTime() - WINDOW_DURATION_MS);
  const dayStart = new Date(now.getTime() - DAY_WINDOW_MS);
  const pruneBefore = new Date(now.getTime() - PRUNE_AGE_MS);
  const maxPerHour = getMaxCallsPerHour();
  const maxPerDay = getCandidateAiPerUserDailyLimit();

  return prisma.$transaction(async (tx) => {
    await tx.userRateLimit.deleteMany({
      where: { createdAt: { lt: pruneBefore } },
    });

    const dayEvents = await tx.userRateLimit.findMany({
      where: {
        userId,
        kind: "ai",
        createdAt: { gte: dayStart },
      },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    });

    if (dayEvents.length >= maxPerDay) {
      return {
        allowed: false,
        remaining: 0,
        resetTimeMs: dayEvents[0].createdAt.getTime() + DAY_WINDOW_MS,
        message: `You have reached your daily AI request limit (${maxPerDay} per 24 hours). Library-only assessments are still available.`,
      };
    }

    const hourEvents = dayEvents.filter((e) => e.createdAt >= hourStart);
    if (hourEvents.length >= maxPerHour) {
      return {
        allowed: false,
        remaining: 0,
        resetTimeMs: hourEvents[0].createdAt.getTime() + WINDOW_DURATION_MS,
        message: "AI generation rate limit exceeded. Please wait before generating additional questions.",
      };
    }

    await tx.userRateLimit.create({
      data: {
        id: generateId("rl"),
        userId,
        kind: "ai",
        createdAt: now,
      },
    });

    return {
      allowed: true,
      remaining: Math.min(
        Math.max(0, maxPerHour - (hourEvents.length + 1)),
        Math.max(0, maxPerDay - (dayEvents.length + 1))
      ),
    };
  });
}

export async function checkUserCodingExecutionRateLimit(userId: string): Promise<{
  allowed: boolean;
  remaining: number;
  resetTimeMs?: number;
  message?: string;
}> {
  const now = new Date();
  const shortStart = new Date(now.getTime() - CODING_WINDOW_DURATION_MS);
  const dayStart = new Date(now.getTime() - DAY_WINDOW_MS);
  const pruneBefore = new Date(now.getTime() - PRUNE_AGE_MS);
  const maxShort = parsePositiveIntEnv(process.env.CODING_RATE_LIMIT_PER_10_MIN, 30);
  const maxUserDay = getCandidateCodeRunsPerUserDailyLimit();
  const maxGlobalDay = getCandidateCodeRunsGlobalDailyLimit();

  return prisma.$transaction(async (tx) => {
    await tx.userRateLimit.deleteMany({
      where: { createdAt: { lt: pruneBefore } },
    });

    const globalDayCount = await tx.userRateLimit.count({
      where: {
        kind: "coding",
        createdAt: { gte: dayStart },
      },
    });

    if (globalDayCount >= maxGlobalDay) {
      return {
        allowed: false,
        remaining: 0,
        resetTimeMs: now.getTime() + 15 * 60 * 1000,
        message: "Code execution is very busy right now, please try again later.",
      };
    }

    const userDayEvents = await tx.userRateLimit.findMany({
      where: {
        userId,
        kind: "coding",
        createdAt: { gte: dayStart },
      },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true },
    });

    if (userDayEvents.length >= maxUserDay) {
      return {
        allowed: false,
        remaining: 0,
        resetTimeMs: userDayEvents[0].createdAt.getTime() + DAY_WINDOW_MS,
        message: "You have reached your daily code execution limit. Please try again later.",
      };
    }

    const shortEvents = userDayEvents.filter((e) => e.createdAt >= shortStart);
    if (shortEvents.length >= maxShort) {
      return {
        allowed: false,
        remaining: 0,
        resetTimeMs: shortEvents[0].createdAt.getTime() + CODING_WINDOW_DURATION_MS,
        message:
          "Execution rate limit exceeded. You may run at most 30 code executions per 10 minutes. Please wait before executing again.",
      };
    }

    await tx.userRateLimit.create({
      data: {
        id: generateId("rl"),
        userId,
        kind: "coding",
        createdAt: now,
      },
    });

    return {
      allowed: true,
      remaining: Math.min(
        Math.max(0, maxShort - (shortEvents.length + 1)),
        Math.max(0, maxUserDay - (userDayEvents.length + 1)),
        Math.max(0, maxGlobalDay - (globalDayCount + 1))
      ),
    };
  });
}

export async function getCandidateCodeRunsQuotaStatus(): Promise<{
  used24h: number;
  dailyLimit: number;
  remaining24h: number;
}> {
  const dailyLimit = getCandidateCodeRunsGlobalDailyLimit();
  const dayStart = new Date(Date.now() - DAY_WINDOW_MS);
  const used24h = await prisma.userRateLimit.count({
    where: {
      kind: "coding",
      createdAt: { gte: dayStart },
    },
  });
  return {
    used24h,
    dailyLimit,
    remaining24h: Math.max(0, dailyLimit - used24h),
  };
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

export function rateLimitResponse(
  resetTimeMs?: number,
  message = "Too many requests. Please wait a moment before trying again."
): NextResponse {
  const retryAfterSec = resetTimeMs
    ? Math.max(1, Math.ceil((resetTimeMs - Date.now()) / 1000))
    : 60;
  return NextResponse.json(
    { error: message },
    {
      status: 429,
      headers: {
        "Retry-After": String(retryAfterSec),
      },
    }
  );
}

export async function checkUserCreateAssessmentRateLimit(userId: string) {
  return checkAndRecordRateLimit(userId, "create_assessment", WINDOW_DURATION_MS, 30);
}

export async function checkUserReplaceRateLimit(userId: string) {
  return checkAndRecordRateLimit(userId, "replace", WINDOW_DURATION_MS, 60);
}

export async function checkUserStartRateLimit(userId: string) {
  return checkAndRecordRateLimit(userId, "start", WINDOW_DURATION_MS, 60);
}

export async function checkUserSubmitRateLimit(userId: string) {
  return checkAndRecordRateLimit(userId, "submit", WINDOW_DURATION_MS, 30);
}

export async function checkUserAbandonDeleteRateLimit(userId: string) {
  return checkAndRecordRateLimit(userId, "abandon_delete", WINDOW_DURATION_MS, 60);
}

export async function checkUserAvailabilityRateLimit(userId: string) {
  return checkAndRecordRateLimit(userId, "availability", WINDOW_DURATION_MS, 120);
}

export async function checkUserQuotaReadRateLimit(userId: string) {
  return checkAndRecordRateLimit(userId, "quota_read", WINDOW_DURATION_MS, 120);
}

// Cheap per-instance in-memory rate limiter for high-frequency endpoints (no DB writes)
const inMemoryBuckets = new Map<string, { count: number; resetAt: number }>();

function checkInMemoryLimit(
  key: string,
  windowMs: number,
  maxCalls: number
): { allowed: boolean; remaining: number; resetTimeMs?: number } {
  const now = Date.now();
  if (inMemoryBuckets.size > 5000) {
    for (const [k, v] of inMemoryBuckets.entries()) {
      if (v.resetAt <= now) inMemoryBuckets.delete(k);
    }
  }
  const existing = inMemoryBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    inMemoryBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: maxCalls - 1 };
  }
  if (existing.count >= maxCalls) {
    return { allowed: false, remaining: 0, resetTimeMs: existing.resetAt };
  }
  existing.count += 1;
  return { allowed: true, remaining: Math.max(0, maxCalls - existing.count) };
}

export function checkAutosaveInMemoryRateLimit(
  userId: string,
  kind: "autosave_answer" | "autosave_code"
): { allowed: boolean; remaining: number; resetTimeMs?: number } {
  return checkInMemoryLimit(
    `${kind}:${userId}`,
    CODING_WINDOW_DURATION_MS,
    600
  );
}

export function checkCspReportRateLimit(ipHash: string): {
  allowed: boolean;
  remaining: number;
  resetTimeMs?: number;
} {
  return checkInMemoryLimit(`csp:${ipHash}`, CODING_WINDOW_DURATION_MS, 60);
}
