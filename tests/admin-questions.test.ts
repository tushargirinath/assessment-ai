import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { computeCodingVerificationHash } from "@/lib/admin/questionHash";
import {
  CreateCodingQuestionSchema,
  CreateMcqQuestionSchema,
  isTrapOptionText,
  isValidFunctionName,
  normalizePlainText,
} from "@/lib/admin/validations/questions";
import { buildCodingQuestionTakeDTO } from "@/lib/dto/question.dto";

vi.mock("@/lib/catalog/cache", () => ({
  revalidateCatalog: vi.fn(),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkAdminAiRateLimit: vi.fn(async () => ({ allowed: true })),
  checkAdminCodeRunRateLimits: vi.fn(async () => ({ allowed: true })),
  checkAdminWriteRateLimit: vi.fn(async () => ({ allowed: true })),
}));

vi.mock("@/lib/ai-client", () => ({
  AdminAiCallError: class AdminAiCallError extends Error {
    llmRequestsMade: number;
    constructor(msg: string, llmRequestsMade = 0) {
      super(msg);
      this.llmRequestsMade = llmRequestsMade;
    }
  },
  adminExecuteCoding: vi.fn(),
  adminGenerateQuestions: vi.fn(),
}));

import { revalidateCatalog } from "@/lib/catalog/cache";
import { adminExecuteCoding } from "@/lib/ai-client";
import {
  bulkChangeQuestionStatus,
  changeQuestionStatus,
  createMcqQuestion,
  listQuestions,
  updateCodingQuestion,
  verifyCodingQuestion,
} from "@/lib/admin/services/questions";
import { McqQuestionEditor } from "@/components/admin/McqQuestionEditor";
import { ToastProvider } from "@/components/admin/Toast";

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    refresh: vi.fn(),
  }),
}));

const ADD_ONLY_ADMIN = {
  id: "adm-add",
  userId: "user-add",
  email: "add@example.com",
  name: "Add Only",
  role: "ADMIN_ADD_ONLY" as const,
};

const FULL_ADMIN = {
  id: "adm-full",
  userId: "user-full",
  email: "full@example.com",
  name: "Full Admin",
  role: "ADMIN_FULL" as const,
};

function walkFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      files.push(...walkFiles(full));
    } else if (/\.(ts|tsx)$/.test(e.name)) {
      files.push(full);
    }
  }
  return files;
}

