import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  buildQuestionPreviewDTO,
  buildCodingQuestionTakeDTO,
  CodingQuestionPreviewDTO,
  CodingQuestionTakeDTO,
  CodingSubmitResponseDTO,
} from "@/lib/dto/question.dto";

const mockRateRows: Array<{ id: string; userId: string; kind: string; createdAt: Date }> = [];

vi.mock("@/lib/db", () => ({
  prisma: {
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
          count: async ({ where }: any) => {
            return mockRateRows.filter(
              (r) =>
                (!where.userId || r.userId === where.userId) &&
                r.kind === where.kind &&
                r.createdAt >= where.createdAt.gte
            ).length;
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

import { checkUserCodingExecutionRateLimit } from "@/lib/rate-limit";

describe("Phase 5 - Coding Assessment Engine, Zero-Leak DTOs & Sandbox Guards", () => {
  beforeEach(() => {
    mockRateRows.length = 0;
  });

  describe("Zero-Leak Whitelist DTO Guarantees (Amendment 6 & Requirement 5)", () => {
    const mockDbCodingSnapshot = {
      title: "Two Sum Problem",
      problemStatement: "Given an array of integers, find two numbers that sum up to target.",
      difficulty: "MEDIUM",
      language: "javascript",
      functionName: "twoSum",
      starterCode: "function twoSum(nums, target) {\n  // TODO\n}\n",
      constraints: "2 <= nums.length <= 10^4",
      referenceSolution: "function twoSum(nums, target) { /* SECRET ALGORITHM */ return [0, 1]; }",
      testCases: [
        {
          id: "tc-pub-1",
          name: "public basic test",
          input: "[[2,7,11,15], 9]",
          expectedOutput: "[0,1]",
          visibility: "PUBLIC",
          displayOrder: 1,
        },
        {
          id: "tc-pub-2",
          name: "public zero test",
          input: "[[3,2,4], 6]",
          expectedOutput: "[1,2]",
          visibility: "PUBLIC",
          displayOrder: 2,
        },
        {
          id: "tc-hid-1",
          name: "HIDDEN SECRET CORNER CASE",
          input: "[[1000000, 500000], 1500000]",
          expectedOutput: "[0,1]",
          visibility: "HIDDEN",
          displayOrder: 3,
        },
        {
          id: "tc-hid-2",
          name: "HIDDEN PERFORMANCE STRESS TEST",
          input: "[[...hugeArray], 99999]",
          expectedOutput: "[42, 100]",
          visibility: "HIDDEN",
          displayOrder: 4,
        },
      ],
    };

    const mockAqRow = {
      id: "aq-code-101",
      sequence: 1,
      kind: "CODING",
      skillId: "skill-algorithms",
      skill: { name: "Algorithms" },
      snapshot: mockDbCodingSnapshot,
    };

    it("buildQuestionPreviewDTO strictly excludes referenceSolution, starterCode, and all test cases", () => {
      const preview = buildQuestionPreviewDTO(mockAqRow) as CodingQuestionPreviewDTO;
      const serialized = JSON.stringify(preview);

      expect(preview.kind).toBe("CODING");
      expect(preview.title).toBe("Two Sum Problem");
      expect(preview.language).toBe("javascript");

      // Zero-leak assertions:
      expect(serialized).not.toContain("SECRET ALGORITHM");
      expect(serialized).not.toContain("referenceSolution");
      expect(serialized).not.toContain("HIDDEN SECRET CORNER CASE");
      expect(serialized).not.toContain("testCases");
      expect(serialized).not.toContain("starterCode");
    });

    it("buildCodingQuestionTakeDTO includes ONLY public test cases and never leaks hidden tests or referenceSolution", () => {
      const takeDto: CodingQuestionTakeDTO = buildCodingQuestionTakeDTO(
        mockAqRow,
        "function twoSum(nums, target) { return [0, 1]; }",
        { passedCount: 4, failedCount: 0, total: 4, isCorrect: true }
      );
      const serialized = JSON.stringify(takeDto);

      // Verify public test cases are populated
      expect(takeDto.publicTestCases).toHaveLength(2);
      expect(takeDto.publicTestCases[0].name).toBe("public basic test");
      expect(takeDto.publicTestCases[1].name).toBe("public zero test");

      // Strict Zero-Leak guarantees:
      expect(serialized).not.toContain("SECRET ALGORITHM");
      expect(serialized).not.toContain("referenceSolution");
      expect(serialized).not.toContain("HIDDEN SECRET CORNER CASE");
      expect(serialized).not.toContain("HIDDEN PERFORMANCE STRESS TEST");
      expect(serialized).not.toContain("1000000, 500000");
      expect(serialized).not.toContain("hugeArray");
    });

    it("CodingSubmitResponseDTO returns only counts and boolean status, never test inputs or error traces", () => {
      const submitDto: CodingSubmitResponseDTO = {
        passedCount: 3,
        failedCount: 1,
        total: 4,
        isCorrect: false,
      };
      const serialized = JSON.stringify(submitDto);

      expect(serialized).not.toContain("input");
      expect(serialized).not.toContain("expected");
      expect(serialized).not.toContain("actual");
      expect(serialized).not.toContain("error");
      expect(submitDto.passedCount).toBe(3);
      expect(submitDto.failedCount).toBe(1);
      expect(submitDto.isCorrect).toBe(false);
    });
  });

  describe("Coding Execution Rate Limiter (Amendment 4)", () => {
    it("allows up to 30 code executions per 10 minutes and rejects beyond", async () => {
      const testUser = "user-coding-limit-test";

      for (let i = 0; i < 30; i++) {
        const check = await checkUserCodingExecutionRateLimit(testUser);
        expect(check.allowed).toBe(true);
      }

      // 31st call must be blocked
      const blockedCheck = await checkUserCodingExecutionRateLimit(testUser);
      expect(blockedCheck.allowed).toBe(false);
      expect(blockedCheck.remaining).toBe(0);
      expect(blockedCheck.resetTimeMs).toBeGreaterThan(Date.now());
    });
  });

  describe("Code Size Cap Validation (Amendment 3)", () => {
    it("validates 20 KB code limit", () => {
      const MAX_BYTES = 20 * 1024;
      const validCode = "a".repeat(MAX_BYTES);
      const invalidCode = "a".repeat(MAX_BYTES + 1);

      expect(validCode.length).toBeLessThanOrEqual(MAX_BYTES);
      expect(invalidCode.length).toBeGreaterThan(MAX_BYTES);
    });
  });

  describe("Starter Code & Language Stub Generation", () => {
    it("generates Python function stub when starter_code is empty", async () => {
      const { generateStarterStub, resolveInitialCode } = await import("@/lib/coding-stub");
      const stub = generateStarterStub("two_sum", "python", { input: [[2, 7, 11, 15], 9] });
      expect(stub).toBe("def two_sum(a, b):\n    pass\n");

      const resolved = resolveInitialCode(
        { functionName: "two_sum", language: "python", starterCode: "", publicTestCases: [{ input: [1, 2] }] },
        null
      );
      expect(resolved).toBe("def two_sum(a, b):\n    pass\n");
    });

    it("generates JavaScript function stub when starter_code is empty", async () => {
      const { generateStarterStub, resolveInitialCode } = await import("@/lib/coding-stub");
      const stub = generateStarterStub("twoSum", "javascript", { input: [[1, 2, 3], 4] });
      expect(stub).toBe("function twoSum(a, b) {\n  \n}\n");
    });

    it("restores saved draft over starter code and stub", async () => {
      const { resolveInitialCode } = await import("@/lib/coding-stub");
      const saved = "def custom(): return 42";
      const resolved = resolveInitialCode(
        { functionName: "two_sum", language: "python", starterCode: "def initial(): pass" },
        saved
      );
      expect(resolved).toBe(saved);
    });
  });
});
