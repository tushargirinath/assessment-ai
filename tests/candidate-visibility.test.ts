import { describe, it, expect, vi } from "vitest";
import fs from "fs";
import path from "path";
import {
  isVisible,
  liveCategory,
  liveArea,
  liveJobTitle,
  liveSkill,
  liveMcqQuestion,
  liveCodingQuestion,
  liveLibraryJd,
  candidateJdWhere,
} from "@/lib/catalog/visibility";
import { CATALOG_CACHE_TAGS } from "@/lib/catalog/cache";
import { validateLiveSetupChain } from "@/lib/catalog/queries";
import { selectQuestions } from "@/lib/selection/selectQuestions";
import {
  buildQuestionPreviewDTO,
  buildCodingQuestionTakeDTO,
} from "@/lib/dto/question.dto";

describe("Candidate Visibility & Protection", () => {
  describe("Visibility where-fragment helpers", () => {
    it("isVisible requires publish_status LIVE and active true", () => {
      expect(isVisible).toEqual({ publish_status: "LIVE", active: true });
    });

    it("liveCategory, liveArea, liveJobTitle enforce full parent chain", () => {
      expect(liveCategory).toEqual({ publish_status: "LIVE", active: true });
      expect(liveArea).toEqual({
        publish_status: "LIVE",
        active: true,
        category: { is: liveCategory },
      });
      expect(liveJobTitle).toEqual({
        publish_status: "LIVE",
        active: true,
        areaOfInterest: { is: liveArea },
      });
    });

    it("liveSkill, liveMcqQuestion, and liveCodingQuestion require LIVE + at least one LIVE skill", () => {
      expect(liveSkill).toEqual({ publish_status: "LIVE", active: true });
      expect(liveMcqQuestion).toEqual({
        publish_status: "LIVE",
        active: true,
        questionSkills: { some: { skill: { is: liveSkill } } },
      });
      expect(liveCodingQuestion).toEqual({
        publish_status: "LIVE",
        active: true,
        codingQuestionSkills: { some: { skill: { is: liveSkill } } },
      });
    });

    it("liveLibraryJd and candidateJdWhere isolate private JDs to their creator", () => {
      expect(liveLibraryJd).toEqual({
        publish_status: "LIVE",
        active: true,
        createdByUserId: null,
        jobTitle: { is: liveJobTitle },
      });
      expect(candidateJdWhere("user-123")).toEqual({
        OR: [
          liveLibraryJd,
          {
            createdByUserId: "user-123",
            active: true,
          },
        ],
      });
    });

    it("CATALOG_CACHE_TAGS defines all catalog/library tags", () => {
      expect(Object.values(CATALOG_CACHE_TAGS)).toEqual([
        "catalog:categories",
        "catalog:areas",
        "catalog:job-titles",
        "catalog:skills",
        "catalog:jds",
        "catalog:questions",
      ]);
    });
  });

  describe("Selection engine LIVE skill guard & link-table queries", () => {
    it("excludes a LIVE question whose only skill is DRAFT (never selected, skill never reaches candidate)", async () => {
      const mockDb = {
        skill: {
          findMany: vi.fn().mockResolvedValue([]),
        },
        userQuestionHistory: {
          findMany: vi.fn().mockResolvedValue([]),
        },
        question: {
          findMany: vi.fn().mockResolvedValue([
            // Simulate a row returned with 0 LIVE skills after relation filter
            {
              id: "q-live-draft-skill",
              questionText: "Should not be selected",
              difficulty: "MEDIUM",
              explanation: "Exp",
              questionOptions: [
                { optionKey: "A", text: "1", isCorrect: true, displayOrder: 1 },
                { optionKey: "B", text: "2", isCorrect: false, displayOrder: 2 },
                { optionKey: "C", text: "3", isCorrect: false, displayOrder: 3 },
                { optionKey: "D", text: "4", isCorrect: false, displayOrder: 4 },
              ],
              questionSkills: [], // DRAFT skill filtered out
            },
          ]),
        },
      } as any;

      const result = await selectQuestions(
        {
          userId: "u-1",
          flow: "GENERAL",
          categoryId: "cat-1",
          areaId: "area-1",
          finalSkillIds: [],
          difficulty: "MEDIUM",
          requestedCount: 5,
          kind: "MCQ",
        },
        mockDb
      );

      expect(result.selectedQuestions).toHaveLength(0);
      expect(result.remainingCount).toBe(5);
      // Verify link-table query was used (question_areas, not areaOfInterestId)
      const findArgs = mockDb.question.findMany.mock.calls[0][0];
      expect(findArgs.where.question_areas).toEqual({
        some: { area_of_interest_id: "area-1" },
      });
      expect(findArgs.where.areaOfInterestId).toBeUndefined();
      expect(findArgs.where.questionSkills).toEqual({
        some: { skill: { is: liveSkill } },
      });
    });
  });

  describe("CONFIGURING re-validation & existing-assessment survival", () => {
    it("validateLiveSetupChain returns ok=false when role/category/area/skill is no longer live", async () => {
      const mockDb = {
        category: { findFirst: vi.fn().mockResolvedValue({ id: "c1" }) },
        areaOfInterest: { findFirst: vi.fn().mockResolvedValue({ id: "a1" }) },
        jobTitle: { findFirst: vi.fn().mockResolvedValue(null) }, // archived/draft role
        skill: { count: vi.fn().mockResolvedValue(1) },
      } as any;

      const res = await validateLiveSetupChain(
        {
          categoryId: "c1",
          areaOfInterestId: "a1",
          jobTitleId: "jt1",
          skillIds: ["s1"],
        },
        mockDb
      );

      expect(res.ok).toBe(false);
    });

    it("existing IN_PROGRESS and COMPLETED assessment snapshots build DTOs even if source items are archived", () => {
      const mcqSnapshot = buildQuestionPreviewDTO({
        id: "aq-1",
        sequence: 1,
        kind: "MCQ",
        skillId: "s-archived",
        skill: { name: "Archived Skill" },
        snapshot: {
          text: "Saved snapshot question?",
          difficulty: "MEDIUM",
          options: [
            { key: "A", text: "Yes", isCorrect: true },
            { key: "B", text: "No", isCorrect: false },
          ],
        },
      });
      expect(mcqSnapshot.kind).toBe("MCQ");
      if (mcqSnapshot.kind === "MCQ") {
        expect(mcqSnapshot.text).toBe("Saved snapshot question?");
        expect(mcqSnapshot.skillName).toBe("Archived Skill");
      }

      const codingSnapshot = buildCodingQuestionTakeDTO({
        id: "aq-2",
        sequence: 1,
        skillId: "s-archived",
        skill: { name: "Archived Coding Skill" },
        snapshot: {
          title: "Saved Coding Snapshot",
          problemStatement: "Solve this problem",
          difficulty: "MEDIUM",
          language: "python",
          functionName: "solve",
          starterCode: "def solve(x):\n    pass",
          testCases: [
            { name: "t1", input: [1], expectedOutput: 2, visibility: "PUBLIC" },
            { name: "t2", input: [2], expectedOutput: 3, visibility: "HIDDEN" },
          ],
        },
      });
      expect(codingSnapshot.title).toBe("Saved Coding Snapshot");
      expect(codingSnapshot.publicTestCases).toHaveLength(1);
    });
  });

  describe("Static Guard: No Legacy Question Columns & Explicit Visibility Coverage", () => {
    /**
     * Explicit allowlist of candidate-side files that intentionally query
     * content tables without visibility filters (or delegate directly).
     * Every entry has a one-line reason. Any other file fails this test.
     */
    const ALLOWLIST: Record<string, string> = {
      "app/api/catalog/categories/route.ts":
        "Delegates catalog query to lib/catalog/queries (which enforces liveCategory/liveArea).",
      "app/api/catalog/areas/[slug]/route.ts":
        "Delegates area query to lib/catalog/queries (which enforces liveArea/liveJobTitle).",
      "app/api/catalog/job-titles/[slug]/route.ts":
        "Delegates job title query to lib/catalog/queries (which enforces liveJobTitle).",
      "app/api/skills/search/route.ts":
        "Delegates skill search to lib/catalog/queries (which enforces liveSkill/liveJobTitle).",
      "app/api/assessments/[id]/jds/route.ts":
        "Delegates JD list & CONFIGURING validation to lib/catalog/queries.",
      "app/assessments/[id]/jd/page.tsx":
        "Delegates JD list & CONFIGURING validation to lib/catalog/queries.",
      "app/api/assessments/[id]/skills/route.ts":
        "Reads saved assessmentSkills for an existing assessment; CONFIGURING guard delegates to lib/catalog/queries.",
      "app/assessments/[id]/skills/page.tsx":
        "Reads saved assessmentSkills for an existing assessment; CONFIGURING guard delegates to lib/catalog/queries.",
      "app/api/assessments/[id]/questions/[qid]/replace/route.ts":
        "Reads saved assessmentSkills for an existing assessment and delegates library selection to selectQuestions.",
      "app/assessments/[id]/preview/page.tsx":
        "Reads saved assessmentQuestions snapshots for an existing assessment (must survive unpublish/archive).",
      "app/assessments/[id]/take/page.tsx":
        "Reads saved assessmentQuestions snapshots for an in-progress assessment (must survive unpublish/archive).",
      "app/assessments/[id]/result/page.tsx":
        "Reads saved assessment results for a completed assessment (must survive unpublish/archive).",
      "app/api/assessments/[id]/submit/route.ts":
        "Scores saved assessmentQuestions snapshots on submission (must survive unpublish/archive).",
      "app/api/assessments/[id]/result/route.ts":
        "Returns saved score/report for a completed assessment (must survive unpublish/archive).",
      "app/api/assessments/[id]/report.pdf/route.ts":
        "Generates PDF from saved assessment report (must survive unpublish/archive).",
    };

    const CONTENT_QUERY_REGEX =
      /prisma\.(category|areaOfInterest|jobTitle|skill|jobTitleSkill|jobDescription|jdSkill|question|questionOption|questionSkill|codingQuestion|codingQuestionSkill|codingTestCase)\b/;

    function walkTsFiles(dir: string, acc: string[] = []): string[] {
      if (!fs.existsSync(dir)) return acc;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (
            entry.name === "admin" ||
            entry.name === "node_modules" ||
            entry.name === ".next"
          ) {
            continue;
          }
          walkTsFiles(full, acc);
        } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
          acc.push(full);
        }
      }
      return acc;
    }

    it("no candidate file reads legacy questions.area_of_interest_id or questions.job_title_id or queries content tables without visibility", () => {
      const root = process.cwd();
      const files = [
        ...walkTsFiles(path.join(root, "app")),
        ...walkTsFiles(path.join(root, "lib")),
      ];

      for (const fullPath of files) {
        const rel = path.relative(root, fullPath).replace(/\\/g, "/");
        if (rel === "lib/catalog/visibility.ts" || rel === "lib/catalog/queries.ts") {
          continue;
        }

        const content = fs.readFileSync(fullPath, "utf-8");

        // 1. Legacy question columns must not be read in candidate code
        if (rel === "lib/selection/selectQuestions.ts") {
          expect(content).not.toMatch(/q\.jobTitleId/);
          expect(content).not.toMatch(/q\.areaOfInterestId/);
        }

        // 2. Any file querying a content table must import from lib/catalog/visibility or be explicitly allowlisted
        if (CONTENT_QUERY_REGEX.test(content)) {
          const importsVisibility = content.includes("@/lib/catalog/visibility");
          const isAllowlisted = Boolean(ALLOWLIST[rel]);
          expect(
            importsVisibility || isAllowlisted,
            `${rel} queries content tables without importing @/lib/catalog/visibility or being in ALLOWLIST`
          ).toBe(true);
        }
      }
    });
  });
});
