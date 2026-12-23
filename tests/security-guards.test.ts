import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

function walkFiles(dir: string, exts: string[]): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".next") continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, exts));
    else if (exts.some((e) => entry.name.endsWith(e))) out.push(full.replaceAll("\\", "/"));
  }
  return out.sort();
}

describe("Security Guards: Route Matrix, Forbidden Sinks, Env & Audit", () => {
  it("matches every page, layout, and route in app/ against docs/route-matrix.json", () => {
    const matrix: Array<{ path: string; authLevel: string; enforcement: string }> =
      JSON.parse(fs.readFileSync("docs/route-matrix.json", "utf8"));
    const matrixMap = new Map(matrix.map((m) => [m.path, m]));

    const appFiles = walkFiles("app", ["route.ts", "page.tsx", "layout.tsx"]);
    expect(appFiles.length).toBeGreaterThan(100);

    for (const f of appFiles) {
      const entry = matrixMap.get(f);
      expect(entry, `Missing route-matrix.json entry for ${f}`).toBeDefined();
      if (entry && entry.enforcement !== "PUBLIC") {
        const content = fs.readFileSync(f, "utf8");
        expect(
          content.includes(entry.enforcement),
          `${f} must reference enforcement symbol "${entry.enforcement}"`
        ).toBe(true);
      }
    }
    expect(matrix.length).toBe(appFiles.length);
  });

  it("forbids $queryRawUnsafe, $executeRawUnsafe, dangerouslySetInnerHTML, eval, new Function, document.write in app/lib/components", () => {
    const forbidden = [
      /\$queryRawUnsafe\s*\(/,
      /\$executeRawUnsafe\s*\(/,
      /dangerouslySetInnerHTML/,
      /\beval\s*\(/,
      /new\s+Function\s*\(/,
      /document\.write\s*\(/,
    ];
    const files = [
      ...walkFiles("app", [".ts", ".tsx"]),
      ...walkFiles("lib", [".ts", ".tsx"]),
      ...walkFiles("components", [".ts", ".tsx"]),
    ];
    for (const f of files) {
      const content = fs.readFileSync(f, "utf8");
      for (const re of forbidden) {
        expect(
          re.test(content),
          `Forbidden pattern ${re} found in ${f}`
        ).toBe(false);
      }
    }

    // scripts/ allowlist for $queryRawUnsafe (static EXPLAIN / table counts only, no user input)
    const allowedUnsafeInScripts = new Set([
      "scripts/verify-admin-management.ts",
      "scripts/verify-admin-schema.ts",
    ]);
    for (const f of walkFiles("scripts", [".ts", ".tsx"])) {
      const content = fs.readFileSync(f, "utf8");
      if (/\$queryRawUnsafe|\$executeRawUnsafe/.test(content)) {
        expect(
          allowedUnsafeInScripts.has(f),
          `Unexpected rawUnsafe in ${f}`
        ).toBe(true);
      }
    }
  });

  it("forbids returning raw err.message or stack traces in API route JSON responses", () => {
    const routes = walkFiles("app/api", ["route.ts"]);
    const leakRe = /NextResponse\.json\([^)]*(?:\berr\??\.message\b|\berror\??\.message\b|\berr\??\.stack\b|\berror\??\.stack\b)/s;
    for (const f of routes) {
      const content = fs.readFileSync(f, "utf8");
      expect(
        leakRe.test(content),
        `Route ${f} may leak raw error.message or stack in NextResponse.json`
      ).toBe(false);
    }
  });

  it("documents every process.env variable in .env.example with [SECRET] or [PUBLIC] and keeps NEXT_PUBLIC_ non-secret", () => {
    const envExample = fs.readFileSync(".env.example", "utf8");
    const files = [
      ...walkFiles("app", [".ts", ".tsx"]),
      ...walkFiles("lib", [".ts", ".tsx"]),
      ...walkFiles("components", [".ts", ".tsx"]),
    ];
    const usedVars = new Set<string>();
    for (const f of files) {
      const content = fs.readFileSync(f, "utf8");
      const matches = content.matchAll(/process\.env\.([A-Z0-9_]+)/g);
      for (const m of matches) {
        if (m[1] !== "NODE_ENV") usedVars.add(m[1]);
      }
    }

    for (const v of usedVars) {
      const re = new RegExp(`#\\s*\\[(SECRET|PUBLIC)\\][^\\n]*\\n(?:#\\s*\\[PUBLIC\\]\\s*)?${v}=`);
      expect(
        re.test(envExample),
        `Env var ${v} must appear in .env.example with a [SECRET] or [PUBLIC] tag`
      ).toBe(true);

      if (v.startsWith("NEXT_PUBLIC_") && v !== "NEXT_PUBLIC_SUPABASE_ANON_KEY") {
        expect(/SECRET|PASSWORD|TOKEN|DATABASE_URL|SERVICE_ROLE/i.test(v)).toBe(false);
      }
    }
  });

  it("ensures every admin service performing Prisma writes also calls writeAudit", () => {
    const serviceFiles = walkFiles("lib/admin/services", [".ts"]);
    const writeRe = /\.\s*(?:create|update|delete|upsert|createMany|updateMany|deleteMany)\s*\(|\$executeRaw/;
    const allowlist = new Map<string, string>([
      ["lib/admin/services/audit.ts", "Read-only audit resolver (no writes)"],
    ]);

    for (const f of serviceFiles) {
      if (allowlist.has(f)) continue;
      const content = fs.readFileSync(f, "utf8");
      if (writeRe.test(content)) {
        expect(
          content.includes("writeAudit"),
          `Admin service ${f} performs DB writes without calling writeAudit`
        ).toBe(true);
      }
    }
  });

  it("ensures every route calling aiClient or AI_SERVICE_URL enforces auth and rate limiting", () => {
    const routes = walkFiles("app/api", ["route.ts"]);
    for (const f of routes) {
      const content = fs.readFileSync(f, "utf8");
      if (
        content.includes("@/lib/ai-client") ||
        content.includes("getAiServiceUrl")
      ) {
        const hasAuth =
          content.includes("getCurrentUser") || content.includes("adminRoute");
        const hasLimiter =
          content.includes("RateLimit") ||
          content.includes("adminRoute") ||
          content.includes("aiBudget");
        expect(hasAuth, `AI-calling route ${f} must enforce auth`).toBe(true);
        expect(hasLimiter, `AI-calling route ${f} must enforce rate limiting`).toBe(true);
      }
    }
  });

  it("keeps .github/workflows/ci.yml free of secrets, database URLs, verify scripts, and staging runs", () => {
    const ci = fs.readFileSync(".github/workflows/ci.yml", "utf8");
    expect(ci).toContain("contents: read");
    expect(ci).not.toContain("pull_request_target");
    expect(ci).not.toMatch(/\$\{\{\s*secrets\./i);
    expect(ci).not.toContain("verify-");
    expect(ci).not.toContain("e2e:staging");
    expect(ci).not.toContain("staging-");
    expect(ci).not.toContain("playwright.staging");
    expect(ci).not.toMatch(/supabase\.co:[0-9]+/);

    const stagingCfg = fs.readFileSync("playwright.staging.config.ts", "utf8");
    expect(stagingCfg).toContain("loadStagingEnv");
  });

  it("detects secret patterns without leaking values in scan-secrets", async () => {
    const { scanTextForSecrets } = await import("../scripts/scan-secrets");
    const fakeJwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdef123456";
    const fakePg = "postgresql://postgres:superSecretPass123@db.host.invalid:5432/postgres";
    const fakeSk = "sk-or-v1-1234567890abcdef1234567890abcdef";
    const fakeXai = "xai-1234567890abcdef123456";
    const fakePem = "-----BEGIN PRIVATE KEY-----";

    const hits = scanTextForSecrets(
      [fakeJwt, fakePg, fakeSk, fakeXai, fakePem].join("\n"),
      "synthetic"
    );
    expect(hits.length).toBe(5);
    for (const h of hits) {
      expect(h.preview).not.toContain("superSecretPass123");
      expect(h.preview).not.toContain("1234567890abcdef");
    }

    const clean = scanTextForSecrets(
      'DATABASE_URL="postgresql://postgres.[YOUR-PROJECT-REF]:[YOUR-PASSWORD]@host:5432/postgres"',
      ".env.example"
    );
    expect(clean.length).toBe(0);
  });
});

// Mocked behavioral tests for new Prompt 12A hardening routes
const mockGetUser = vi.fn();
vi.mock("@/lib/auth", () => ({
  getCurrentUser: () => mockGetUser(),
}));

const mockAssessmentsCount = vi.fn();
const mockFindMany = vi.fn(async () => [] as Array<{ id: string }>);
const mockDeleteMany = vi.fn(async () => ({ count: 0 }));
vi.mock("@/lib/db", () => ({
  prisma: {
    assessment: {
      count: (...args: [unknown]) => mockAssessmentsCount(...args),
      findMany: () => mockFindMany(),
      deleteMany: () => mockDeleteMany(),
      findUnique: vi.fn(),
    },
    assessmentSkill: { deleteMany: vi.fn(async () => ({ count: 0 })) },
    admin_import_jobs: {
      findMany: vi.fn(async () => []),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    userRateLimit: {
      findMany: vi.fn(async () => []),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
    aiDailyQuota: { findUnique: vi.fn(async () => ({ count: 3 })) },
    category: { findFirst: vi.fn(async () => ({ id: "cat-1" })) },
    areaOfInterest: {
      findFirst: vi.fn(async () => ({
        id: "area-1",
        categoryId: "cat-1",
        assessmentClassification: "ROLE_BASED",
      })),
    },
    jobTitle: {
      findFirst: vi.fn(async () => ({
        id: "job-1",
        areaOfInterestId: "area-1",
        assessmentFlow: "CODING",
      })),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        assessmentSkill: { deleteMany: vi.fn(async () => ({ count: 0 })) },
        assessment: { deleteMany: vi.fn(async () => ({ count: 1 })) },
      })
    ),
  },
}));

vi.mock("@/lib/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/rate-limit")>();
  return {
    ...actual,
    checkUserQuotaReadRateLimit: vi.fn(async () => ({ allowed: true, remaining: 119 })),
    checkUserCreateAssessmentRateLimit: vi.fn(async () => ({ allowed: true, remaining: 29 })),
  };
});

vi.mock("@/lib/catalog/coding-availability", () => ({
  isCandidateCodingRequiresLibrary: () => true,
  isRoleCodingAvailable: vi.fn(async () => false),
}));

import { GET as quotaGet } from "@/app/api/ai/quota/route";
import { POST as createAssessmentPost } from "@/app/api/assessments/route";
import { GET as cleanupCronGet } from "@/app/api/cron/cleanup/route";
import { POST as cspReportPost } from "@/app/api/csp-report/route";
import { checkAutosaveInMemoryRateLimit } from "@/lib/rate-limit";

describe("Security Hardening Behavior (Quota, Draft Cap, Coding Gate, Cron, CSP, Autosave)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("GET /api/ai/quota requires authentication and reads DB only", async () => {
    mockGetUser.mockResolvedValueOnce(null);
    const unauthRes = await quotaGet();
    expect(unauthRes.status).toBe(401);

    mockGetUser.mockResolvedValueOnce({ id: "u-1", email: "u1@example.com" });
    const authRes = await quotaGet();
    expect(authRes.status).toBe(200);
    const json = await authRes.json();
    expect(json.requestsToday).toBe(3);
  });

  it("POST /api/assessments enforces 20-draft CONFIGURING cap and rejects CODING when codingAvailable is false", async () => {
    mockGetUser.mockResolvedValue({ id: "u-1", email: "u1@example.com" });
    mockAssessmentsCount.mockResolvedValueOnce(20);

    const capReq = new NextRequest("http://localhost:3000/api/assessments", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    const capRes = await createAssessmentPost(capReq);
    expect(capRes.status).toBe(400);
    expect((await capRes.json()).error).toMatch(/20 draft/i);

    mockAssessmentsCount.mockResolvedValueOnce(0);
    const codingReq = new NextRequest("http://localhost:3000/api/assessments", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        categoryId: "cat-1",
        areaOfInterestId: "area-1",
        jobTitleId: "job-1",
        difficulty: "MEDIUM",
        experienceLevel: "MID",
        requestedCount: 2,
        mode: "CODING",
        previewEnabled: false,
        skillIds: [],
      }),
    });
    const codingRes = await createAssessmentPost(codingReq);
    expect(codingRes.status).toBe(400);
    expect((await codingRes.json()).error).toMatch(/not available yet/i);
  });

  it("GET /api/cron/cleanup enforces CRON_SECRET and batches deletions", async () => {
    const prev = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "cron-test-secret-123";

    const badReq = new NextRequest("http://localhost:3000/api/cron/cleanup", {
      headers: { authorization: "Bearer wrong" },
    });
    expect((await cleanupCronGet(badReq)).status).toBe(401);

    mockFindMany.mockResolvedValueOnce([{ id: "asmt-old-1" }]);
    const okReq = new NextRequest("http://localhost:3000/api/cron/cleanup", {
      headers: { authorization: "Bearer cron-test-secret-123" },
    });
    const okRes = await cleanupCronGet(okReq);
    expect(okRes.status).toBe(200);
    const body = await okRes.json();
    expect(body.deleted.assessments).toBe(1);

    if (prev === undefined) delete process.env.CRON_SECRET;
    else process.env.CRON_SECRET = prev;
  });

  it("normal full test (50 answers + 10 code autosaves) never hits autosave rate limit", () => {
    for (let i = 0; i < 50; i++) {
      expect(checkAutosaveInMemoryRateLimit("normal-user-1", "autosave_answer").allowed).toBe(true);
    }
    for (let i = 0; i < 10; i++) {
      expect(checkAutosaveInMemoryRateLimit("normal-user-1", "autosave_code").allowed).toBe(true);
    }
  });

  it("POST /api/csp-report always returns 204 and strips query strings", async () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => {});
    const req = new NextRequest("http://localhost:3000/api/csp-report", {
      method: "POST",
      headers: { "content-type": "application/csp-report" },
      body: JSON.stringify({
        "csp-report": {
          "violated-directive": "script-src",
          "blocked-uri": "https://evil.example/script.js?token=secret#frag",
        },
      }),
    });
    const res = await cspReportPost(req);
    expect(res.status).toBe(204);
    expect(spy).toHaveBeenCalledWith("[csp-report]", {
      directive: "script-src",
      blockedUri: "https://evil.example/script.js",
    });
    spy.mockRestore();
  });
});
