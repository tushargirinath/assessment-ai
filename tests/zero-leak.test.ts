import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mockGetUser = vi.fn();
vi.mock("@/lib/auth", () => ({
  getCurrentUser: () => mockGetUser(),
}));

const MCQ_SNAPSHOT = {
  text: "What is 2+2?",
  difficulty: "MEDIUM",
  options: [
    { key: "A", text: "3", is_correct: false, isCorrect: false },
    { key: "B", text: "4", is_correct: true, isCorrect: true },
  ],
  correct_option: "B",
  explanation: "2+2 equals 4 (secret explanation)",
};

const CODING_SNAPSHOT = {
  title: "Sum Two",
  problemStatement: "Return a + b",
  difficulty: "MEDIUM",
  language: "python",
  functionName: "solve",
  starterCode: "def solve(a, b):\n  pass",
  reference_solution: "def solve(a, b): return a + b",
  reference_verified: true,
  testCases: [
    { name: "Public 1", input: [1, 2], expectedOutput: 3, visibility: "PUBLIC" },
    { name: "Hidden 1", input: [20, 22], expectedOutput: "HIDDEN_SECRET_42", visibility: "HIDDEN" },
  ],
};

const mockAssessmentFindUnique = vi.fn();
const mockAssessmentQuestionFindFirst = vi.fn();
const mockUserAnswerFindMany = vi.fn(async () => []);
const mockAssessmentUpdateMany = vi.fn(async () => ({ count: 1 }));

vi.mock("@/lib/db", () => ({
  prisma: {
    assessment: {
      findUnique: (...args: [unknown]) => mockAssessmentFindUnique(...args),
      updateMany: () => mockAssessmentUpdateMany(),
    },
    assessmentQuestion: {
      findFirst: (...args: [unknown]) => mockAssessmentQuestionFindFirst(...args),
    },
    userAnswer: {
      findMany: () => mockUserAnswerFindMany(),
      findFirst: vi.fn(async () => null),
      findUnique: vi.fn(async () => null),
      create: vi.fn(async () => ({})),
      update: vi.fn(async () => ({})),
    },
  },
}));

vi.mock("@/lib/rate-limit", () => ({
  checkUserStartRateLimit: vi.fn(async () => ({ allowed: true, remaining: 59 })),
  checkUserSubmitRateLimit: vi.fn(async () => ({ allowed: true, remaining: 29 })),
  checkUserCodingExecutionRateLimit: vi.fn(async () => ({ allowed: true, remaining: 29 })),
  rateLimitResponse: vi.fn(),
}));

vi.mock("@/lib/assessment-finalizer", () => ({
  isAssessmentExpired: () => false,
  finalizeAssessment: vi.fn(async () => ({
    id: "asmt-1",
    score: 1,
    total: 1,
    percentage: 100,
    completedAt: new Date().toISOString(),
    skillScores: [{ skillId: "sk-1", skillName: "Python", correct: 1, total: 1, percentage: 100 }],
  })),
}));

vi.mock("@/lib/report-service", () => ({
  getOrGenerateAssessmentReport: vi.fn(async () => ({
    summary: "Good",
    strengths: [],
    improvements: [],
    nextSteps: [],
  })),
}));

vi.mock("@/lib/ai-client", () => ({
  aiClient: {
    executeCoding: vi.fn(async () => ({
      results: [{ name: "Public 1", passed: true, actual: 3, expected: 3, runtimeMs: 5 }],
      overallRuntimeMs: 5,
      timedOut: false,
      runnerError: null,
    })),
  },
}));

import { GET as takeGet } from "@/app/api/assessments/[id]/take/route";
import { GET as resultGet } from "@/app/api/assessments/[id]/result/route";
import { POST as startPost } from "@/app/api/assessments/[id]/start/route";
import { POST as submitPost } from "@/app/api/assessments/[id]/submit/route";
import { POST as runPost } from "@/app/api/assessments/[id]/coding/[qid]/run/route";
import { POST as submitCodePost } from "@/app/api/assessments/[id]/coding/[qid]/submit/route";

const FORBIDDEN_KEYS = new Set([
  "is_correct",
  "isCorrect",
  "explanation",
  "correct_option",
  "reference_solution",
  "reference_verified",
]);

function assertNoLeakRecursive(obj: unknown, pathLabel = "root") {
  if (obj === null || obj === undefined) return;
  if (typeof obj === "string") {
    expect(obj, `Hidden expected output leaked at ${pathLabel}`).not.toContain("HIDDEN_SECRET_42");
    expect(obj, `Secret explanation leaked at ${pathLabel}`).not.toContain("secret explanation");
    expect(obj, `Reference solution leaked at ${pathLabel}`).not.toContain("def solve(a, b): return a + b");
    return;
  }
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => assertNoLeakRecursive(item, `${pathLabel}[${idx}]`));
    return;
  }
  if (typeof obj === "object") {
    for (const [k, v] of Object.entries(obj)) {
      // Allow boolean `isCorrect` ONLY on coding submit summary DTO? No, check: coding submit returns passedCount/failedCount/total/isCorrect!
      // For take/result/start/run/MCQ, none of FORBIDDEN_KEYS may appear; for coding submit, isCorrect is the overall boolean on the summary, not on options.
      if (k !== "isCorrect" || pathLabel !== "codingSubmit") {
        expect(FORBIDDEN_KEYS.has(k), `Forbidden key "${k}" leaked at ${pathLabel}`).toBe(false);
      }
      assertNoLeakRecursive(v, `${pathLabel}.${k}`);
    }
  }
}

