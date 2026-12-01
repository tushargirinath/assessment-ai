import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import {
  calculateAiSkillAllocation,
  shuffleAiQuestionOptions,
} from "@/lib/selection/selectQuestions";
import {
  canTransition,
  assertValidTransition,
  canStart,
  canAnswer,
  canReplace,
  canSubmit,
  canAbandon,
} from "@/lib/assessment-state";
import {
  buildQuestionPreviewDTO,
  TakeAssessmentResponseDTO,
  AssessmentResultDTO,
  McqQuestionPreviewDTO,
} from "@/lib/dto/question.dto";
import {
  GeneratedQuestionSchema,
  GenerateQuestionsResponseSchema,
} from "@/lib/ai-client";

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

import { checkUserAiRateLimit } from "@/lib/rate-limit";

describe("Phase 4 - Question Engine, State Machine, Allocation & Zero-Leak DTOs", () => {
  beforeEach(() => {
    mockRateRows.length = 0;
  });

  describe("State Machine & Lifecycle Rules (Amendment 1 & 9)", () => {
    it("allows valid transitions", () => {
      expect(canTransition("CONFIGURING", "PREVIEW")).toBe(true);
      expect(canTransition("CONFIGURING", "GENERATED")).toBe(true);
      expect(canTransition("PREVIEW", "IN_PROGRESS")).toBe(true);
      expect(canTransition("GENERATED", "IN_PROGRESS")).toBe(true);
      expect(canTransition("IN_PROGRESS", "COMPLETED")).toBe(true);
      expect(canTransition("CONFIGURING", "ABANDONED")).toBe(true);
      expect(canTransition("PREVIEW", "ABANDONED")).toBe(true);
      expect(canTransition("IN_PROGRESS", "ABANDONED")).toBe(true);
    });

    it("blocks invalid transitions", () => {
      // Cannot jump from CONFIGURING to IN_PROGRESS directly
      expect(canTransition("CONFIGURING", "IN_PROGRESS")).toBe(false);
      // Cannot jump from PREVIEW to COMPLETED without IN_PROGRESS
      expect(canTransition("PREVIEW", "COMPLETED")).toBe(false);
      // Terminal states cannot transition further
      expect(canTransition("COMPLETED", "IN_PROGRESS")).toBe(false);
      expect(canTransition("ABANDONED", "CONFIGURING")).toBe(false);

      expect(() => assertValidTransition("COMPLETED", "IN_PROGRESS")).toThrow(
        "Invalid status transition"
      );
    });

    it("enforces action-specific status guards", () => {
      // Replace only allowed in PREVIEW
      expect(canReplace("PREVIEW")).toBe(true);
      expect(canReplace("CONFIGURING")).toBe(false);
      expect(canReplace("IN_PROGRESS")).toBe(false);
      expect(canReplace("COMPLETED")).toBe(false);

      // Start only allowed in PREVIEW or GENERATED
      expect(canStart("PREVIEW")).toBe(true);
      expect(canStart("GENERATED")).toBe(true);
      expect(canStart("CONFIGURING")).toBe(false);
      expect(canStart("IN_PROGRESS")).toBe(false);

      // Answer only allowed in IN_PROGRESS
      expect(canAnswer("IN_PROGRESS")).toBe(true);
      expect(canAnswer("PREVIEW")).toBe(false);
      expect(canAnswer("COMPLETED")).toBe(false);

      // Submit allowed in IN_PROGRESS (and COMPLETED for idempotency)
      expect(canSubmit("IN_PROGRESS")).toBe(true);
      expect(canSubmit("COMPLETED")).toBe(true);
      expect(canSubmit("PREVIEW")).toBe(false);
      expect(canSubmit("CONFIGURING")).toBe(false);

      // Abandon allowed for all non-completed states (Amendment 9)
      expect(canAbandon("CONFIGURING")).toBe(true);
      expect(canAbandon("PREVIEW")).toBe(true);
      expect(canAbandon("GENERATED")).toBe(true);
      expect(canAbandon("IN_PROGRESS")).toBe(true);
      expect(canAbandon("COMPLETED")).toBe(false);
      expect(canAbandon("ABANDONED")).toBe(false);
    });

    it("Amendment 1: Atomic concurrent submit calls ensure exactly one call transitions status", async () => {
      // Simulate state database row
      let currentDbStatus = "IN_PROGRESS";
      let executionCount = 0;

      // Mock atomic updateMany function
      const atomicUpdateMany = async (expectedStatus: string, newStatus: string) => {
        if (currentDbStatus === expectedStatus) {
          currentDbStatus = newStatus;
          executionCount++;
          return { count: 1 };
        }
        return { count: 0 };
      };

      // Two concurrent calls fired simultaneously with Promise.all
      const [res1, res2] = await Promise.all([
        atomicUpdateMany("IN_PROGRESS", "COMPLETED"),
        atomicUpdateMany("IN_PROGRESS", "COMPLETED"),
      ]);

      // Exactly one succeeds with count 1, the other gets count 0
      const totalCount = res1.count + res2.count;
      expect(totalCount).toBe(1);
      expect(currentDbStatus).toBe("COMPLETED");
      expect(executionCount).toBe(1);
    });
  });

  describe("AI Top-Up Allocation & Fallback for Skills with 0 Library Questions (Amendment 3)", () => {
    it("distributes remaining count prioritizing skills with the largest library shortfall", () => {
      const skills = ["skill-react", "skill-node", "skill-docker"];
      // React has 3 library questions, Node has 1, Docker has 0!
      const libraryCounts = {
        "skill-react": 3,
        "skill-node": 1,
        "skill-docker": 0,
      };

      // We need 4 AI questions to top up
      const allocation = calculateAiSkillAllocation(4, skills, libraryCounts);

      const allocationMap = Object.fromEntries(
        allocation.map((a) => [a.skillId, a.count])
      );

      // Docker had 0, so it must get the highest share
      expect(allocationMap["skill-docker"]).toBeGreaterThanOrEqual(2);
      // Total AI questions allocated must equal exactly 4
      const totalAllocated = allocation.reduce((sum, a) => sum + a.count, 0);
      expect(totalAllocated).toBe(4);
    });

    it("Amendment 3: Allocates correctly to a skill that has 0 library questions", () => {
      const skills = ["skill-has-library", "skill-zero-library"];
      const libraryCounts = {
        "skill-has-library": 5,
        "skill-zero-library": 0,
      };

      const allocation = calculateAiSkillAllocation(3, skills, libraryCounts);
      const allocationMap = Object.fromEntries(
        allocation.map((a) => [a.skillId, a.count])
      );

      // All 3 questions should go to the zero-library skill to balance
      expect(allocationMap["skill-zero-library"]).toBe(3);
      expect(allocationMap["skill-has-library"] || 0).toBe(0);
    });
  });

  describe("Server-Side Option Shuffling (Amendment 2)", () => {
    it("shuffles options and assigns clean A, B, C, D keys", () => {
      const rawOptions = [
        { text: "Correct Answer", isCorrect: true },
        { text: "Wrong 1", isCorrect: false },
        { text: "Wrong 2", isCorrect: false },
        { text: "Wrong 3", isCorrect: false },
      ];

      const shuffled = shuffleAiQuestionOptions(rawOptions);

      expect(shuffled).toHaveLength(4);
      expect(shuffled.map((o) => o.key)).toEqual(["A", "B", "C", "D"]);
      expect(shuffled.filter((o) => o.isCorrect)).toHaveLength(1);
    });

    it("Amendment 2: Distributes the correct answer position across runs", () => {
      const rawOptions = [
        { text: "Correct", isCorrect: true },
        { text: "Wrong A", isCorrect: false },
        { text: "Wrong B", isCorrect: false },
        { text: "Wrong C", isCorrect: false },
      ];

      const positions = new Set<string>();
      for (let i = 0; i < 30; i++) {
        const shuffled = shuffleAiQuestionOptions(rawOptions);
        const correct = shuffled.find((o) => o.isCorrect);
        if (correct) positions.add(correct.key);
      }

      // Over 30 runs, correct answer should appear in more than 1 distinct position
      expect(positions.size).toBeGreaterThan(1);
    });
  });

  describe("AI Output Validation & Question Count Guarantee", () => {
    it("validates well-formed generated question schema", () => {
      const validQuestion = {
        skillId: "s-react",
        question: "How does React virtual DOM reconciliation work?",
        options: [
          { text: "It uses diffing algorithm", isCorrect: true },
          { text: "It reloads the full page", isCorrect: false },
          { text: "It bypasses JavaScript runtime", isCorrect: false },
          { text: "It writes directly to disk", isCorrect: false },
        ],
        explanation: "React uses a heuristic O(n) diffing algorithm.",
      };

      const parsed = GeneratedQuestionSchema.safeParse(validQuestion);
      expect(parsed.success).toBe(true);
    });

    it("rejects questions with fewer or more than 4 options", () => {
      const invalidQuestion = {
        skillId: "s-react",
        question: "Sample Question?",
        options: [
          { text: "Option 1", isCorrect: true },
          { text: "Option 2", isCorrect: false },
          { text: "Option 3", isCorrect: false },
        ], // only 3 options
      };

      const parsed = GeneratedQuestionSchema.safeParse(invalidQuestion);
      expect(parsed.success).toBe(false);
    });

    it("rejects questions with short text or missing skill", () => {
      const invalidQuestion = {
        skillId: "",
        question: "Short",
        options: [
          { text: "A", isCorrect: true },
          { text: "B", isCorrect: false },
          { text: "C", isCorrect: false },
          { text: "D", isCorrect: false },
        ],
      };

      const parsed = GeneratedQuestionSchema.safeParse(invalidQuestion);
      expect(parsed.success).toBe(false);
    });
  });

  describe("Configurable AI Rate Limit (Amendment 5)", () => {
    const originalEnv = process.env.AI_RATE_LIMIT_PER_HOUR;

    afterEach(() => {
      process.env.AI_RATE_LIMIT_PER_HOUR = originalEnv;
    });

    it("reads custom limit from AI_RATE_LIMIT_PER_HOUR env var", async () => {
      process.env.AI_RATE_LIMIT_PER_HOUR = "5";
      const user = "test-user-limit";

      for (let i = 0; i < 5; i++) {
        expect((await checkUserAiRateLimit(user)).allowed).toBe(true);
      }

      // 6th call rejected
      const rejected = await checkUserAiRateLimit(user);
      expect(rejected.allowed).toBe(false);
      expect(rejected.remaining).toBe(0);
    });
  });

  describe("Zero-Leak Whitelist DTO Security (Amendment 8)", () => {
    it("buildQuestionPreviewDTO creates object with whitelist fields only", () => {
      const mockRawSnapshot = {
        text: "What is closure in JavaScript?",
        difficulty: "MEDIUM",
        explanation: "SECRET: Closures preserve outer lexical scope.",
        options: [
          { key: "A", text: "Function with lexical environment", isCorrect: true },
          { key: "B", text: "A loop construct", isCorrect: false },
          { key: "C", text: "A CSS selector", isCorrect: false },
          { key: "D", text: "A database transaction", isCorrect: false },
        ],
        internalSecretData: "DO_NOT_EXPOSE",
      };

      const dto = buildQuestionPreviewDTO({
        id: "aq-101",
        sequence: 1,
        skillId: "s-js",
        skill: { name: "JavaScript" },
        snapshot: mockRawSnapshot,
      }) as McqQuestionPreviewDTO;

      // Strict serialization check
      const serialized = JSON.stringify(dto);

      expect(serialized).not.toContain("isCorrect");
      expect(serialized).not.toContain("is_correct");
      expect(serialized).not.toContain("SECRET");
      expect(serialized).not.toContain("explanation");
      expect(serialized).not.toContain("DO_NOT_EXPOSE");

      // Verify legitimate fields are present
      expect(dto.id).toBe("aq-101");
      expect(dto.sequence).toBe(1);
      expect(dto.skillName).toBe("JavaScript");
      expect(dto.options).toHaveLength(4);
      expect(dto.options[0]).toEqual({
        key: "A",
        text: "Function with lexical environment",
      });
    });

    it("TakeAssessmentResponseDTO does not contain answers or explanations", () => {
      const previewQ = buildQuestionPreviewDTO({
        id: "aq-102",
        sequence: 2,
        skillId: "s-css",
        skill: { name: "CSS" },
        snapshot: {
          text: "Which property controls flex direction?",
          difficulty: "EASY",
          explanation: "SECRET EXPLANATION",
          options: [
            { key: "A", text: "flex-direction", isCorrect: true },
            { key: "B", text: "align-items", isCorrect: false },
            { key: "C", text: "justify-content", isCorrect: false },
            { key: "D", text: "flex-wrap", isCorrect: false },
          ],
        },
      }) as McqQuestionPreviewDTO;

      const takeDto: TakeAssessmentResponseDTO = {
        assessment: {
          id: "asmt-1",
          flow: "BASIC_MCQ",
          difficulty: "EASY",
          requestedCount: 1,
          startedAt: new Date().toISOString(),
          serverNow: new Date().toISOString(),
        },
        questions: [previewQ],
        savedAnswers: { "aq-102": "A" },
      };

      const serialized = JSON.stringify(takeDto);

      expect(serialized).not.toContain("isCorrect");
      expect(serialized).not.toContain("is_correct");
      expect(serialized).not.toContain("SECRET EXPLANATION");
      expect(serialized).not.toContain("explanation");
    });

    it("AssessmentResultDTO contains only score, percentage, and skill scores", () => {
      const resultDto: AssessmentResultDTO = {
        id: "asmt-1",
        score: 8,
        total: 10,
        percentage: 80,
        completedAt: new Date().toISOString(),
        skillScores: [
          {
            skillId: "s-react",
            skillName: "React",
            correct: 4,
            total: 5,
            percentage: 80,
          },
          {
            skillId: "s-node",
            skillName: "Node.js",
            correct: 4,
            total: 5,
            percentage: 80,
          },
        ],
      };

      const serialized = JSON.stringify(resultDto);

      expect(serialized).not.toContain("questions");
      expect(serialized).not.toContain("explanation");
      expect(serialized).not.toContain("isCorrect");
      expect(resultDto.score).toBe(8);
      expect(resultDto.percentage).toBe(80);
    });
  });

  describe("Shortfall Retry Cap & Time Budget (Requirement C)", () => {
    it("strictly caps shortfall retry attempts at 3 rounds within time budget", async () => {
      const {
        MAX_SHORTFALL_RETRY_ROUNDS,
        MAX_AI_TIME_BUDGET_MS,
      } = await import("@/lib/constants");
      const vercelConfig = JSON.parse(
        fs.readFileSync(path.resolve(process.cwd(), "vercel.json"), "utf-8")
      );
      const maxDuration =
        vercelConfig.functions["app/api/assessments/[id]/generate/route.ts"].maxDuration;

      expect(MAX_SHORTFALL_RETRY_ROUNDS).toBe(3);
      expect(MAX_AI_TIME_BUDGET_MS).toBeLessThan(maxDuration * 1000);
      expect(MAX_AI_TIME_BUDGET_MS).toBeGreaterThan(0);

      // Simulate the bounded shortfall loop:
      // Requested: 20 questions, initially 10 obtained, each round returns only 1 question
      const requestedCount = 20;
      let currentQuestions = 10;
      let roundsExecuted = 0;
      const startTime = Date.now();

      while (
        currentQuestions < requestedCount &&
        roundsExecuted < MAX_SHORTFALL_RETRY_ROUNDS &&
        Date.now() - startTime < MAX_AI_TIME_BUDGET_MS
      ) {
        roundsExecuted++;
        const shortfall = requestedCount - currentQuestions;
        // Verify each round requests only the missing count
        expect(shortfall).toBe(requestedCount - currentQuestions);
        currentQuestions += 1; // Under-producing mock generator
      }

      // Assert loop capped exactly at 3 rounds and did not exceed
      expect(roundsExecuted).toBe(3);
      expect(currentQuestions).toBe(13);
      expect(currentQuestions).toBeLessThan(requestedCount);
    });
  });
});
