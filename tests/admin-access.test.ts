import { describe, it, expect, beforeEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";

// --- Mocks ---
const mockGetCurrentUser = vi.fn();
const mockAdminFindFirst = vi.fn();
const mockRateRows: Array<{ id: string; userId: string; kind: string; createdAt: Date }> = [];
const mockRedirect = vi.fn((url: string) => {
  const err = new Error(`NEXT_REDIRECT:${url}`);
  (err as any).digest = `NEXT_REDIRECT;${url}`;
  throw err;
});
const mockNotFound = vi.fn(() => {
  const err = new Error("NEXT_NOT_FOUND");
  (err as any).digest = "NEXT_NOT_FOUND";
  throw err;
});

vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    // Disable cross-test React.cache memoization inside unit tests
    cache: <T extends (...args: any[]) => any>(fn: T) => fn,
  };
});

vi.mock("next/navigation", () => ({
  redirect: (url: string) => mockRedirect(url),
  notFound: () => mockNotFound(),
}));

vi.mock("@/lib/auth", () => ({
  getCurrentUser: () => mockGetCurrentUser(),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    admins: {
      findFirst: (...args: any[]) => mockAdminFindFirst(...args),
    },
    $transaction: async (fn: (tx: any) => Promise<any>) => {
      const tx = {
        userRateLimit: {
          deleteMany: async ({ where }: any) => {
            const lt = where?.createdAt?.lt as Date | undefined;
            if (lt) {
              for (let i = mockRateRows.length - 1; i >= 0; i--) {
                if (mockRateRows[i].createdAt < lt) mockRateRows.splice(i, 1);
              }
            }
            return { count: 0 };
          },
          findMany: async ({ where }: any) => {
            return mockRateRows
              .filter(
                (r) =>
                  r.userId === where.userId &&
                  r.kind === where.kind &&
                  r.createdAt >= where.createdAt.gte
              )
              .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
          },
          create: async ({ data }: any) => {
            mockRateRows.push(data);
            return data;
          },
        },
      };
      return fn(tx);
    },
  },
}));

import { can, AdminAction, getPermissionsSummary } from "@/lib/admin/permissions";
import { requireAdmin, requireAdminApi, requireFullAdminApi } from "@/lib/admin/auth";
import { adminRoute } from "@/lib/admin/api";
import { writeAudit, sanitizeAuditPayload } from "@/lib/admin/audit";
import { z } from "zod";

