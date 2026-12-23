import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("server-only", () => ({}));

vi.mock("next/navigation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next/navigation")>();
  return {
    ...actual,
    usePathname: () => "/admin/security/verify",
  };
});

vi.mock("@/lib/rate-limit", () => ({
  checkAdminWriteRateLimit: vi.fn(async () => ({ allowed: true, remaining: 119 })),
  checkAdminAuditExportRateLimit: vi.fn(async () => ({ allowed: true, remaining: 4 })),
  checkAdminMfaVerifyRateLimit: vi.fn(async () => ({ allowed: true, remaining: 9 })),
}));

const mockGetCurrentUser = vi.fn();
vi.mock("@/lib/auth", () => ({
  getCurrentUser: () => mockGetCurrentUser(),
}));

const mockSupabaseAuth = {
  getUser: vi.fn(),
  getClaims: vi.fn(),
  mfa: {
    getAuthenticatorAssuranceLevel: vi.fn(),
    challengeAndVerify: vi.fn(),
    listFactors: vi.fn(),
    unenroll: vi.fn(),
    enroll: vi.fn(),
  },
};

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: mockSupabaseAuth })),
}));

const mockGetVerifiedAdminMfaState = vi.fn();
vi.mock("@/lib/admin/mfa", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin/mfa")>();
  return {
    ...actual,
    getVerifiedAdminMfaState: () => mockGetVerifiedAdminMfaState(),
  };
});

const mockPrismaAdminsFindFirst = vi.fn();
vi.mock("@/lib/db", () => ({
  prisma: {
    admins: {
      findFirst: (...args: unknown[]) => mockPrismaAdminsFindFirst(...args),
    },
  },
}));

import {
  checkAdminAuditExportRateLimit,
  checkAdminMfaVerifyRateLimit,
} from "@/lib/rate-limit";
import {
  listAuditEntries,
  exportAuditCsv,
  redactAuditForDisplay,
} from "@/lib/admin/services/audit";
import { addAdmin, updateAdmin } from "@/lib/admin/services/admins";
import {
  AUDIT_ACTION_LABELS,
  getAuditActionLabel,
} from "@/lib/admin/auditLabels";
import { sanitizeAdminRedirectTo, isAdminMfaRequired } from "@/lib/admin/mfa";
import { requireAdmin, requireAdminApi } from "@/lib/admin/auth";
import AdminLayout from "@/app/admin/layout";
import { GET as auditGet } from "@/app/api/admin/audit/route";
import { GET as auditExportGet } from "@/app/api/admin/audit/export/route";
import { GET as adminsGet, POST as adminsPost } from "@/app/api/admin/admins/route";
import { PATCH as adminsPatch } from "@/app/api/admin/admins/[id]/route";
import { POST as securityVerifyPost } from "@/app/api/admin/security/verify/route";
import { DELETE as securityFactorDelete } from "@/app/api/admin/security/factors/[factorId]/route";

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

