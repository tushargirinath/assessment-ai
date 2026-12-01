import { prisma } from "@/lib/db";

export function getDailyAiLimit(): number {
  const envVal = process.env.AI_REQUESTS_PER_DAY;
  if (envVal) {
    const parsed = parseInt(envVal, 10);
    if (!isNaN(parsed) && parsed > 0) return parsed;
  }
  return 40;
}

export function getCurrentUtcDateStr(): string {
  return new Date().toISOString().slice(0, 10);
}

export class DailyAiQuotaExceededError extends Error {
  statusCode: number;
  constructor() {
    super(
      "The daily free AI quota is used up. It resets at 5:30 AM IST. Library-only assessments still work."
    );
    this.name = "DailyAiQuotaExceededError";
    this.statusCode = 402;
  }
}

export async function checkDailyAiQuota(): Promise<{
  requestsToday: number;
  dailyLimit: number;
}> {
  const dateUtc = getCurrentUtcDateStr();
  const dailyLimit = getDailyAiLimit();

  const row = await prisma.aiDailyQuota.findUnique({
    where: { dateUtc },
    select: { count: true },
  });

  const requestsToday = row?.count ?? 0;
  if (requestsToday >= dailyLimit) {
    throw new DailyAiQuotaExceededError();
  }

  return { requestsToday, dailyLimit };
}

export async function incrementDailyAiQuota(requestsMade: number): Promise<void> {
  if (!Number.isFinite(requestsMade) || requestsMade <= 0) return;

  const dateUtc = getCurrentUtcDateStr();
  const now = new Date();
  const delta = Math.floor(requestsMade);

  await prisma.aiDailyQuota.upsert({
    where: { dateUtc },
    create: {
      dateUtc,
      count: delta,
      updatedAt: now,
    },
    update: {
      count: { increment: delta },
      updatedAt: now,
    },
  });
}

export async function getDailyAiQuotaStatus() {
  const dateUtc = getCurrentUtcDateStr();
  const dailyLimit = getDailyAiLimit();

  const row = await prisma.aiDailyQuota.findUnique({
    where: { dateUtc },
    select: { count: true },
  });

  const requestsToday = row?.count ?? 0;

  return {
    freeTierMode: true,
    requestsToday,
    dailyLimit,
    requestsThisMinute: 0,
    minuteLimit: 15,
    resetAt: "00:00 UTC (5:30 AM IST)",
  };
}
