import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));

const mockRevalidateCatalog = vi.fn();
vi.mock("@/lib/catalog/cache", () => ({
  CATALOG_CACHE_TAGS: {
    categories: "catalog:categories",
    areas: "catalog:areas",
    jobTitles: "catalog:job-titles",
    skills: "catalog:skills",
    jds: "catalog:jds",
    questions: "catalog:questions",
  },
  revalidateCatalog: () => mockRevalidateCatalog(),
}));

const mockExportRl = vi.fn(async () => ({ allowed: true, remaining: 9 }));
vi.mock("@/lib/rate-limit", () => ({
  checkAdminWriteRateLimit: vi.fn(async () => ({ allowed: true, remaining: 119 })),
  checkAdminCoverageExportRateLimit: () => mockExportRl(),
  getCandidateCodeRunsQuotaStatus: vi.fn(async () => ({
    used24h: 12,
    dailyLimit: 400,
    remaining24h: 388,
  })),
}));

const mockGetAdminAiBudgetStatus = vi.fn();
vi.mock("@/lib/admin/aiBudget", () => ({
  getAdminAiBudgetStatus: (uid: string) => mockGetAdminAiBudgetStatus(uid),
}));

vi.mock("@/lib/ai-quota", () => ({
  getDailyAiQuotaStatus: vi.fn(async () => ({ requestsToday: 5, dailyLimit: 40 })),
}));

const mockGetCurrentUser = vi.fn();
vi.mock("@/lib/auth", () => ({
  getCurrentUser: () => mockGetCurrentUser(),
}));

const mockPrismaAdminsFindFirst = vi.fn();
vi.mock("@/lib/db", () => ({
  prisma: {
    admins: { findFirst: (...args: unknown[]) => mockPrismaAdminsFindFirst(...args) },
    question: { count: vi.fn(async () => 0) },
    $queryRaw: vi.fn(async () => []),
  },
}));

import {
  computeCoverageState,
  estimateLibrarySharePct,
  getCoverageThresholds,
  lowerCoverageState,
} from "@/lib/admin/coverage/definitions";
import {
  exportCoverageGapsCsv,
  getAiDependency,
  getCoverageOverview,
  publishRolePackage,
} from "@/lib/admin/services/coverage";
import { POST as publishPackagePost } from "@/app/api/admin/coverage/roles/[id]/publish-package/route";

const FULL_ADMIN = {
  userId: "user-full-1",
  email: "full@example.com",
  name: "Full Admin",
  role: "ADMIN_FULL" as const,
};

const ADD_ONLY_ADMIN = {
  userId: "user-add-1",
  email: "add@example.com",
  name: "Add Only",
  role: "ADMIN_ADD_ONLY" as const,
};

