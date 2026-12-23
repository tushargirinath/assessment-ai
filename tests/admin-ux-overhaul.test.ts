import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";
import { ADMIN_TERMS } from "@/lib/labels";

vi.mock("@/lib/admin/auth", () => ({
  requireAdminApi: vi.fn(async () => ({
    ok: true,
    admin: {
      id: "adm-full",
      userId: "user-full",
      email: "admin@example.com",
      name: "Admin",
      role: "ADMIN_FULL",
    },
  })),
}));

vi.mock("@/lib/db", () => ({
  prisma: {
    jobTitle: {
      findMany: vi.fn(async () => [
        { id: "jt-1", name: "Backend Developer", publish_status: "LIVE", active: true },
      ]),
    },
    skill: {
      findMany: vi.fn(async () => [
        { id: "sk-1", name: "Go", publish_status: "LIVE", active: true },
      ]),
    },
    question: {
      findMany: vi.fn(async () => [
        {
          id: "q-1",
          questionText: "What is <script>alert(1)</script> in Go?",
          publish_status: "DRAFT",
          active: true,
        },
      ]),
    },
  },
}));

import { GET as searchGet } from "@/app/api/admin/search/route";
import { prisma } from "@/lib/db";

function walkTsx(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkTsx(full));
    else if (entry.name.endsWith(".tsx")) out.push(full);
  }
  return out;
}

describe("Admin UX Overhaul (Prompt B)", () => {
  it("uses canonical admin glossary terms", () => {
    expect(ADMIN_TERMS.jobTitle).toBe("Job title");
    expect(ADMIN_TERMS.jobTitles).toBe("Job titles");
    expect(ADMIN_TERMS.notReady).toBe("Not ready");
  });

  it("enforces palette and sentence-case rules across app/admin and components/admin", () => {
    const root = process.cwd();
    const files = [
      ...walkTsx(path.join(root, "app", "admin")),
      ...walkTsx(path.join(root, "components", "admin")),
    ];
    const forbidden =
      /\b(?:bg|text|border)-(?:emerald|green|amber|yellow|purple|indigo|orange|teal)-\d+|\buppercase\b/;
    const violations: string[] = [];
    for (const f of files) {
      const content = fs.readFileSync(f, "utf8");
      if (forbidden.test(content)) {
        violations.push(path.relative(root, f));
      }
    }
    expect(violations).toEqual([]);
  });

  it("GET /api/admin/search runs constant 3 queries and returns typed results", async () => {
    const emptyReq = new NextRequest("http://localhost:3000/api/admin/search?q=");
    const emptyRes = await searchGet(emptyReq, { params: Promise.resolve({}) });
    expect(emptyRes.status).toBe(200);
    expect(await emptyRes.json()).toEqual({ items: [] });

    const req = new NextRequest("http://localhost:3000/api/admin/search?q=Go");
    const res = await searchGet(req, { params: Promise.resolve({}) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items).toHaveLength(3);
    expect(prisma.jobTitle.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.skill.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.question.findMany).toHaveBeenCalledTimes(1);
  });
});