describe("Admin Prompt 8: Static security & DTO guards", () => {
  it("never queries codingQuestion without explicit select outside lib/admin and app/admin", () => {
    const root = process.cwd();
    const targets = [
      ...walkFiles(path.join(root, "app")),
      ...walkFiles(path.join(root, "lib")),
    ].filter((filePath) => {
      const rel = path.relative(root, filePath).replace(/\\/g, "/");
      return !rel.startsWith("app/admin/") && !rel.startsWith("lib/admin/") && !rel.startsWith("app/api/admin/");
    });

    const violations: string[] = [];
    for (const filePath of targets) {
      const content = fs.readFileSync(filePath, "utf8");
      const regex = /\.codingQuestion\.(findMany|findFirst|findUnique)\s*\(\s*\{([\s\S]*?)\}\s*\)/g;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(content)) !== null) {
        const body = match[2];
        if (!/\bselect\s*:/.test(body) || /\binclude\s*:/.test(body)) {
          violations.push(path.relative(root, filePath));
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("candidate coding DTO serialization never includes reference_solution or reference_verified", () => {
    const dto = buildCodingQuestionTakeDTO({
      id: "aq-1",
      sequence: 0,
      skillId: "skill-js",
      snapshot: {
        id: "cq-1",
        title: "Two Sum",
        problemStatement: "Find two numbers that add up to target.",
        difficulty: "EASY",
        language: "javascript",
        functionName: "twoSum",
        starterCode: "function twoSum(nums, target) {}",
        constraints: "2 <= nums.length <= 10^4",
        testCases: [
          {
            id: "tc-1",
            name: "Sample 1",
            input: "[[2,7,11,15],9]",
            expectedOutput: "[0,1]",
            visibility: "PUBLIC",
          },
        ],
      },
    });

    const serialized = JSON.stringify(dto);
    expect(serialized).not.toContain("reference_solution");
    expect(serialized).not.toContain("referenceSolution");
    expect(serialized).not.toContain("reference_verified");
    expect(serialized).not.toContain("referenceVerified");
  });
});

describe("Admin Prompt 8: Validations & verification hash", () => {
  it("normalizePlainText preserves angle brackets like <div> and <script> while rejecting control chars", () => {
    const res = normalizePlainText("What does <div> & <script> do?", {
      min: 5,
      max: 200,
      label: "Question text",
    });
    expect(res).toBe("What does <div> & <script> do?");

    expect(() =>
      normalizePlainText("Bad\u0000text", {
        min: 5,
        max: 200,
        label: "Question text",
      })
    ).toThrow(/control characters/i);
  });

  it("validates MCQ options, distinctness, single correct answer, and trap detection", () => {
    const valid = CreateMcqQuestionSchema.safeParse({
      kind: "MCQ",
      questionText: "Which HTML element defines a division?",
      difficulty: "EASY",
      options: [
        { optionKey: "A", text: "<div>", isCorrect: true },
        { optionKey: "B", text: "<span>", isCorrect: false },
        { optionKey: "C", text: "<p>", isCorrect: false },
        { optionKey: "D", text: "<a>", isCorrect: false },
      ],
      skillIds: ["skill-html"],
    });
    expect(valid.success).toBe(true);

    const dupOpt = CreateMcqQuestionSchema.safeParse({
      questionText: "Which HTML element defines a division?",
      difficulty: "EASY",
      options: [
        { optionKey: "A", text: "<div>", isCorrect: true },
        { optionKey: "B", text: "<DIV>", isCorrect: false },
        { optionKey: "C", text: "<p>", isCorrect: false },
        { optionKey: "D", text: "<a>", isCorrect: false },
      ],
      skillIds: ["skill-html"],
    });
    expect(dupOpt.success).toBe(false);
    expect(isTrapOptionText("All of the above")).toBe(true);
    expect(isTrapOptionText("<div>")).toBe(false);
  });

  it("validates coding schema (2+ PUBLIC, 2+ HIDDEN, JSON array input, function name)", () => {
    expect(isValidFunctionName("two_sum", "python")).toBe(true);
    expect(isValidFunctionName("two$um", "python")).toBe(false);
    expect(isValidFunctionName("two$um", "javascript")).toBe(true);

    const valid = CreateCodingQuestionSchema.safeParse({
      kind: "CODING",
      title: "Sum Two Numbers",
      problemStatement: "Return the sum of two integers a and b.",
      difficulty: "EASY",
      language: "javascript",
      functionName: "sumTwo",
      testCases: [
        { name: "p1", input: "[1, 2]", expectedOutput: "3", visibility: "PUBLIC" },
        { name: "p2", input: "[0, 0]", expectedOutput: "0", visibility: "PUBLIC" },
        { name: "h1", input: "[-1, 5]", expectedOutput: "4", visibility: "HIDDEN" },
        { name: "h2", input: "[10, 20]", expectedOutput: "30", visibility: "HIDDEN" },
      ],
      skillIds: ["skill-js"],
    });
    expect(valid.success).toBe(true);

    const badInput = CreateCodingQuestionSchema.safeParse({
      title: "Sum Two Numbers",
      problemStatement: "Return the sum of two integers a and b.",
      difficulty: "EASY",
      language: "javascript",
      functionName: "sumTwo",
      testCases: [
        { name: "p1", input: "123", expectedOutput: "3", visibility: "PUBLIC" },
        { name: "p2", input: "[0, 0]", expectedOutput: "0", visibility: "PUBLIC" },
        { name: "h1", input: "[-1, 5]", expectedOutput: "4", visibility: "HIDDEN" },
        { name: "h2", input: "[10, 20]", expectedOutput: "30", visibility: "HIDDEN" },
      ],
      skillIds: ["skill-js"],
    });
    expect(badInput.success).toBe(false);
  });

  it("computeCodingVerificationHash is deterministic and invalidates when code/tests change", () => {
    const base = {
      language: "javascript" as const,
      functionName: "add",
      referenceSolution: "function add(a,b){return a+b;}",
      testCases: [
        { name: "t1", input: "[1,2]", expectedOutput: "3", visibility: "PUBLIC" as const, displayOrder: 0 },
      ],
    };
    const h1 = computeCodingVerificationHash(base);
    const h2 = computeCodingVerificationHash({ ...base });
    const h3 = computeCodingVerificationHash({
      ...base,
      referenceSolution: "function add(a,b){return a+b+1;}",
    });
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);
  });
});

describe("Admin Prompt 8: JSX escaping in UI", () => {
  it("escapes <script> and <div> in MCQ preview rather than rendering raw HTML", () => {
    const html = renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(McqQuestionEditor, {
          mode: "create",
          initialQuestion: {
            id: "q-xss",
            kind: "MCQ",
            difficulty: "EASY",
            publishStatus: "DRAFT",
            active: true,
            origin: "MANUAL",
            originLabel: "Written by hand",
            createdBy: "user-full",
            createdByLabel: "Full Admin",
            updatedBy: "user-full",
            updatedByLabel: "Full Admin",
            updatedAt: null,
            publishedAt: null,
            archivedAt: null,
            skills: [],
            areas: [],
            jobTitles: [],
            questionText: "Explain <script>alert(1)</script> inside <div>",
            explanation: null,
            options: [
              { id: "o1", optionKey: "A", text: "<script>bad()</script>", isCorrect: true, displayOrder: 0 },
              { id: "o2", optionKey: "B", text: "<div>ok</div>", isCorrect: false, displayOrder: 1 },
              { id: "o3", optionKey: "C", text: "<span>ok</span>", isCorrect: false, displayOrder: 2 },
              { id: "o4", optionKey: "D", text: "<p>ok</p>", isCorrect: false, displayOrder: 3 },
            ],
            assessmentsUsedCount: 0,
            userHistoryCount: 0,
          },
          filterOptions: { skills: [], areas: [], jobTitles: [] },
          permissions: {
            view: true,
            create: true,
            import: true,
            aiGenerate: true,
            editOwnDraft: true,
            editAny: true,
            publish: true,
            unpublish: true,
            archive: true,
            manageAdmins: true,
            viewAudit: true,
          },
          currentUserId: "user-full",
        })
      )
    );

    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;div&gt;");
    expect(html).not.toContain("<script>alert(1)</script>");
  });
});

