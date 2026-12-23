import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { DELETE } from "@/app/api/assessments/[id]/route";

vi.mock("@/lib/auth", () => ({
  getCurrentUser: vi.fn(),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkUserAbandonDeleteRateLimit: vi.fn(async () => ({ allowed: true, remaining: 59 })),
  rateLimitResponse: vi.fn(),
}));

vi.mock("@/lib/db", () => {
  const mockTx = {
    assessmentQuestion: {
      findMany: vi.fn(),
      deleteMany: vi.fn(),
    },
    userAnswer: {
      deleteMany: vi.fn(),
    },
    assessmentSkill: {
      deleteMany: vi.fn(),
    },
    assessment: {
      delete: vi.fn(),
    },
    userQuestionHistory: {
      deleteMany: vi.fn(),
    },
  };

  return {
    prisma: {
      assessment: {
        findUnique: vi.fn(),
      },
      userQuestionHistory: {
        deleteMany: vi.fn(),
      },
      $transaction: vi.fn(async (cb: (tx: any) => Promise<any>) => cb(mockTx)),
      _mockTx: mockTx,
    },
  };
});

import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";

describe("DELETE /api/assessments/[id]", () => {
  const mockGetCurrentUser = getCurrentUser as any;
  const mockPrisma = prisma as any;
  const mockTx = (prisma as any)._mockTx;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 401 when user is not authenticated", async () => {
    mockGetCurrentUser.mockResolvedValueOnce(null);

    const req = new NextRequest("http://localhost:3000/api/assessments/asmt_123", {
      method: "DELETE",
    });
    const res = await DELETE(req, {
      params: Promise.resolve({ id: "asmt_123" }),
    });

    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.error).toBe("Unauthorized");
  });

  it("returns 404 when assessment is not found or owned by a different user", async () => {
    mockGetCurrentUser.mockResolvedValueOnce({
      id: "usr_alice",
      email: "alice@example.com",
    });

    mockPrisma.assessment.findUnique.mockResolvedValueOnce({
      id: "asmt_123",
      userId: "usr_bob", // different owner!
      status: "IN_PROGRESS",
    });

    const req = new NextRequest("http://localhost:3000/api/assessments/asmt_123", {
      method: "DELETE",
    });
    const res = await DELETE(req, {
      params: Promise.resolve({ id: "asmt_123" }),
    });

    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data.error).toBe("Assessment not found");
  });

  it("returns 404 when assessment does not exist", async () => {
    mockGetCurrentUser.mockResolvedValueOnce({
      id: "usr_alice",
      email: "alice@example.com",
    });

    mockPrisma.assessment.findUnique.mockResolvedValueOnce(null);

    const req = new NextRequest("http://localhost:3000/api/assessments/asmt_nonexistent", {
      method: "DELETE",
    });
    const res = await DELETE(req, {
      params: Promise.resolve({ id: "asmt_nonexistent" }),
    });

    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data.error).toBe("Assessment not found");
  });

  it("successfully deletes an assessment in any status and cascades related rows", async () => {
    mockGetCurrentUser.mockResolvedValueOnce({
      id: "usr_alice",
      email: "alice@example.com",
    });

    mockPrisma.assessment.findUnique.mockResolvedValueOnce({
      id: "asmt_test_1",
      userId: "usr_alice",
      status: "IN_PROGRESS",
    });

    mockTx.assessmentQuestion.findMany.mockResolvedValueOnce([
      { id: "aq_1" },
      { id: "aq_2" },
    ]);

    const req = new NextRequest("http://localhost:3000/api/assessments/asmt_test_1", {
      method: "DELETE",
    });
    const res = await DELETE(req, {
      params: Promise.resolve({ id: "asmt_test_1" }),
    });

    expect(res.status).toBe(204);

    // Verify transaction operations
    expect(mockTx.userAnswer.deleteMany).toHaveBeenCalledWith({
      where: { assessmentQuestionId: { in: ["aq_1", "aq_2"] } },
    });
    expect(mockTx.assessmentQuestion.deleteMany).toHaveBeenCalledWith({
      where: { assessmentId: "asmt_test_1" },
    });
    expect(mockTx.assessmentSkill.deleteMany).toHaveBeenCalledWith({
      where: { assessmentId: "asmt_test_1" },
    });
    expect(mockTx.assessment.delete).toHaveBeenCalledWith({
      where: { id: "asmt_test_1" },
    });

    // CRITICAL: userQuestionHistory must NEVER be deleted when deleting an assessment
    expect(mockTx.userQuestionHistory.deleteMany).not.toHaveBeenCalled();
    expect(mockPrisma.userQuestionHistory.deleteMany).not.toHaveBeenCalled();
  });
});