describe("Admin Prompt 11: Coverage Definitions & Thresholds", () => {
  it("computes READY, USABLE, NOT_READY for MCQ and CODING roles (lower of MCQ & Coding)", () => {
    // Non-coding: READY at >=5 E/H and >=8 M
    expect(
      computeCoverageState({
        flow: "BASIC_SKILLS_MCQ",
        relevantMcq: { easy: 5, medium: 8, hard: 5, total: 18 },
      }).state
    ).toBe("READY");

    // Non-coding: USABLE at total >= 15 and medium >= 8, even if hard < 5
    expect(
      computeCoverageState({
        flow: "BASIC_SKILLS_MCQ",
        relevantMcq: { easy: 5, medium: 8, hard: 2, total: 15 },
      }).state
    ).toBe("USABLE");

    // Non-coding: NOT_READY if medium < 8 even when total >= 15
    expect(
      computeCoverageState({
        flow: "BASIC_SKILLS_MCQ",
        relevantMcq: { easy: 8, medium: 7, hard: 5, total: 20 },
      }).state
    ).toBe("NOT_READY");

    // CODING role with strong coding (3/3/3) but weak MCQ (1/2/1) -> NOT_READY (lower of the two)
    const strongCodingWeakMcq = computeCoverageState({
      flow: "CODING",
      relevantMcq: { easy: 1, medium: 2, hard: 1, total: 4 },
      relevantCoding: { easy: 3, medium: 3, hard: 3, total: 9 },
    });
    expect(strongCodingWeakMcq.codingState).toBe("READY");
    expect(strongCodingWeakMcq.mcqState).toBe("NOT_READY");
    expect(strongCodingWeakMcq.state).toBe("NOT_READY");

    // Python-only role with Hard coding = 2 (E=3, M=3, H=2, total=8) -> Coding is USABLE, not READY
    const pythonHard2 = computeCoverageState({
      flow: "CODING",
      relevantMcq: { easy: 6, medium: 9, hard: 5, total: 20 },
      relevantCoding: { easy: 3, medium: 3, hard: 2, total: 8 },
    });
    expect(pythonHard2.mcqState).toBe("READY");
    expect(pythonHard2.codingState).toBe("USABLE");
    expect(pythonHard2.state).toBe("USABLE");

    // Overall state is always the lower of MCQ and Coding
    expect(lowerCoverageState("READY", "USABLE")).toBe("USABLE");
    expect(lowerCoverageState("USABLE", "NOT_READY")).toBe("NOT_READY");
    expect(lowerCoverageState("READY", "READY")).toBe("READY");

    const bothReady = computeCoverageState({
      flow: "CODING",
      relevantMcq: { easy: 5, medium: 8, hard: 5, total: 18 },
      relevantCoding: { easy: 3, medium: 3, hard: 3, total: 9 },
    });
    expect(bothReady.state).toBe("READY");
  });

  it("estimates library share percentage for N=10 and N=20", () => {
    expect(estimateLibrarySharePct(0, 10)).toBe(0);
    expect(estimateLibrarySharePct(5, 10)).toBe(50);
    expect(estimateLibrarySharePct(15, 10)).toBe(100);
    expect(estimateLibrarySharePct(5, 20)).toBe(25);
  });

  it("reads thresholds from environment variables", () => {
    const prevCoding = process.env.COVERAGE_MIN_CODING;
    const prevMed = process.env.COVERAGE_MIN_MEDIUM;
    process.env.COVERAGE_MIN_CODING = "7";
    process.env.COVERAGE_MIN_MEDIUM = "9";
    const t = getCoverageThresholds();
    expect(t.minCoding).toBe(7);
    expect(t.minMedium).toBe(9);
    if (prevCoding === undefined) delete process.env.COVERAGE_MIN_CODING;
    else process.env.COVERAGE_MIN_CODING = prevCoding;
    if (prevMed === undefined) delete process.env.COVERAGE_MIN_MEDIUM;
    else process.env.COVERAGE_MIN_MEDIUM = prevMed;
  });
});