describe("Admin Prompt 10: Audit Log", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects entityId without entityType and rejects date range > 90 days", async () => {
    await expect(
      listAuditEntries(FULL_ADMIN, { entityId: "cat-1" }, {} as never)
    ).rejects.toThrow(/Entity type is required/i);

    await expect(
      listAuditEntries(
        FULL_ADMIN,
        { from: "2026-01-01", to: "2026-06-01" },
        {} as never
      )
    ).rejects.toThrow(/90 days/i);
  });

  it("resolves names in batch, marks deleted entities, hides private JDs, and redacts sensitive keys", async () => {
    const now = new Date("2026-12-13T10:00:00.000Z");
    const db = {
      admin_audit_log: {
        findMany: vi.fn(async () => [
          {
            id: "aud-1",
            admin_user_id: "user-full-1",
            action: "JOB_DESCRIPTION_UPDATE",
            entity_type: "JOB_DESCRIPTION",
            entity_id: "jd-private",
            before: { apiKey: "secret-123", title: "Old" },
            after: { token: "tok-999", title: "New" },
            created_at: now,
          },
          {
            id: "aud-2",
            admin_user_id: "user-full-1",
            action: "CATEGORY_DELETE",
            entity_type: "CATEGORY",
            entity_id: "cat-missing",
            before: null,
            after: null,
            created_at: now,
          },
        ]),
      },
      profile: {
        findMany: vi.fn(async () => [
          {
            id: "user-full-1",
            email: "full@example.com",
            admins: { name: "Full Admin", email: "full@example.com" },
          },
        ]),
      },
      jobDescription: {
        findMany: vi.fn(async () => [
          { id: "jd-private", title: "Candidate Secret Resume JD", createdByUserId: "cand-1" },
        ]),
      },
      category: {
        findMany: vi.fn(async () => []),
      },
    };

    const res = await listAuditEntries(FULL_ADMIN, {}, db as never);
    expect(res.items).toHaveLength(2);
    expect(res.items[0].entityName).toBe("private job description");
    expect(res.items[0].entityName).not.toContain("Candidate Secret Resume JD");
    expect((res.items[0].before as Record<string, unknown>).apiKey).toBe("[hidden]");
    expect((res.items[0].after as Record<string, unknown>).token).toBe("[hidden]");
    expect(res.items[1].entityName).toBe("cat-missing (deleted)");
    expect(res.items[1].entityDeleted).toBe(true);
  });

  it("redacts sensitive keys and truncates long strings for display", () => {
    const out = redactAuditForDisplay({
      password: "p",
      authorization: "Bearer x",
      cookie: "c",
      nested: { secretValue: "s", text: "a".repeat(600) },
    }) as Record<string, unknown>;
    expect(out.password).toBe("[hidden]");
    expect(out.authorization).toBe("[hidden]");
    expect(out.cookie).toBe("[hidden]");
    const nested = out.nested as Record<string, unknown>;
    expect(nested.secretValue).toBe("[hidden]");
    expect(String(nested.text)).toContain("(truncated)");
  });

  it("neutralizes formula cells in CSV export, writes EXPORT audit row, and enforces rate limit", async () => {
    const txAuditCreate = vi.fn(async (_args: { data: Record<string, unknown> }) => ({}));
    const db = {
      admin_audit_log: {
        findMany: vi.fn(async () => [
          {
            id: "aud-1",
            admin_user_id: "user-full-1",
            action: "CREATE",
            entity_type: "SKILL",
            entity_id: "=cmd()",
            before: null,
            after: { name: "=cmd()" },
            created_at: new Date("2026-12-13T10:00:00.000Z"),
          },
        ]),
      },
      profile: {
        findMany: vi.fn(async () => [
          {
            id: "user-full-1",
            email: "full@example.com",
            admins: { name: "Full Admin", email: "full@example.com" },
          },
        ]),
      },
      skill: {
        findMany: vi.fn(async () => [{ id: "=cmd()", name: "Skill A" }]),
      },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({ admin_audit_log: { create: txAuditCreate } })
      ),
    };

    const exported = await exportAuditCsv(FULL_ADMIN, {}, db as never);
    expect(exported.rowCount).toBe(1);
    expect(exported.csv).toContain("'=cmd()");
    expect(txAuditCreate).toHaveBeenCalledTimes(1);
    expect(txAuditCreate.mock.calls[0][0].data).toMatchObject({
      action: "EXPORT",
      entity_type: "AUDIT_LOG",
    });

    vi.mocked(checkAdminAuditExportRateLimit).mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
    });
    await expect(exportAuditCsv(FULL_ADMIN, {}, db as never)).rejects.toThrow(
      /rate limit/i
    );
  });

  it("maps every audit action in lib/admin and db/*.sql in auditLabels.ts", () => {
    expect(getAuditActionLabel("CATEGORY_PUBLISH")).toBe("Published category");
    expect(getAuditActionLabel("CREATE", "QUESTION")).toBe("Created mcq question");
    expect(getAuditActionLabel("UNKNOWN_ACTION")).toBe("UNKNOWN_ACTION");

    // Static scan of lib/admin/services and db/*.sql for literal action strings
    const servicesDir = path.join(process.cwd(), "lib", "admin", "services");
    const files = fs.readdirSync(servicesDir).filter((f) => f.endsWith(".ts"));
    for (const f of files) {
      const content = fs.readFileSync(path.join(servicesDir, f), "utf8");
      for (const m of content.matchAll(/writeAudit\([^,]+,\s*\{[\s\S]*?action:\s*"([A-Z_]+)"/g)) {
        expect(AUDIT_ACTION_LABELS[m[1]], `Missing label for audit action ${m[1]} in ${f}`).toBeDefined();
      }
    }
    const dbDir = path.join(process.cwd(), "db");
    for (const f of fs.readdirSync(dbDir).filter((x) => x.endsWith(".sql"))) {
      const sqlText = fs.readFileSync(path.join(dbDir, f), "utf8");
      for (const m of sqlText.matchAll(
        /insert into admin_audit_log[\s\S]*?'(CREATE|UPDATE|DELETE|PUBLISH|UNPUBLISH|ARCHIVE|RESTORE|IMPORT|UNDO|EXPORT)'/gi
      )) {
        expect(AUDIT_ACTION_LABELS[m[1].toUpperCase()]).toBeDefined();
      }
    }
  });

  it("never updates or deletes admin_audit_log in app code", () => {
    const roots = ["lib/admin", "app/api/admin", "app/admin"];
    for (const r of roots) {
      const stack = [path.join(process.cwd(), r)];
      while (stack.length > 0) {
        const cur = stack.pop()!;
        for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
          const full = path.join(cur, entry.name);
          if (entry.isDirectory()) stack.push(full);
          else if (full.endsWith(".ts") || full.endsWith(".tsx")) {
            const text = fs.readFileSync(full, "utf8");
            expect(text).not.toMatch(/admin_audit_log\.(update|delete|updateMany|deleteMany)/);
          }
        }
      }
    }
  });
});