describe("Generic Recursive Zero-Leak Test Across Candidate APIs", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ id: "cand-1", email: "cand@example.com" });
  });

  it("never leaks answer keys, explanations, reference solutions, or hidden test outputs", async () => {
    // 1. GET /take (MCQ + CODING)
    mockAssessmentFindUnique.mockResolvedValueOnce({
      id: "asmt-1",
      userId: "cand-1",
      status: "IN_PROGRESS",
      mode: "MCQ",
      assessmentQuestions: [
        { id: "aq-1", sequence: 1, kind: "MCQ", skillId: "sk-1", skill: { name: "Math" }, snapshot: MCQ_SNAPSHOT, markedForReview: false },
      ],
    });
    const takeMcqRes = await takeGet(new NextRequest("http://localhost:3000/api/assessments/asmt-1/take"), { params: Promise.resolve({ id: "asmt-1" }) });
    expect(takeMcqRes.status).toBe(200);
    assertNoLeakRecursive(await takeMcqRes.json(), "takeMcq");

    mockAssessmentFindUnique.mockResolvedValueOnce({
      id: "asmt-2",
      userId: "cand-1",
      status: "IN_PROGRESS",
      mode: "CODING",
      assessmentQuestions: [
        { id: "aq-2", sequence: 1, kind: "CODING", skillId: "sk-2", skill: { name: "Python" }, snapshot: CODING_SNAPSHOT, markedForReview: false },
      ],
    });
    const takeCodingRes = await takeGet(new NextRequest("http://localhost:3000/api/assessments/asmt-2/take"), { params: Promise.resolve({ id: "asmt-2" }) });
    expect(takeCodingRes.status).toBe(200);
    assertNoLeakRecursive(await takeCodingRes.json(), "takeCoding");

    // 2. GET /result
    mockAssessmentFindUnique.mockResolvedValueOnce({
      id: "asmt-1",
      userId: "cand-1",
      status: "COMPLETED",
      score: 1,
      total: 1,
      percentage: 100,
      completedAt: new Date(),
      skillScores: [],
      assessmentQuestions: [{ id: "aq-1", snapshot: MCQ_SNAPSHOT }],
    });
    const resultRes = await resultGet(new NextRequest("http://localhost:3000/api/assessments/asmt-1/result"), { params: Promise.resolve({ id: "asmt-1" }) });
    expect(resultRes.status).toBe(200);
    assertNoLeakRecursive(await resultRes.json(), "result");

    // 3. POST /start & POST /submit
    mockAssessmentFindUnique.mockResolvedValueOnce({
      id: "asmt-1",
      userId: "cand-1",
      status: "PREVIEW",
      startedAt: null,
    });
    const startRes = await startPost(new NextRequest("http://localhost:3000/api/assessments/asmt-1/start", { method: "POST" }), { params: Promise.resolve({ id: "asmt-1" }) });
    expect(startRes.status).toBe(200);
    assertNoLeakRecursive(await startRes.json(), "start");

    mockAssessmentFindUnique.mockResolvedValueOnce({
      id: "asmt-1",
      userId: "cand-1",
      status: "IN_PROGRESS",
    });
    const submitRes = await submitPost(new NextRequest("http://localhost:3000/api/assessments/asmt-1/submit", { method: "POST" }), { params: Promise.resolve({ id: "asmt-1" }) });
    expect(submitRes.status).toBe(200);
    assertNoLeakRecursive(await submitRes.json(), "submit");

    // 4. POST /coding/[qid]/run & /submit
    mockAssessmentFindUnique.mockResolvedValueOnce({
      id: "asmt-2",
      userId: "cand-1",
      status: "IN_PROGRESS",
      startedAt: new Date(),
      timeLimitSeconds: 1800,
    });
    mockAssessmentQuestionFindFirst.mockResolvedValueOnce({
      id: "aq-2",
      assessmentId: "asmt-2",
      snapshot: CODING_SNAPSHOT,
    });
    const runRes = await runPost(
      new NextRequest("http://localhost:3000/api/assessments/asmt-2/coding/aq-2/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: "def solve(a, b): return a + b" }),
      }),
      { params: Promise.resolve({ id: "asmt-2", qid: "aq-2" }) }
    );
    expect(runRes.status).toBe(200);
    assertNoLeakRecursive(await runRes.json(), "codingRun");

    mockAssessmentFindUnique.mockResolvedValueOnce({
      id: "asmt-2",
      userId: "cand-1",
      status: "IN_PROGRESS",
      startedAt: new Date(),
      timeLimitSeconds: 1800,
    });
    mockAssessmentQuestionFindFirst.mockResolvedValueOnce({
      id: "aq-2",
      assessmentId: "asmt-2",
      snapshot: CODING_SNAPSHOT,
    });
    const codeSubRes = await submitCodePost(
      new NextRequest("http://localhost:3000/api/assessments/asmt-2/coding/aq-2/submit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: "def solve(a, b): return a + b" }),
      }),
      { params: Promise.resolve({ id: "asmt-2", qid: "aq-2" }) }
    );
    expect(codeSubRes.status).toBe(200);
    assertNoLeakRecursive(await codeSubRes.json(), "codingSubmit");
  });
});
