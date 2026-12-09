import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const {
  mockRequireAdminApi,
  mockCheckAdminWriteRateLimit,
  mockMoveCategory,
  mockMoveArea,
} = vi.hoisted(() => ({
  mockRequireAdminApi: vi.fn(),
  mockCheckAdminWriteRateLimit: vi.fn().mockResolvedValue({ allowed: true }),
  mockMoveCategory: vi.fn().mockResolvedValue({ id: "cat-1", displayOrder: 1 }),
  mockMoveArea: vi.fn().mockResolvedValue({ id: "area-1", displayOrder: 1 }),
}));

vi.mock("@/lib/admin/auth", () => ({
  requireAdminApi: mockRequireAdminApi,
}));

vi.mock("@/lib/rate-limit", () => ({
  checkAdminWriteRateLimit: mockCheckAdminWriteRateLimit,
}));

vi.mock("@/lib/admin/services/catalog", () => ({
  moveCategory: mockMoveCategory,
  moveArea: mockMoveArea,
}));

import { POST as postCategoryMove } from "@/app/api/admin/categories/[id]/move/route";
import { POST as postAreaMove } from "@/app/api/admin/areas/[id]/move/route";

function makeMoveRequest(url: string) {
  return new NextRequest(url, {
    method: "POST",
    headers: {
      host: "app.example.com",
      origin: "https://app.example.com",
      "content-type": "application/json",
    },
    body: JSON.stringify({ direction: "down", expectedUpdatedAt: null }),
  });
}

describe("Admin Move Route Authorization (ADMIN_FULL required)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAdminWriteRateLimit.mockResolvedValue({ allowed: true });
  });

  it("POST /api/admin/categories/[id]/move returns 403 for ADMIN_ADD_ONLY and 200 for ADMIN_FULL", async () => {
    mockRequireAdminApi.mockImplementation(async (minRole?: string) => {
      if (minRole === "ADMIN_FULL") {
        return {
          ok: false,
          response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
        };
      }
      return {
        ok: true,
        admin: {
          userId: "user-add-1",
          email: "add@example.com",
          name: "Add Only",
          role: "ADMIN_ADD_ONLY",
        },
      };
    });

    const addOnlyRes = await postCategoryMove(
      makeMoveRequest("https://app.example.com/api/admin/categories/cat-1/move"),
      { params: Promise.resolve({ id: "cat-1" }) }
    );
    expect(addOnlyRes.status).toBe(403);
    expect(mockMoveCategory).not.toHaveBeenCalled();

    mockRequireAdminApi.mockResolvedValue({
      ok: true,
      admin: {
        userId: "user-full-1",
        email: "full@example.com",
        name: "Full Admin",
        role: "ADMIN_FULL",
      },
    });

    const fullRes = await postCategoryMove(
      makeMoveRequest("https://app.example.com/api/admin/categories/cat-1/move"),
      { params: Promise.resolve({ id: "cat-1" }) }
    );
    expect(fullRes.status).toBe(200);
    expect(mockMoveCategory).toHaveBeenCalledTimes(1);
  });

  it("POST /api/admin/areas/[id]/move returns 403 for ADMIN_ADD_ONLY and 200 for ADMIN_FULL", async () => {
    mockRequireAdminApi.mockImplementation(async (minRole?: string) => {
      if (minRole === "ADMIN_FULL") {
        return {
          ok: false,
          response: NextResponse.json({ error: "Forbidden" }, { status: 403 }),
        };
      }
      return {
        ok: true,
        admin: {
          userId: "user-add-1",
          email: "add@example.com",
          name: "Add Only",
          role: "ADMIN_ADD_ONLY",
        },
      };
    });

    const addOnlyRes = await postAreaMove(
      makeMoveRequest("https://app.example.com/api/admin/areas/area-1/move"),
      { params: Promise.resolve({ id: "area-1" }) }
    );
    expect(addOnlyRes.status).toBe(403);
    expect(mockMoveArea).not.toHaveBeenCalled();

    mockRequireAdminApi.mockResolvedValue({
      ok: true,
      admin: {
        userId: "user-full-1",
        email: "full@example.com",
        name: "Full Admin",
        role: "ADMIN_FULL",
      },
    });

    const fullRes = await postAreaMove(
      makeMoveRequest("https://app.example.com/api/admin/areas/area-1/move"),
      { params: Promise.resolve({ id: "area-1" }) }
    );
    expect(fullRes.status).toBe(200);
    expect(mockMoveArea).toHaveBeenCalledTimes(1);
  });
});
