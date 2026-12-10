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