describe("Admin Prompt 11: Privacy, Caching, Export & Publish Package", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps per-admin AI remaining uncached and isolated between admins", async () => {
    const fakeDb = {
      $queryRaw: vi.fn(async () => []),
      question: { count: vi.fn(async () => 4) },
    };
    mockGetAdminAiBudgetStatus
      .mockResolvedValueOnce({ remainingToday: 29, dailyLimit: 30 })
      .mockResolvedValueOnce({ remainingToday: 3, dailyLimit: 30 });

    const ovA = await getCoverageOverview(FULL_ADMIN, fakeDb as never);
    const ovB = await getCoverageOverview(ADD_ONLY_ADMIN, fakeDb as never);
    expect(ovA.adminAiRemaining).toBe(29);
    expect(ovB.adminAiRemaining).toBe(3);
  });

  it("hides AI dependency rows with < 5 assessments or < 5 distinct users", async () => {
    const fakeDb = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([{ ai_cnt: BigInt(10), lib_cnt: BigInt(10), assessments_cnt: BigInt(6) }])
        .mockResolvedValueOnce([
          {
            id: "job-small-users",
            name: "Small Users Role",
            assessments_cnt: BigInt(8),
            distinct_users_cnt: BigInt(2),
            ai_cnt: BigInt(8),
            lib_cnt: BigInt(0),
          },
          {
            id: "job-ok",
            name: "Public Role",
            assessments_cnt: BigInt(6),
            distinct_users_cnt: BigInt(5),
            ai_cnt: BigInt(4),
            lib_cnt: BigInt(2),
          },
        ])
        .mockResolvedValueOnce([]),
    };

    const res = await getAiDependency(FULL_ADMIN, 30, fakeDb as never);
    expect(res.topRoles[0].hiddenForPrivacy).toBe(true);
    expect(res.topRoles[0].privacyReason).toBe("fewer than 5 assessments");
    expect(res.topRoles[0].aiCount).toBeNull();
    expect(res.topRoles[1].hiddenForPrivacy).toBe(false);
    expect(res.topRoles[1].aiCount).toBe(4);
  });

  it("neutralizes gap CSV, writes EXPORT audit row, and enforces 10/hr limit", async () => {
    const txAudit = vi.fn(async (_args: { data: Record<string, unknown> }) => ({}));
    const fakeDb = {
      $queryRaw: vi.fn(async () => [
        {
          id: "area-1",
          name: "=CMD()",
          slug: "cmd",
          category_name: "General",
          publish_status: "LIVE",
          active: true,
          easy: BigInt(2),
          medium: BigInt(5),
          hard: BigInt(2),
        },
      ]),
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({ admin_audit_log: { create: txAudit } })
      ),
    };

    const out = await exportCoverageGapsCsv(ADD_ONLY_ADMIN, "areas", {}, fakeDb as never);
    expect(out.csv).toContain("'=CMD()");
    expect(txAudit).toHaveBeenCalledTimes(1);
    expect(txAudit.mock.calls[0][0].data).toMatchObject({
      action: "EXPORT",
      entity_type: "COVERAGE_REPORT",
    });

    mockExportRl.mockResolvedValueOnce({ allowed: false, remaining: 0 });
    await expect(
      exportCoverageGapsCsv(ADD_ONLY_ADMIN, "areas", {}, fakeDb as never)
    ).rejects.toThrow(/rate limit/i);
  });

  it("blocks ADMIN_ADD_ONLY from publish-package with 403", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: ADD_ONLY_ADMIN.userId, email: ADD_ONLY_ADMIN.email });
    mockPrismaAdminsFindFirst.mockResolvedValue({
      user_id: ADD_ONLY_ADMIN.userId,
      email: ADD_ONLY_ADMIN.email,
      name: ADD_ONLY_ADMIN.name,
      role: "ADMIN_ADD_ONLY",
    });
    const req = new NextRequest("http://localhost:3000/api/admin/coverage/roles/job-1/publish-package", {
      method: "POST",
      headers: {
        host: "localhost:3000",
        "content-type": "application/json",
        origin: "http://localhost:3000",
      },
      body: JSON.stringify({ expectedUpdatedAt: null, confirmName: "Role" }),
    });
    const res = await publishPackagePost(req, { params: Promise.resolve({ id: "job-1" }) });
    expect(res.status).toBe(403);
  });

  it("enforces publishRolePackage guards (archived/DRAFT parent, stale updatedAt, confirmName, 422 NOT_READY, force, and atomic audit)", async () => {
    const makeTxDb = (opts: {
      roleUpdatedAt?: Date | null;
      areaLive?: boolean;
      postEasy?: number;
      postMedium?: number;
      failAudit?: boolean;
    }) => {
      const skillUpdate = vi.fn(async () => ({}));
      const roleUpdate = vi.fn(async () => ({}));
      const auditCreate = vi.fn(async () => {
        if (opts.failAudit) throw new Error("FORCED_AUDIT_FAIL");
        return {};
      });
      return {
        skillUpdate,
        roleUpdate,
        auditCreate,
        db: {
          $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
            fn({
              $queryRaw: vi
                .fn()
                .mockResolvedValueOnce([
                  {
                    id: "job-1",
                    name: "Test Role",
                    assessment_flow: "BASIC_SKILLS_MCQ",
                    publish_status: "DRAFT",
                    active: true,
                    updated_at: opts.roleUpdatedAt ?? null,
                    area_id: "area-1",
                  },
                ])
                .mockResolvedValueOnce([
                  {
                    easy: BigInt(opts.postEasy ?? 10),
                    medium: BigInt(opts.postMedium ?? 10),
                    hard: BigInt(10),
                    coding_easy: BigInt(0),
                    coding_medium: BigInt(0),
                    coding_hard: BigInt(0),
                  },
                ]),
              areaOfInterest: {
                findUnique: vi.fn(async () => ({
                  id: "area-1",
                  name: "Area",
                  publish_status: opts.areaLive === false ? "DRAFT" : "LIVE",
                  active: true,
                  category: { id: "cat-1", name: "Cat", publish_status: "LIVE", active: true },
                })),
              },
              jobTitleSkill: {
                findMany: vi.fn(async () => [
                  {
                    skill: {
                      id: "sk-draft",
                      name: "Draft Skill",
                      publish_status: "DRAFT",
                      active: true,
                      updated_at: null,
                    },
                  },
                  {
                    skill: {
                      id: "sk-archived",
                      name: "Archived Skill",
                      publish_status: "DRAFT",
                      active: false,
                      updated_at: null,
                    },
                  },
                ]),
              },
              skill: { update: skillUpdate },
              jobTitle: { update: roleUpdate },
              admin_audit_log: { create: auditCreate },
            })
          ),
        },
      };
    };

    // Stale updatedAt -> 409
    await expect(
      publishRolePackage(
        FULL_ADMIN,
        "job-1",
        { expectedUpdatedAt: "2020-01-01T00:00:00.000Z", confirmName: "Test Role" },
        makeTxDb({ roleUpdatedAt: null }).db as never
      )
    ).rejects.toThrow(/modified by another admin/i);

    // Wrong confirmName -> 400
    await expect(
      publishRolePackage(
        FULL_ADMIN,
        "job-1",
        { expectedUpdatedAt: null, confirmName: "Wrong" },
        makeTxDb({}).db as never
      )
    ).rejects.toThrow(/does not match/i);

    // DRAFT parent area -> 400
    await expect(
      publishRolePackage(
        FULL_ADMIN,
        "job-1",
        { expectedUpdatedAt: null, confirmName: "Test Role" },
        makeTxDb({ areaLive: false }).db as never
      )
    ).rejects.toThrow(/parent category and area first/i);

    // NOT_READY without force -> 422
    await expect(
      publishRolePackage(
        FULL_ADMIN,
        "job-1",
        { expectedUpdatedAt: null, confirmName: "Test Role" },
        makeTxDb({ postEasy: 2, postMedium: 2 }).db as never
      )
    ).rejects.toThrow(/NOT READY/i);

    // Forced publish requires PUBLISH ANYWAY, writes SKILL_PUBLISH + JOB_TITLE_PUBLISH + PUBLISH_PACKAGE, skips archived skill
    const good = makeTxDb({ postEasy: 2, postMedium: 2 });
    const res = await publishRolePackage(
      FULL_ADMIN,
      "job-1",
      {
        expectedUpdatedAt: null,
        confirmName: "Test Role",
        force: true,
        confirmForce: "PUBLISH ANYWAY",
      },
      good.db as never
    );
    expect(res.forced).toBe(true);
    expect(res.publishedSkillIds).toEqual(["sk-draft"]);
    expect(good.skillUpdate).toHaveBeenCalledTimes(1);
    expect(good.roleUpdate).toHaveBeenCalledTimes(1);
    expect(good.auditCreate).toHaveBeenCalledTimes(3);
    expect(mockRevalidateCatalog).toHaveBeenCalledTimes(1);
  });
});