describe("Admin Access, Permissions, CSRF, Audit & Route Guard Coverage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRateRows.length = 0;
  });

  describe("Permissions Matrix (can)", () => {
    const ALL_ACTIONS: AdminAction[] = [
      "view",
      "create",
      "import",
      "ai_generate",
      "edit_own_draft",
      "edit_any",
      "publish",
      "unpublish",
      "archive",
      "manage_admins",
      "view_audit",
    ];

    it("ADMIN_FULL is allowed every action regardless of context", () => {
      for (const action of ALL_ACTIONS) {
        expect(
          can("ADMIN_FULL", action, {
            adminUserId: "admin-1",
            createdBy: "other-admin",
            publishStatus: "LIVE",
          })
        ).toBe(true);
      }
    });

    it("ADMIN_ADD_ONLY can only view, create, import, ai_generate, and edit_own_draft on own DRAFT", () => {
      expect(can("ADMIN_ADD_ONLY", "view")).toBe(true);
      expect(can("ADMIN_ADD_ONLY", "create")).toBe(true);
      expect(can("ADMIN_ADD_ONLY", "import")).toBe(true);
      expect(can("ADMIN_ADD_ONLY", "ai_generate")).toBe(true);

      // Own DRAFT -> allowed
      expect(
        can("ADMIN_ADD_ONLY", "edit_own_draft", {
          adminUserId: "admin-1",
          createdBy: "admin-1",
          publishStatus: "DRAFT",
        })
      ).toBe(true);

      // Own LIVE -> denied
      expect(
        can("ADMIN_ADD_ONLY", "edit_own_draft", {
          adminUserId: "admin-1",
          createdBy: "admin-1",
          publishStatus: "LIVE",
        })
      ).toBe(false);

      // Other's DRAFT -> denied
      expect(
        can("ADMIN_ADD_ONLY", "edit_own_draft", {
          adminUserId: "admin-1",
          createdBy: "admin-2",
          publishStatus: "DRAFT",
        })
      ).toBe(false);

      // Missing context -> denied
      expect(can("ADMIN_ADD_ONLY", "edit_own_draft")).toBe(false);

      // Privileged actions -> denied
      const forbiddenForAddOnly: AdminAction[] = [
        "edit_any",
        "publish",
        "unpublish",
        "archive",
        "manage_admins",
        "view_audit",
      ];
      for (const action of forbiddenForAddOnly) {
        expect(can("ADMIN_ADD_ONLY", action)).toBe(false);
      }
    });

    it("getPermissionsSummary returns matching UI flags", () => {
      const addOnly = getPermissionsSummary("ADMIN_ADD_ONLY");
      expect(addOnly.create).toBe(true);
      expect(addOnly.publish).toBe(false);
      expect(addOnly.manageAdmins).toBe(false);

      const full = getPermissionsSummary("ADMIN_FULL");
      expect(full.publish).toBe(true);
      expect(full.manageAdmins).toBe(true);
      expect(full.viewAudit).toBe(true);
    });
  });

  describe("requireAdmin and requireAdminApi across auth states", () => {
    it("signed out: requireAdmin redirects to /login, requireAdminApi returns 401", async () => {
      mockGetCurrentUser.mockResolvedValue(null);

      await expect(requireAdmin("/admin")).rejects.toThrow("NEXT_REDIRECT:/login?redirectTo=%2Fadmin");

      const apiRes = await requireAdminApi();
      expect(apiRes.ok).toBe(false);
      if (!apiRes.ok) {
        expect(apiRes.response.status).toBe(401);
        expect(await apiRes.response.json()).toEqual({ error: "Unauthorized" });
      }
    });

    it("signed in non-admin: requireAdmin calls notFound, requireAdminApi returns 403", async () => {
      mockGetCurrentUser.mockResolvedValue({ id: "user-1", email: "user@example.com" });
      mockAdminFindFirst.mockResolvedValue(null);

      await expect(requireAdmin("/admin")).rejects.toThrow("NEXT_NOT_FOUND");

      const apiRes = await requireAdminApi();
      expect(apiRes.ok).toBe(false);
      if (!apiRes.ok) {
        expect(apiRes.response.status).toBe(403);
        expect(await apiRes.response.json()).toEqual({ error: "Forbidden" });
      }
    });

    it("inactive admin (filtered by is_active: true): requireAdmin calls notFound, requireAdminApi returns 403", async () => {
      mockGetCurrentUser.mockResolvedValue({ id: "user-inactive", email: "old@example.com" });
      // Query filters where: { user_id, is_active: true } -> returns null
      mockAdminFindFirst.mockResolvedValue(null);

      await expect(requireAdmin("/admin")).rejects.toThrow("NEXT_NOT_FOUND");
      const queryArgs = mockAdminFindFirst.mock.calls[0][0];
      expect(queryArgs.where.is_active).toBe(true);

      const apiRes = await requireAdminApi();
      expect(apiRes.ok).toBe(false);
      if (!apiRes.ok) {
        expect(apiRes.response.status).toBe(403);
      }
    });

    it("ADMIN_ADD_ONLY: passes requireAdminApi(), fails requireFullAdminApi() with 403", async () => {
      mockGetCurrentUser.mockResolvedValue({ id: "adm-add", email: "add@example.com" });
      mockAdminFindFirst.mockResolvedValue({
        user_id: "adm-add",
        email: "add@example.com",
        name: "Adder",
        role: "ADMIN_ADD_ONLY",
      });

      const admin = await requireAdmin("/admin");
      expect(admin.role).toBe("ADMIN_ADD_ONLY");

      const okRes = await requireAdminApi();
      expect(okRes.ok).toBe(true);

      const fullRes = await requireFullAdminApi();
      expect(fullRes.ok).toBe(false);
      if (!fullRes.ok) {
        expect(fullRes.response.status).toBe(403);
        expect(await fullRes.response.json()).toEqual({ error: "Forbidden" });
      }
    });

    it("ADMIN_FULL: passes requireAdmin, requireAdminApi, and requireFullAdminApi", async () => {
      mockGetCurrentUser.mockResolvedValue({ id: "adm-full", email: "full@example.com" });
      mockAdminFindFirst.mockResolvedValue({
        user_id: "adm-full",
        email: "full@example.com",
        name: "Full Admin",
        role: "ADMIN_FULL",
      });

      const admin = await requireAdmin("/admin");
      expect(admin.role).toBe("ADMIN_FULL");

      const fullRes = await requireFullAdminApi();
      expect(fullRes.ok).toBe(true);
    });
  });

  describe("adminRoute wrapper (auth errors, safe error handling, and CSRF)", () => {
    const schema = z.object({ name: z.string().min(1) });
    const testPostHandler = adminRoute(
      async ({ body }) => NextResponse.json({ ok: true, name: body.name }),
      { schema }
    );

    it("returns generic 401/403 with no internal details", async () => {
      mockGetCurrentUser.mockResolvedValue(null);
      const req = new NextRequest("https://app.example.com/api/admin/me", { method: "GET" });
      const res = await adminRoute(async () => NextResponse.json({ ok: true }))(req);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "Unauthorized" });
    });

    it("CSRF: rejects POST with missing Origin/Referer with 403", async () => {
      mockGetCurrentUser.mockResolvedValue({ id: "adm-full", email: "full@example.com" });
      mockAdminFindFirst.mockResolvedValue({
        user_id: "adm-full",
        email: "full@example.com",
        name: "Full",
        role: "ADMIN_FULL",
      });

      const req = new NextRequest("https://app.example.com/api/admin/test", {
        method: "POST",
        headers: {
          host: "app.example.com",
          "content-type": "application/json",
        },
        body: JSON.stringify({ name: "Test" }),
      });

      const res = await testPostHandler(req);
      expect(res.status).toBe(403);
    });

    it("CSRF: rejects POST with foreign Origin with 403", async () => {
      mockGetCurrentUser.mockResolvedValue({ id: "adm-full", email: "full@example.com" });
      mockAdminFindFirst.mockResolvedValue({
        user_id: "adm-full",
        email: "full@example.com",
        name: "Full",
        role: "ADMIN_FULL",
      });

      const req = new NextRequest("https://app.example.com/api/admin/test", {
        method: "POST",
        headers: {
          host: "app.example.com",
          origin: "https://evil.example.net",
          "content-type": "application/json",
        },
        body: JSON.stringify({ name: "Test" }),
      });

      const res = await testPostHandler(req);
      expect(res.status).toBe(403);
    });

    it("CSRF: accepts POST with matching Origin and JSON Content-Type, rejects non-JSON Content-Type", async () => {
      mockGetCurrentUser.mockResolvedValue({ id: "adm-full", email: "full@example.com" });
      mockAdminFindFirst.mockResolvedValue({
        user_id: "adm-full",
        email: "full@example.com",
        name: "Full",
        role: "ADMIN_FULL",
      });

      const badContentReq = new NextRequest("https://app.example.com/api/admin/test", {
        method: "POST",
        headers: {
          host: "app.example.com",
          origin: "https://app.example.com",
          "content-type": "text/plain",
        },
        body: JSON.stringify({ name: "Test" }),
      });
      const badRes = await testPostHandler(badContentReq);
      expect(badRes.status).toBe(400);

      const goodReq = new NextRequest("https://app.example.com/api/admin/test", {
        method: "POST",
        headers: {
          host: "app.example.com",
          origin: "https://app.example.com",
          "content-type": "application/json",
        },
        body: JSON.stringify({ name: "Test" }),
      });
      const goodRes = await testPostHandler(goodReq);
      expect(goodRes.status).toBe(200);
      expect(await goodRes.json()).toEqual({ ok: true, name: "Test" });
    });

    it("never leaks raw Prisma or unexpected error messages", async () => {
      mockGetCurrentUser.mockResolvedValue({ id: "adm-full", email: "full@example.com" });
      mockAdminFindFirst.mockResolvedValue({
        user_id: "adm-full",
        email: "full@example.com",
        name: "Full",
        role: "ADMIN_FULL",
      });

      const crashingHandler = adminRoute(async () => {
        throw new Error("PrismaClientKnownRequestError: constraint xyz failed on secret_table");
      });
      const req = new NextRequest("https://app.example.com/api/admin/me", { method: "GET" });
      const res = await crashingHandler(req);
      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body).toEqual({ error: "An unexpected error occurred" });
      expect(JSON.stringify(body)).not.toContain("Prisma");
    });
  });

  describe("writeAudit secret stripping & transaction usage", () => {
    it("strips sensitive keys (password, secret, token, key) and writes inside tx", async () => {
      const createMock = vi.fn().mockResolvedValue({ id: "audit_1" });
      const fakeTx = {
        admin_audit_log: {
          create: createMock,
        },
      } as any;

      await writeAudit(fakeTx, {
        adminUserId: "adm-1",
        action: "CREATE",
        entityType: "admins",
        entityId: "adm-2",
        before: {
          email: "a@b.com",
          passwordHash: "secret-hash",
          nested: { apiKey: "12345", accessToken: "tok", okField: "keep" },
        },
        after: {
          role: "ADMIN_FULL",
          clientSecret: "xyz",
        },
      });

      expect(createMock).toHaveBeenCalledTimes(1);
      const arg = createMock.mock.calls[0][0].data;
      expect(arg.before).toEqual({
        email: "a@b.com",
        nested: { okField: "keep" },
      });
      expect(arg.after).toEqual({ role: "ADMIN_FULL" });
    });

    it("truncates oversized audit payloads", () => {
      const huge = { text: "x".repeat(20_000) };
      const sanitized = sanitizeAuditPayload(huge) as Record<string, unknown>;
      expect(sanitized._truncated).toBe(true);
      expect(typeof sanitized.preview).toBe("string");
    });
  });

  describe("Static Security Guards (Middleware & Route Authorization Coverage)", () => {
    it("middleware.ts remains edge-safe (never imports Prisma or @/lib/db)", () => {
      const mw = fs.readFileSync(path.resolve(process.cwd(), "middleware.ts"), "utf-8");
      expect(mw).not.toContain("@prisma/client");
      expect(mw).not.toContain("@/lib/db");
      expect(mw).not.toContain("prisma");
    });

    it("every app/admin/**/page.tsx and app/api/admin/**/route.ts enforces server-side auth itself", () => {
      function walk(dir: string, targetFilename: string, acc: string[] = []): string[] {
        if (!fs.existsSync(dir)) return acc;
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            walk(full, targetFilename, acc);
          } else if (entry.name === targetFilename) {
            acc.push(full);
          }
        }
        return acc;
      }

      const adminPages = walk(path.resolve(process.cwd(), "app/admin"), "page.tsx");
      const adminRoutes = walk(path.resolve(process.cwd(), "app/api/admin"), "route.ts");

      expect(adminPages.length).toBeGreaterThan(0);
      expect(adminRoutes.length).toBeGreaterThan(0);

      for (const file of adminPages) {
        const content = fs.readFileSync(file, "utf-8");
        const hasGuard =
          content.includes("requireAdmin(") || content.includes("requireFullAdmin(");
        expect(hasGuard, `Missing requireAdmin/requireFullAdmin in ${file}`).toBe(true);
      }

      for (const file of adminRoutes) {
        const content = fs.readFileSync(file, "utf-8");
        const hasGuard =
          content.includes("adminRoute(") ||
          content.includes("requireAdminApi(") ||
          content.includes("requireFullAdminApi(");
        expect(hasGuard, `Missing adminRoute/requireAdminApi in ${file}`).toBe(true);
      }
    });
  });
});
