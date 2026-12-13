import type { Prisma, PrismaClient } from "@prisma/client";
type AnyDb = PrismaClient | Prisma.TransactionClient;
import { prisma } from "@/lib/db";
import { AdminApiError } from "@/lib/admin/api";
import { checkAdminAiRateLimit } from "@/lib/rate-limit";

export function getAdminAiDailyLimit(): number {
  const envVal = process.env.ADMIN_AI_REQUESTS_PER_DAY;
  if (envVal) {
    const parsed = parseInt(envVal, 10);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  return 30;
}

export function getAdminAiUtcDateStr(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Atomically reserves `needed` requests against the admin's daily budget.
 * Never touches the candidate `ai_daily_quota` table.
 * Returns the dateUtc string used for reconciliation.
 */
export async function reserveAdminAiUsage(
  adminUserId: string,
  needed: number = 1,
  db: PrismaClient = prisma
): Promise<{ dateUtc: string; dailyLimit: number }> {
  const limit = getAdminAiDailyLimit();
  const dateUtc = getAdminAiUtcDateStr();

  if (needed <= 0 || needed > limit) {
    throw new AdminApiError(
      `Your daily admin AI limit (${limit} requests/day) has been reached. It resets at 00:00 UTC.`,
      429
    );
  }

  const affected = await db.$executeRaw`
    INSERT INTO public.admin_ai_daily_usage (date_utc, admin_user_id, requests, updated_at)
    VALUES (${dateUtc}::date, ${adminUserId}, ${needed}, NOW())
    ON CONFLICT (date_utc, admin_user_id)
    DO UPDATE SET
      requests = public.admin_ai_daily_usage.requests + ${needed},
      updated_at = NOW()
    WHERE public.admin_ai_daily_usage.requests + ${needed} <= ${limit}
  `;

  if (affected === 0) {
    throw new AdminApiError(
      `Your daily admin AI limit (${limit} requests/day) has been reached. It resets at 00:00 UTC.`,
      429
    );
  }

  return { dateUtc, dailyLimit: limit };
}

/**
 * Reconciles the reserved requests with the exact `llmRequestsMade` reported
 * by ai-service (refunding if fewer were made, or adding if retries occurred).
 */
export async function reconcileAdminAiUsage(
  adminUserId: string,
  dateUtc: string,
  reserved: number,
  actualMade: number,
  db: PrismaClient = prisma
): Promise<void> {
  const safeActual = Math.max(0, Math.floor(actualMade));
  const diff = safeActual - reserved;
  if (diff === 0) return;

  await db.$executeRaw`
    UPDATE public.admin_ai_daily_usage
    SET
      requests = GREATEST(0, requests + ${diff}),
      updated_at = NOW()
    WHERE date_utc = ${dateUtc}::date
      AND admin_user_id = ${adminUserId}
  `;
}

export async function enforceAdminAiBudgetAndRateLimit(
  adminUserId: string,
  needed: number = 1,
  db: PrismaClient = prisma
): Promise<{ dateUtc: string; dailyLimit: number }> {
  const rl = await checkAdminAiRateLimit(adminUserId);
  if (!rl.allowed) {
    throw new AdminApiError(
      "You have reached the admin AI rate limit (10 requests per 10 minutes). Please wait a few minutes and try again.",
      429
    );
  }
  return reserveAdminAiUsage(adminUserId, needed, db);
}

export async function getAdminAiBudgetStatus(
  adminUserId: string,
  db: PrismaClient = prisma
): Promise<{
  usedToday: number;
  dailyLimit: number;
  remainingToday: number;
  rateLimitPer10Min: number;
  resetAt: string;
}> {
  const dailyLimit = getAdminAiDailyLimit();
  const dateUtc = getAdminAiUtcDateStr();

  const row = await db.admin_ai_daily_usage.findUnique({
    where: {
      date_utc_admin_user_id: {
        date_utc: new Date(`${dateUtc}T00:00:00.000Z`),
        admin_user_id: adminUserId,
      },
    },
    select: { requests: true },
  });

  const usedToday = row?.requests ?? 0;
  return {
    usedToday,
    dailyLimit,
    remainingToday: Math.max(0, dailyLimit - usedToday),
    rateLimitPer10Min: 10,
    resetAt: "00:00 UTC (5:30 AM IST)",
  };
}

export function getAdminCodeRunDailyLimit(): number {
  const envVal = process.env.ADMIN_CODE_RUNS_PER_DAY;
  if (envVal) {
    const parsed = parseInt(envVal, 10);
    if (!Number.isNaN(parsed) && parsed > 0) return parsed;
  }
  return 50;
}

export async function reserveAdminCodeRun(
  needed: number = 1,
  db: AnyDb = prisma
): Promise<{ dateUtc: string; dailyLimit: number }> {
  const limit = getAdminCodeRunDailyLimit();
  const dateUtc = getAdminAiUtcDateStr();

  if (needed <= 0 || needed > limit) {
    throw new AdminApiError(
      `Global daily admin code runner limit (${limit} runs/day) has been reached. It resets at 00:00 UTC.`,
      429
    );
  }

  const affected = await db.$executeRaw`
    INSERT INTO public.admin_code_daily_usage (date_utc, runs, updated_at)
    VALUES (${dateUtc}::date, ${needed}, NOW())
    ON CONFLICT (date_utc)
    DO UPDATE SET
      runs = public.admin_code_daily_usage.runs + ${needed},
      updated_at = NOW()
    WHERE public.admin_code_daily_usage.runs + ${needed} <= ${limit}
  `;

  if (affected === 0) {
    throw new AdminApiError(
      `Global daily admin code runner limit (${limit} runs/day) has been reached. It resets at 00:00 UTC.`,
      429
    );
  }

  return { dateUtc, dailyLimit: limit };
}

export async function reconcileAdminCodeRun(
  dateUtc: string,
  reserved: number,
  actualMade: number,
  db: AnyDb = prisma
): Promise<void> {
  const diff = Math.max(0, Math.floor(actualMade)) - reserved;
  if (diff === 0) return;

  await db.$executeRaw`
    UPDATE public.admin_code_daily_usage
    SET
      runs = GREATEST(0, runs + ${diff}),
      updated_at = NOW()
    WHERE date_utc = ${dateUtc}::date
  `;
}

export async function getAdminCodeRunBudgetStatus(
  db: AnyDb = prisma
): Promise<{
  usedToday: number;
  dailyLimit: number;
  remainingToday: number;
  resetAt: string;
}> {
  const dailyLimit = getAdminCodeRunDailyLimit();
  const dateUtc = getAdminAiUtcDateStr();

  const row = await db.admin_code_daily_usage.findUnique({
    where: {
      date_utc: new Date(`${dateUtc}T00:00:00.000Z`),
    },
    select: { runs: true },
  });

  const usedToday = row?.runs ?? 0;
  return {
    usedToday,
    dailyLimit,
    remainingToday: Math.max(0, dailyLimit - usedToday),
    resetAt: "00:00 UTC (5:30 AM IST)",
  };
}