describe("Admin Prompt 8: Service permissions, bulk publish, and coding verify", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("blocks ADMIN_ADD_ONLY from publishing or bulk-publishing", async () => {
    const fakeDb = {} as never;
    await expect(
      changeQuestionStatus(
        ADD_ONLY_ADMIN,
        "q-1",
        { action: "PUBLISH", expectedUpdatedAt: null },
        fakeDb
      )
    ).rejects.toMatchObject({ status: 403 });

    await expect(
      bulkChangeQuestionStatus(
        ADD_ONLY_ADMIN,
        { items: [{ id: "q-1", kind: "MCQ" }], action: "PUBLISH" },
        fakeDb
      )
    ).rejects.toMatchObject({ status: 403 });
  });

  it("bulk PUBLISH skips AI-assisted MCQs and unverified coding questions, calling revalidateCatalog once", async () => {
    const fakeTx = {
      question: { update: vi.fn() },
      codingQuestion: { update: vi.fn() },
      admin_audit_log: { create: vi.fn() },
    };
    const fakeDb = {
      $transaction: vi.fn(async (fn: (tx: typeof fakeTx) => Promise<unknown>) =>
        fn(fakeTx)
      ),
      $queryRaw: vi.fn(async () => []),
      question: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
          if (where.id === "q-ai") {
            return {
              id: "q-ai",
              questionText: "AI generated question text here?",
              difficulty: "EASY",
              publish_status: "DRAFT",
              active: true,
              origin: "AI",
              explanation: "Expl",
              created_by: "user-full",
              updated_by: "user-full",
              updated_at: null,
              published_at: null,
              archived_at: null,
              questionOptions: [
                { id: "1", optionKey: "A", text: "1", isCorrect: true, displayOrder: 0 },
                { id: "2", optionKey: "B", text: "2", isCorrect: false, displayOrder: 1 },
                { id: "3", optionKey: "C", text: "3", isCorrect: false, displayOrder: 2 },
                { id: "4", optionKey: "D", text: "4", isCorrect: false, displayOrder: 3 },
              ],
              questionSkills: [
                { skill: { id: "s1", name: "JS", slug: "js", publish_status: "LIVE", active: true } },
              ],
              question_areas: [],
              question_job_titles: [],
            };
          }
          if (where.id === "q-manual") {
            return {
              id: "q-manual",
              questionText: "Manual question text here?",
              difficulty: "EASY",
              publish_status: "DRAFT",
              active: true,
              origin: "MANUAL",
              explanation: "Expl",
              created_by: "user-full",
              updated_by: "user-full",
              updated_at: null,
              published_at: null,
              archived_at: null,
              questionOptions: [
                { id: "1", optionKey: "A", text: "1", isCorrect: true, displayOrder: 0 },
                { id: "2", optionKey: "B", text: "2", isCorrect: false, displayOrder: 1 },
                { id: "3", optionKey: "C", text: "3", isCorrect: false, displayOrder: 2 },
                { id: "4", optionKey: "D", text: "4", isCorrect: false, displayOrder: 3 },
              ],
              questionSkills: [
                { skill: { id: "s1", name: "JS", slug: "js", publish_status: "LIVE", active: true } },
              ],
              question_areas: [],
              question_job_titles: [],
            };
          }
          return null;
        }),
      },
      codingQuestion: {
        findUnique: vi.fn(async ({ where }: { where: { id: string } }) => {
          if (where.id === "cq-unverified") {
            return {
              id: "cq-unverified",
              title: "Add Numbers",
              problemStatement: "Add two numbers and return result.",
              difficulty: "EASY",
              language: "javascript",
              functionName: "add",
              starterCode: null,
              constraints: null,
              publish_status: "DRAFT",
              active: true,
              origin: "MANUAL",
              reference_solution: null,
              reference_verified_hash: null,
              reference_verified_at: null,
              reference_verified_by: null,
              created_by: "user-full",
              updated_by: "user-full",
              updated_at: null,
              published_at: null,
              archived_at: null,
              testCases: [
                { id: "1", name: "p1", input: "[1,2]", expectedOutput: "3", visibility: "PUBLIC", displayOrder: 0 },
                { id: "2", name: "p2", input: "[0,0]", expectedOutput: "0", visibility: "PUBLIC", displayOrder: 1 },
                { id: "3", name: "h1", input: "[2,3]", expectedOutput: "5", visibility: "HIDDEN", displayOrder: 2 },
                { id: "4", name: "h2", input: "[4,5]", expectedOutput: "9", visibility: "HIDDEN", displayOrder: 3 },
              ],
              codingQuestionSkills: [
                { skill: { id: "s1", name: "JS", slug: "js", publish_status: "LIVE", active: true } },
              ],
              coding_question_job_titles: [],
            };
          }
          return null;
        }),
      },
      assessmentQuestion: { count: vi.fn(async () => 0) },
      userQuestionHistory: { count: vi.fn(async () => 0) },
      admin_audit_log: { findMany: vi.fn(async () => []) },
      admins: { findMany: vi.fn(async () => []) },
      profile: { findMany: vi.fn(async () => []) },
    };

    const res = await bulkChangeQuestionStatus(
      FULL_ADMIN,
      {
        action: "PUBLISH",
        items: [
          { id: "q-ai", kind: "MCQ" },
          { id: "cq-unverified", kind: "CODING" },
          { id: "q-manual", kind: "MCQ" },
        ],
      },
      fakeDb as never
    );

    expect(res.changedCount).toBe(1);
    expect(res.results[0]).toMatchObject({
      id: "q-ai",
      ok: false,
      message: "AI-assisted question: review and publish it individually",
    });
    expect(res.results[1].ok).toBe(false);
    expect(res.results[2].ok).toBe(true);
    expect(revalidateCatalog).toHaveBeenCalledTimes(1);
  });

  it("verifyCodingQuestion sends ONE runner request and does not mark verified when runner is unavailable", async () => {
    vi.mocked(adminExecuteCoding).mockRejectedValueOnce(
      new Error("Runner down")
    );

    const fakeDb = {
      codingQuestion: {
        findUnique: vi.fn(async () => ({
          id: "cq-1",
          language: "javascript",
          functionName: "add",
          publish_status: "DRAFT",
          active: true,
          created_by: "user-full",
          reference_solution: "function add(a,b){return a+b;}",
          reference_verified_hash: null,
          testCases: [
            { id: "1", name: "t1", input: "[1,2]", expectedOutput: "3", visibility: "PUBLIC", displayOrder: 0 },
            { id: "2", name: "t2", input: "[2,3]", expectedOutput: "5", visibility: "HIDDEN", displayOrder: 1 },
          ],
        })),
        update: vi.fn(),
      },
      $executeRaw: vi.fn(async () => 1),
      admin_code_daily_usage: {
        findUnique: vi.fn(async () => ({ runs: 0 })),
      },
    };

    const result = await verifyCodingQuestion(
      FULL_ADMIN,
      "cq-1",
      fakeDb as never
    );
    expect(adminExecuteCoding).toHaveBeenCalledTimes(1);
    expect(result.verified).toBe(false);
    expect(result.runnerUnavailable).toBe(true);
    expect(fakeDb.codingQuestion.update).not.toHaveBeenCalled();
  });

  it("allows metadata/link edits on a seed LIVE coding question without reference_solution, but blocks code/test edits", async () => {
    const seedCq = {
      id: "cq-seed",
      title: "Seed Coding Title",
      problemStatement: "Solve the seed coding problem cleanly.",
      difficulty: "MEDIUM",
      language: "javascript",
      functionName: "solve",
      starterCode: null,
      constraints: null,
      publish_status: "LIVE",
      active: true,
      origin: null,
      reference_solution: null,
      reference_verified_hash: null,
      reference_verified_at: null,
      reference_verified_by: null,
      created_by: null,
      updated_by: null,
      updated_at: null,
      published_at: new Date("2025-01-01T00:00:00Z"),
      archived_at: null,
      testCases: [
        { id: "1", name: "p1", input: "[1]", expectedOutput: "1", visibility: "PUBLIC", displayOrder: 0 },
        { id: "2", name: "p2", input: "[2]", expectedOutput: "2", visibility: "PUBLIC", displayOrder: 1 },
        { id: "3", name: "h1", input: "[3]", expectedOutput: "3", visibility: "HIDDEN", displayOrder: 2 },
        { id: "4", name: "h2", input: "[4]", expectedOutput: "4", visibility: "HIDDEN", displayOrder: 3 },
      ],
      codingQuestionSkills: [{ skillId: "s1", skill: { id: "s1", name: "JS", slug: "js", publish_status: "LIVE", active: true } }],
      coding_question_job_titles: [],
    };

    const fakeTx = {
      codingQuestion: { update: vi.fn() },
      admin_audit_log: { create: vi.fn() },
    };
    const fakeDb = {
      $transaction: vi.fn(async (fn: (tx: typeof fakeTx) => Promise<unknown>) => fn(fakeTx)),
      $queryRaw: vi.fn(async () => []),
      codingQuestion: {
        findUnique: vi.fn(async () => seedCq),
      },
      skill: { findMany: vi.fn(async () => [{ id: "s1", active: true, name: "JS" }]) },
      jobTitle: { findMany: vi.fn(async () => []) },
      assessmentQuestion: { count: vi.fn(async () => 0) },
      admin_audit_log: { findMany: vi.fn(async () => []) },
      admins: { findMany: vi.fn(async () => []) },
      profile: { findMany: vi.fn(async () => []) },
    };

    // Metadata edit succeeds without reference solution
    await expect(
      updateCodingQuestion(
        FULL_ADMIN,
        "cq-seed",
        { title: "Seed Coding Title Updated", expectedUpdatedAt: null },
        fakeDb as never
      )
    ).resolves.toBeDefined();

    // Changing functionName without reference solution is blocked
    await expect(
      updateCodingQuestion(
        FULL_ADMIN,
        "cq-seed",
        { functionName: "solveV2", expectedUpdatedAt: null },
        fakeDb as never
      )
    ).rejects.toMatchObject({ status: 400 });
  });

  it("createMcqQuestion creates DRAFT with created_by and never sets legacy columns", async () => {
    const createdData: Record<string, unknown>[] = [];
    const fakeTx = {
      question: {
        create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
          createdData.push(data);
          return data;
        }),
      },
      questionOption: { createMany: vi.fn() },
      questionSkill: { createMany: vi.fn() },
      question_areas: { createMany: vi.fn() },
      question_job_titles: { createMany: vi.fn() },
      admin_audit_log: { create: vi.fn() },
    };

    const fakeDb = {
      $transaction: vi.fn(async (fn: (tx: typeof fakeTx) => Promise<unknown>) => fn(fakeTx)),
      $queryRaw: vi.fn(async () => []),
      skill: { findMany: vi.fn(async () => [{ id: "s1", active: true, name: "JS" }]) },
      areaOfInterest: { findMany: vi.fn(async () => []) },
      jobTitle: { findMany: vi.fn(async () => []) },
      question: {
        findUnique: vi.fn(async () => ({
          id: "q-new",
          questionText: "What is typeof null in JavaScript?",
          difficulty: "EASY",
          publish_status: "DRAFT",
          active: true,
          origin: "MANUAL",
          explanation: null,
          created_by: "user-add",
          updated_by: "user-add",
          updated_at: new Date(),
          published_at: null,
          archived_at: null,
          questionOptions: [],
          questionSkills: [],
          question_areas: [],
          question_job_titles: [],
        })),
      },
      assessmentQuestion: { count: vi.fn(async () => 0) },
      userQuestionHistory: { count: vi.fn(async () => 0) },
      admin_audit_log: { findMany: vi.fn(async () => []) },
      admins: { findMany: vi.fn(async () => []) },
      profile: { findMany: vi.fn(async () => []) },
    };

    await createMcqQuestion(
      ADD_ONLY_ADMIN,
      {
        kind: "MCQ",
        questionText: "What is typeof null in JavaScript?",
        difficulty: "EASY",
        options: [
          { optionKey: "A", text: "object", isCorrect: true },
          { optionKey: "B", text: "null", isCorrect: false },
          { optionKey: "C", text: "undefined", isCorrect: false },
          { optionKey: "D", text: "number", isCorrect: false },
        ],
        skillIds: ["s1"],
      },
      "MANUAL",
      fakeDb as never
    );

    expect(createdData[0]).toMatchObject({
      publish_status: "DRAFT",
      created_by: "user-add",
      origin: "MANUAL",
    });
    expect(createdData[0]).not.toHaveProperty("areaOfInterestId");
    expect(createdData[0]).not.toHaveProperty("jobTitleId");
  });

  it("listQuestions executes a constant number of queries regardless of pageSize (25, 50, 100)", async () => {
    const makeFakeDb = (rowCount: number) => {
      const queries: number[] = [];
      let callIdx = 0;
      return {
        queries,
        db: {
          $queryRaw: vi.fn(async () => {
            queries.push(1);
            callIdx++;
            if (callIdx === 1) {
              return [
                {
                  total_filtered: BigInt(200),
                  all_non_archived: BigInt(200),
                  live_count: BigInt(180),
                  draft_count: BigInt(20),
                  archived_count: BigInt(0),
                },
              ];
            }
            if (callIdx === 2) {
              return Array.from({ length: rowCount }, (_, i) => ({
                id: `q-${i}`,
                kind: i % 2 === 0 ? "MCQ" : "CODING",
                title_or_text: `Question ${i}`,
                difficulty: "EASY",
                publish_status: "LIVE",
                active: true,
                origin: null,
                created_by: null,
                updated_at: null,
                language: i % 2 === 1 ? "javascript" : null,
                function_name: i % 2 === 1 ? "fn" : null,
                reference_solution: null,
                reference_verified_hash: null,
              }));
            }
            return [];
          }),
        },
      };
    };

    const db25 = makeFakeDb(25);
    const db50 = makeFakeDb(50);
    const db100 = makeFakeDb(100);

    await listQuestions(FULL_ADMIN, { page: 1, pageSize: 25 }, db25.db as never);
    await listQuestions(FULL_ADMIN, { page: 1, pageSize: 50 }, db50.db as never);
    await listQuestions(FULL_ADMIN, { page: 1, pageSize: 100 }, db100.db as never);

    expect(db25.queries.length).toBe(5);
    expect(db50.queries.length).toBe(5);
    expect(db100.queries.length).toBe(5);
  });

  it("enforces confirmReviewed on server for AI-origin Go Live", async () => {
    const fakeDb = {
      $queryRaw: vi.fn(async () => []),
      question: {
        findUnique: vi.fn(async () => ({
          id: "q-ai-single",
          questionText: "AI question text for single publish?",
          difficulty: "EASY",
          publish_status: "DRAFT",
          active: true,
          origin: "AI",
          explanation: "Expl",
          created_by: "user-full",
          updated_by: "user-full",
          updated_at: null,
          published_at: null,
          archived_at: null,
          questionOptions: [
            { id: "1", optionKey: "A", text: "1", isCorrect: true, displayOrder: 0 },
            { id: "2", optionKey: "B", text: "2", isCorrect: false, displayOrder: 1 },
            { id: "3", optionKey: "C", text: "3", isCorrect: false, displayOrder: 2 },
            { id: "4", optionKey: "D", text: "4", isCorrect: false, displayOrder: 3 },
          ],
          questionSkills: [
            { skill: { id: "s1", name: "JS", slug: "js", publish_status: "LIVE", active: true } },
          ],
          question_areas: [],
          question_job_titles: [],
        })),
      },
      assessmentQuestion: { count: vi.fn(async () => 0) },
      userQuestionHistory: { count: vi.fn(async () => 0) },
      admin_audit_log: { findMany: vi.fn(async () => []) },
      admins: { findMany: vi.fn(async () => []) },
      profile: { findMany: vi.fn(async () => []) },
    };

    await expect(
      changeQuestionStatus(
        FULL_ADMIN,
        "q-ai-single",
        { kind: "MCQ", action: "PUBLISH", expectedUpdatedAt: null },
        fakeDb as never
      )
    ).rejects.toMatchObject({ status: 400 });
  });

  it("has no dangerouslySetInnerHTML anywhere in app/admin or components/admin", () => {
    const root = process.cwd();
    const files = [
      ...walkFiles(path.join(root, "app", "admin")),
      ...walkFiles(path.join(root, "components", "admin")),
    ];
    const offenders = files.filter((f) =>
      fs.readFileSync(f, "utf8").includes("dangerouslySetInnerHTML")
    );
    expect(offenders).toEqual([]);
  });
});