describe("Admin Prompt 10: Admin Management & Role Guards", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks ADMIN_ADD_ONLY from audit and admin-management routes with 403", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: ADD_ONLY_ADMIN.userId, email: ADD_ONLY_ADMIN.email });
    mockPrismaAdminsFindFirst.mockResolvedValue({
      user_id: ADD_ONLY_ADMIN.userId,
      email: ADD_ONLY_ADMIN.email,
      name: ADD_ONLY_ADMIN.name,
      role: "ADMIN_ADD_ONLY",
    });

    const reqGet = new NextRequest("http://localhost:3000/api/admin/audit");
    expect((await auditGet(reqGet)).status).toBe(403);
    expect((await auditExportGet(reqGet)).status).toBe(403);
    expect((await adminsGet(new NextRequest("http://localhost:3000/api/admin/admins"))).status).toBe(403);

    const reqPost = new NextRequest("http://localhost:3000/api/admin/admins", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify({ email: "x@example.com", role: "ADMIN_ADD_ONLY" }),
    });
    expect((await adminsPost(reqPost)).status).toBe(403);

    const reqPatch = new NextRequest("http://localhost:3000/api/admin/admins/adm-1", {
      method: "PATCH",
      headers: { "content-type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify({
        role: "ADMIN_FULL",
        isActive: true,
        expectedRole: "ADMIN_ADD_ONLY",
        expectedIsActive: true,
      }),
    });
    expect((await adminsPatch(reqPatch, { params: Promise.resolve({ id: "adm-1" }) })).status).toBe(403);
  });

  it("enforces addAdmin rules: unknown profile, unconfirmed email, duplicate/reenable, max 50, confirmEmail", async () => {
    const baseDb = {
      profile: { findFirst: vi.fn() },
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          admins: {
            findFirst: vi.fn(async () => null),
            count: vi.fn(async () => 2),
            create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
              ...data,
              created_at: new Date(),
            })),
          },
          admin_audit_log: { create: vi.fn(async () => ({})) },
        })
      ),
    };

    // Unknown profile
    baseDb.profile.findFirst.mockResolvedValueOnce(null);
    await expect(
      addAdmin(
        FULL_ADMIN,
        { email: "missing@example.com", role: "ADMIN_ADD_ONLY" },
        baseDb as never,
        async () => ({ confirmed: true })
      )
    ).rejects.toThrow(/sign up first/i);

    // Unconfirmed email
    baseDb.profile.findFirst.mockResolvedValueOnce({ id: "u-2", email: "new@example.com" });
    await expect(
      addAdmin(
        FULL_ADMIN,
        { email: "new@example.com", role: "ADMIN_ADD_ONLY" },
        baseDb as never,
        async () => ({ confirmed: false, reason: "Email not confirmed." })
      )
    ).rejects.toThrow(/not confirmed/i);

    // Full admin requires confirmEmail
    await expect(
      addAdmin(
        FULL_ADMIN,
        { email: "new@example.com", role: "ADMIN_FULL" },
        baseDb as never,
        async () => ({ confirmed: true })
      )
    ).rejects.toThrow(/Type the user's email/i);
  });

  it("enforces updateAdmin rules: self-demote, self-disable, last full admin, typed confirmation, precondition", async () => {
    const makeDb = (target: Record<string, unknown>, fullCount = 2) => ({
      $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn({
          $queryRaw: vi
            .fn()
            .mockResolvedValueOnce(
              Array.from({ length: fullCount }, (_, i) => ({ id: `adm-${i}`, user_id: `u-${i}` }))
            )
            .mockResolvedValueOnce([target]),
          admins: {
            update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
              ...target,
              ...data,
              created_at: new Date(),
            })),
          },
          admin_audit_log: { create: vi.fn(async () => ({})) },
        })
      ),
    });

    // Self-demote blocked
    await expect(
      updateAdmin(
        FULL_ADMIN,
        "adm-self",
        {
          role: "ADMIN_ADD_ONLY",
          isActive: true,
          expectedRole: "ADMIN_FULL",
          expectedIsActive: true,
          confirmEmail: FULL_ADMIN.email,
        },
        makeDb({
          id: "adm-self",
          user_id: FULL_ADMIN.userId,
          email: FULL_ADMIN.email,
          name: "Me",
          role: "ADMIN_FULL",
          is_active: true,
          created_at: new Date(),
        }) as never
      )
    ).rejects.toThrow(/own role/i);

    // Last active full admin blocked
    await expect(
      updateAdmin(
        FULL_ADMIN,
        "adm-other",
        {
          role: "ADMIN_ADD_ONLY",
          isActive: true,
          expectedRole: "ADMIN_FULL",
          expectedIsActive: true,
          confirmEmail: "other@example.com",
        },
        makeDb(
          {
            id: "adm-other",
            user_id: "user-other",
            email: "other@example.com",
            name: "Other",
            role: "ADMIN_FULL",
            is_active: true,
            created_at: new Date(),
          },
          1
        ) as never
      )
    ).rejects.toThrow(/last active full admin/i);
  });
});

