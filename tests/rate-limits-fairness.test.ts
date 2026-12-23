import { describe, it, expect, vi, beforeEach } from "vitest";

type RateEvent = { id: string; userId: string; kind: string; createdAt: Date };
const events: RateEvent[] = [];

vi.mock("@/lib/db", () => ({
  prisma: {
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        userRateLimit: {
          deleteMany: vi.fn(async ({ where }: { where: { createdAt: { lt: Date } } }) => {
            const cutoff = where.createdAt.lt.getTime();
            for (let i = events.length - 1; i >= 0; i--) {
              if (events[i].createdAt.getTime() < cutoff) events.splice(i, 1);
            }
            return { count: 0 };
          }),
          findMany: vi.fn(
            async ({
              where,
            }: {
              where: { userId?: string; kind: string; createdAt: { gte: Date } };
            }) => {
              const gte = where.createdAt.gte.getTime();
              return events
                .filter(
                  (e) =>
                    (!where.userId || e.userId === where.userId) &&
                    e.kind === where.kind &&
                    e.createdAt.getTime() >= gte
                )
                .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
            }
          ),
          count: vi.fn(
            async ({
              where,
            }: {
              where: { userId?: string; kind: string; createdAt: { gte: Date } };
            }) => {
              const gte = where.createdAt.gte.getTime();
              return events.filter(
                (e) =>
                  (!where.userId || e.userId === where.userId) &&
                  e.kind === where.kind &&
                  e.createdAt.getTime() >= gte
              ).length;
            }
          ),
          create: vi.fn(async ({ data }: { data: RateEvent }) => {
            events.push(data);
            return data;
          }),
        },
      })
    ),
    userRateLimit: {
      count: vi.fn(async ({ where }: { where: { kind: string; createdAt: { gte: Date } } }) => {
        const gte = where.createdAt.gte.getTime();
        return events.filter(
          (e) => e.kind === where.kind && e.createdAt.getTime() >= gte
        ).length;
      }),
    },
  },
}));

import {
  checkAdminCodeRunRateLimits,
  checkUserAiRateLimit,
  checkUserCodingExecutionRateLimit,
  getCandidateCodeRunsQuotaStatus,
} from "@/lib/rate-limit";

describe("Prompt 12B1b: AI Fairness & Code-Run Daily Caps", () => {
  beforeEach(() => {
    events.length = 0;
  });

  it("caps each candidate at CANDIDATE_AI_REQUESTS_PER_USER_PER_DAY (8) without affecting another user", async () => {
    for (let i = 0; i < 8; i++) {
      const res = await checkUserAiRateLimit("cand-A");
      expect(res.allowed).toBe(true);
    }

    const blockedA = await checkUserAiRateLimit("cand-A");
    expect(blockedA.allowed).toBe(false);
    expect(blockedA.message).toMatch(/daily AI request limit/i);

    // User B still has full share
    const allowedB = await checkUserAiRateLimit("cand-B");
    expect(allowedB.allowed).toBe(true);
  });

  it("enforces per-user (150/d) and global (400/d) candidate code-run caps while keeping admin code runs working", async () => {
    const prevGlobal = process.env.CANDIDATE_CODE_RUNS_PER_DAY;
    const prevUser = process.env.CANDIDATE_CODE_RUNS_PER_USER_PER_DAY;
    const prevShort = process.env.CODING_RATE_LIMIT_PER_10_MIN;
    process.env.CANDIDATE_CODE_RUNS_PER_DAY = "5";
    process.env.CANDIDATE_CODE_RUNS_PER_USER_PER_DAY = "4";
    process.env.CODING_RATE_LIMIT_PER_10_MIN = "30";

    // User 1 uses 4 runs -> hits per-user daily cap (4)
    for (let i = 0; i < 4; i++) {
      expect((await checkUserCodingExecutionRateLimit("cand-1")).allowed).toBe(true);
    }
    const u1Blocked = await checkUserCodingExecutionRateLimit("cand-1");
    expect(u1Blocked.allowed).toBe(false);
    expect(u1Blocked.message).toMatch(/daily code execution limit/i);

    // User 2 uses 1 run -> total global is now 5, next run hits global cap
    expect((await checkUserCodingExecutionRateLimit("cand-2")).allowed).toBe(true);
    const globalBlocked = await checkUserCodingExecutionRateLimit("cand-2");
    expect(globalBlocked.allowed).toBe(false);
    expect(globalBlocked.message).toMatch(/very busy right now/i);

    const status = await getCandidateCodeRunsQuotaStatus();
    expect(status.used24h).toBe(5);
    expect(status.remaining24h).toBe(0);

    // Admin code runs remain completely unaffected
    const adminRes = await checkAdminCodeRunRateLimits("admin-1");
    expect(adminRes.allowed).toBe(true);

    if (prevGlobal === undefined) delete process.env.CANDIDATE_CODE_RUNS_PER_DAY;
    else process.env.CANDIDATE_CODE_RUNS_PER_DAY = prevGlobal;
    if (prevUser === undefined) delete process.env.CANDIDATE_CODE_RUNS_PER_USER_PER_DAY;
    else process.env.CANDIDATE_CODE_RUNS_PER_USER_PER_DAY = prevUser;
    if (prevShort === undefined) delete process.env.CODING_RATE_LIMIT_PER_10_MIN;
    else process.env.CODING_RATE_LIMIT_PER_10_MIN = prevShort;
  });
});