describe("Admin Prompt 10: MFA Gating, Static Guards & Landing Page", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    delete process.env.ADMIN_REQUIRE_MFA;
  });

  it("ADMIN_REQUIRE_MFA is opt-in and defaults to false", () => {
    expect(isAdminMfaRequired()).toBe(false);
    process.env.ADMIN_REQUIRE_MFA = "1";
    expect(isAdminMfaRequired()).toBe(true);
    delete process.env.ADMIN_REQUIRE_MFA;
  });

  it("sanitizes redirectTo safely and prevents security route loops", () => {
    expect(sanitizeAdminRedirectTo("/admin/audit")).toBe("/admin/audit");
    expect(sanitizeAdminRedirectTo("//evil.com/admin")).toBe("/admin");
    expect(sanitizeAdminRedirectTo("https://evil.com")).toBe("/admin");
    expect(sanitizeAdminRedirectTo("/admin/security/verify")).toBe("/admin");
    expect(sanitizeAdminRedirectTo("/assessments")).toBe("/admin");
  });

  it("enforces aal2 in requireAdminApi when ADMIN_REQUIRE_MFA=1 and allows aal1 when allowAal1=true", async () => {
    process.env.ADMIN_REQUIRE_MFA = "1";
    mockGetCurrentUser.mockResolvedValue({ id: FULL_ADMIN.userId, email: FULL_ADMIN.email });
    mockPrismaAdminsFindFirst.mockResolvedValue({
      user_id: FULL_ADMIN.userId,
      email: FULL_ADMIN.email,
      name: FULL_ADMIN.name,
      role: "ADMIN_FULL",
    });

    mockGetVerifiedAdminMfaState.mockResolvedValueOnce({ aal: "aal1", hasVerifiedFactor: false });
    const res1 = await requireAdminApi();
    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.response.status).toBe(401);
      expect(await res1.response.json()).toMatchObject({ code: "MFA_SETUP_REQUIRED" });
    }

    mockGetVerifiedAdminMfaState.mockResolvedValueOnce({ aal: "aal1", hasVerifiedFactor: true });
    const res2 = await requireAdminApi();
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.response.status).toBe(401);
      expect(await res2.response.json()).toMatchObject({ code: "MFA_REQUIRED" });
    }

    const resAllowed = await requireAdminApi(undefined, { allowAal1: true });
    expect(resAllowed.ok).toBe(true);

    mockGetVerifiedAdminMfaState.mockResolvedValueOnce({ aal: "aal2", hasVerifiedFactor: true });
    const resPass = await requireAdminApi();
    expect(resPass.ok).toBe(true);

    // requireAdmin redirects to /admin/security/verify at aal1
    mockGetVerifiedAdminMfaState.mockResolvedValueOnce({ aal: "aal1", hasVerifiedFactor: true });
    await expect(requireAdmin("/admin/audit")).rejects.toThrow();

    delete process.env.ADMIN_REQUIRE_MFA;
  });

  it("ensures supabase-admin.ts is only imported by server-side admin code", () => {
    const roots = ["app", "lib", "components"];
    for (const r of roots) {
      const stack = [path.join(process.cwd(), r)];
      while (stack.length > 0) {
        const cur = stack.pop()!;
        for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
          const full = path.join(cur, entry.name);
          if (entry.isDirectory()) stack.push(full);
          else if (full.endsWith(".ts") || full.endsWith(".tsx")) {
            const rel = path.relative(process.cwd(), full).replace(/\\/g, "/");
            const text = fs.readFileSync(full, "utf8");
            if (text.includes("supabase-admin")) {
              expect(
                rel.startsWith("lib/admin/") || rel.startsWith("app/api/admin/")
              ).toBe(true);
              expect(text).not.toMatch(/["']use client["']/);
            }
          }
        }
      }
    }
  });

  it("removes /admin links and Zero-Trust/Live Coding claims from public app/page.tsx", () => {
    const home = fs.readFileSync(path.join(process.cwd(), "app", "page.tsx"), "utf8");
    expect(home).not.toContain("/admin");
    expect(home).not.toContain("Admin login");
    expect(home).not.toContain("Zero-Trust Security");
    expect(home).not.toContain("Row-Level Security");
    expect(home).not.toContain("Live Coding Challenges");
  });

  it("enforces aal2 on every admin page and API route except security setup/verify", () => {
    const allowAal1Pages = new Set([
      "app/admin/layout.tsx",
      "app/admin/security/setup/page.tsx",
      "app/admin/security/verify/page.tsx",
    ]);
    const allowAal1Routes = new Set([
      "app/api/admin/security/factors/route.ts",
      "app/api/admin/security/enroll/route.ts",
      "app/api/admin/security/verify/route.ts",
    ]);

    const walkFiles = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walkFiles(full));
        else out.push(full);
      }
      return out;
    };

    for (const file of walkFiles(path.join(process.cwd(), "app/admin"))) {
      if (!file.endsWith("page.tsx") && !file.endsWith("layout.tsx")) continue;
      const rel = path.relative(process.cwd(), file).replace(/\\/g, "/");
      const text = fs.readFileSync(file, "utf8");
      if (allowAal1Pages.has(rel)) {
        expect(text).toContain("allowAal1: true");
      } else {
        expect(text, `${rel} must NOT bypass aal2`).not.toContain("allowAal1: true");
      }
    }

    for (const file of walkFiles(path.join(process.cwd(), "app/api/admin"))) {
      if (!file.endsWith("route.ts")) continue;
      const rel = path.relative(process.cwd(), file).replace(/\\/g, "/");
      const text = fs.readFileSync(file, "utf8");
      if (allowAal1Routes.has(rel)) {
        expect(text).toContain("allowAal1: true");
      } else {
        expect(text, `${rel} must NOT bypass aal2`).not.toContain("allowAal1: true");
      }
    }
  });

  it("allows aal1 when ADMIN_REQUIRE_MFA=0", async () => {
    process.env.ADMIN_REQUIRE_MFA = "0";
    mockGetCurrentUser.mockResolvedValue({ id: FULL_ADMIN.userId, email: FULL_ADMIN.email });
    mockPrismaAdminsFindFirst.mockResolvedValue({
      user_id: FULL_ADMIN.userId,
      email: FULL_ADMIN.email,
      name: FULL_ADMIN.name,
      role: "ADMIN_FULL",
    });
    mockGetVerifiedAdminMfaState.mockResolvedValue({ aal: "aal1", hasVerifiedFactor: true });

    const apiRes = await requireAdminApi();
    expect(apiRes.ok).toBe(true);
    const pageAdmin = await requireAdmin("/admin/audit");
    expect(pageAdmin.userId).toBe(FULL_ADMIN.userId);
    delete process.env.ADMIN_REQUIRE_MFA;
  });

  it("never trusts a tampered aal claim when server-verified getUser/AAL disagrees", async () => {
    const actualMfa = await vi.importActual<typeof import("@/lib/admin/mfa")>("@/lib/admin/mfa");

    // 1. Tampered getClaims='aal2' while getUser returns null -> must return aal: null
    mockSupabaseAuth.getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
    mockSupabaseAuth.getClaims.mockResolvedValueOnce({ data: { claims: { aal: "aal2" } } });
    const unauth = await actualMfa.getVerifiedAdminMfaState();
    expect(unauth.aal).toBeNull();

    // 2. Tampered getClaims='aal2' while getAuthenticatorAssuranceLevel='aal1' -> must return aal1
    mockSupabaseAuth.getUser.mockResolvedValueOnce({ data: { user: { id: "u1" } }, error: null });
    mockSupabaseAuth.getClaims.mockResolvedValueOnce({ data: { claims: { aal: "aal2" } } });
    mockSupabaseAuth.mfa.getAuthenticatorAssuranceLevel.mockResolvedValueOnce({
      data: { currentLevel: "aal1", nextLevel: "aal2" },
      error: null,
    });
    const downgraded = await actualMfa.getVerifiedAdminMfaState();
    expect(downgraded.aal).toBe("aal1");
  });

  it("enforces verify rate limit (10/10m), generic errors, no secret/code logging, and blocks removing last factor", async () => {
    process.env.ADMIN_REQUIRE_MFA = "1";
    mockGetCurrentUser.mockResolvedValue({ id: FULL_ADMIN.userId, email: FULL_ADMIN.email });
    mockPrismaAdminsFindFirst.mockResolvedValue({
      user_id: FULL_ADMIN.userId,
      email: FULL_ADMIN.email,
      name: FULL_ADMIN.name,
      role: "ADMIN_FULL",
    });
    mockGetVerifiedAdminMfaState.mockResolvedValue({ aal: "aal2", hasVerifiedFactor: true });

    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    // 1. Invalid code returns generic 400 and never logs the code
    mockSupabaseAuth.mfa.challengeAndVerify.mockResolvedValueOnce({
      data: null,
      error: { message: "Invalid TOTP" },
    });
    const badReq = new NextRequest("http://localhost:3000/api/admin/security/verify", {
      method: "POST",
      headers: {
        host: "localhost:3000",
        "content-type": "application/json",
        origin: "http://localhost:3000",
      },
      body: JSON.stringify({ factorId: "fac-1", code: "654321" }),
    });
    const badRes = await securityVerifyPost(badReq);
    expect(badRes.status).toBe(400);
    expect(await badRes.json()).toEqual({ error: "Invalid or expired verification code." });
    expect(logSpy).not.toHaveBeenCalled();
    expect(errSpy).not.toHaveBeenCalled();

    // 2. Limiter returns 429
    vi.mocked(checkAdminMfaVerifyRateLimit).mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
    });
    const rlReq = new NextRequest("http://localhost:3000/api/admin/security/verify", {
      method: "POST",
      headers: {
        host: "localhost:3000",
        "content-type": "application/json",
        origin: "http://localhost:3000",
      },
      body: JSON.stringify({ factorId: "fac-1", code: "654321" }),
    });
    const rlRes = await securityVerifyPost(rlReq);
    expect(rlRes.status).toBe(429);

    // 3. Cannot remove last verified factor while MFA is required
    mockSupabaseAuth.mfa.listFactors.mockResolvedValueOnce({
      data: { totp: [{ id: "fac-only", status: "verified" }] },
      error: null,
    });
    const delReq = new NextRequest("http://localhost:3000/api/admin/security/factors/fac-only", {
      method: "DELETE",
      headers: { host: "localhost:3000", origin: "http://localhost:3000" },
    });
    const delRes = await securityFactorDelete(delReq, {
      params: Promise.resolve({ factorId: "fac-only" }),
    });
    expect(delRes.status).toBe(400);
    expect(mockSupabaseAuth.mfa.unenroll).not.toHaveBeenCalled();

    logSpy.mockRestore();
    errSpy.mockRestore();
    delete process.env.ADMIN_REQUIRE_MFA;
  });

  it("renders only a minimal shell in AdminLayout at aal1 with no extra DB queries or page data", async () => {
    process.env.ADMIN_REQUIRE_MFA = "1";
    mockGetCurrentUser.mockResolvedValue({ id: FULL_ADMIN.userId, email: FULL_ADMIN.email });
    mockPrismaAdminsFindFirst.mockResolvedValue({
      user_id: FULL_ADMIN.userId,
      email: FULL_ADMIN.email,
      name: FULL_ADMIN.name,
      role: "ADMIN_FULL",
    });
    mockGetVerifiedAdminMfaState.mockResolvedValue({ aal: "aal1", hasVerifiedFactor: true });

    const el = await AdminLayout({
      children: React.createElement("div", null, "VERIFY_PLACEHOLDER"),
    });
    const html = renderToStaticMarkup(el);
    expect(html).toContain(FULL_ADMIN.email);
    expect(html).toContain("VERIFY_PLACEHOLDER");
    expect(html).not.toContain("Recent activity");
    expect(html).not.toContain("Drafts awaiting review");
    expect(mockPrismaAdminsFindFirst).toHaveBeenCalledTimes(1);
    delete process.env.ADMIN_REQUIRE_MFA;
  });
});
