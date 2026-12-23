import { describe, expect, it, vi } from "vitest";
import {
  autoFixAnswerCell,
  decideRowPublishStatus,
  evaluateQuickQualityGate,
  resolveQuickCatalogMatch,
  resolveQuickSkillMatch,
} from "@/lib/admin/imports/quick";
import {
  buildSkippedRowsXlsx,
  detectImportKindFromHeaders,
  neutralizeFormulaCell,
} from "@/lib/admin/imports/columns";
import type {
  CatalogAreaSnapshot,
  CatalogSkillSnapshot,
} from "@/lib/admin/imports/resolve";
import {
  buildImportReasonsCsv,
  getImportSpotCheck,
} from "@/lib/admin/services/quickImport";

const SKILLS: CatalogSkillSnapshot[] = [
  { id: "sk-go", name: "Go", normalizedName: "go", publishStatus: "LIVE", active: true, groupName: "Backend" },
  { id: "sk-node", name: "Node.js", normalizedName: "node.js", publishStatus: "LIVE", active: true, groupName: "Backend" },
  { id: "sk-k8s", name: "Kubernetes", normalizedName: "kubernetes", publishStatus: "LIVE", active: true, groupName: "DevOps" },
  { id: "sk-pg", name: "PostgreSQL", normalizedName: "postgresql", publishStatus: "LIVE", active: true, groupName: "Database" },
  { id: "sk-old", name: "Cobol", normalizedName: "cobol", publishStatus: "DRAFT", active: false, groupName: null },
];

const AREAS: CatalogAreaSnapshot[] = [
  {
    id: "area-cd",
    name: "Cloud & DevOps",
    categoryId: "cat-tech",
    categoryName: "Technology",
    categoryKind: "JOB_TRACK",
    classification: "ROLE_BASED",
    publishStatus: "LIVE",
    active: true,
    displayOrder: 0,
  },
];

describe("One-Click Import Pure Logic (Prompt A2)", () => {
  it("decideRowPublishStatus handles every role, mode, kind, quality gate, and skill state", () => {
    // Add-only always DRAFT
    expect(
      decideRowPublishStatus({
        adminRole: "ADMIN_ADD_ONLY",
        saveAsMode: "ALWAYS_LIVE",
        fileStatusLive: true,
        rowKind: "MCQ",
        qualityGateForcedDraft: false,
        skills: [{ name: "Go", willBeLive: true }],
      }).publishStatus
    ).toBe("DRAFT");

    // Full admin + FOLLOW_FILE + fileStatusLive + MCQ + LIVE skills => LIVE
    expect(
      decideRowPublishStatus({
        adminRole: "ADMIN_FULL",
        saveAsMode: "FOLLOW_FILE",
        fileStatusLive: true,
        rowKind: "MCQ",
        qualityGateForcedDraft: false,
        skills: [{ name: "Go", willBeLive: true }],
      }).publishStatus
    ).toBe("LIVE");

    // Full admin + FOLLOW_FILE + fileStatusLive=false => DRAFT
    expect(
      decideRowPublishStatus({
        adminRole: "ADMIN_FULL",
        saveAsMode: "FOLLOW_FILE",
        fileStatusLive: false,
        rowKind: "MCQ",
        qualityGateForcedDraft: false,
        skills: [{ name: "Go", willBeLive: true }],
      }).publishStatus
    ).toBe("DRAFT");

    // ALWAYS_DRAFT forces DRAFT
    expect(
      decideRowPublishStatus({
        adminRole: "ADMIN_FULL",
        saveAsMode: "ALWAYS_DRAFT",
        fileStatusLive: true,
        rowKind: "MCQ",
        qualityGateForcedDraft: false,
        skills: [{ name: "Go", willBeLive: true }],
      }).publishStatus
    ).toBe("DRAFT");

    // CODING is always DRAFT even when ALWAYS_LIVE
    expect(
      decideRowPublishStatus({
        adminRole: "ADMIN_FULL",
        saveAsMode: "ALWAYS_LIVE",
        fileStatusLive: true,
        rowKind: "CODING",
        qualityGateForcedDraft: false,
        skills: [{ name: "Python", willBeLive: true }],
      }).publishStatus
    ).toBe("DRAFT");

    // Quality gate forces DRAFT
    expect(
      decideRowPublishStatus({
        adminRole: "ADMIN_FULL",
        saveAsMode: "ALWAYS_LIVE",
        fileStatusLive: true,
        rowKind: "MCQ",
        qualityGateForcedDraft: true,
        skills: [{ name: "Go", willBeLive: true }],
      }).publishStatus
    ).toBe("DRAFT");

    // Skill needing review (SIMILAR/collision) forces DRAFT and returns blockingSkillName
    const blocked = decideRowPublishStatus({
      adminRole: "ADMIN_FULL",
      saveAsMode: "ALWAYS_LIVE",
      fileStatusLive: true,
      rowKind: "MCQ",
      qualityGateForcedDraft: false,
      skills: [{ name: "Kubernetess", willBeLive: false, needsReview: true }],
    });
    expect(blocked.publishStatus).toBe("DRAFT");
    expect(blocked.blockingSkillName).toBe("Kubernetess");
  });

  it("evaluateQuickQualityGate triggers on >20% problem rate or >70% single answer letter", () => {
    expect(
      evaluateQuickQualityGate({
        totalNonBlankRows: 100,
        skippedCount: 15,
        autoFixedCount: 5,
        mcqCount: 85,
        answerCounts: { A: 25, B: 20, C: 20, D: 20 },
      }).forcedDraft
    ).toBe(false);

    expect(
      evaluateQuickQualityGate({
        totalNonBlankRows: 100,
        skippedCount: 15,
        autoFixedCount: 6,
        mcqCount: 85,
        answerCounts: { A: 25, B: 20, C: 20, D: 20 },
      }).forcedDraft
    ).toBe(true);

    expect(
      evaluateQuickQualityGate({
        totalNonBlankRows: 20,
        skippedCount: 0,
        autoFixedCount: 0,
        mcqCount: 20,
        answerCounts: { A: 15, B: 2, C: 2, D: 1 },
      }).forcedDraft
    ).toBe(true);

    // Under 20 MCQs does not trigger answer-letter skew gate
    expect(
      evaluateQuickQualityGate({
        totalNonBlankRows: 10,
        skippedCount: 0,
        autoFixedCount: 0,
        mcqCount: 10,
        answerCounts: { A: 10, B: 0, C: 0, D: 0 },
      }).forcedDraft
    ).toBe(false);
  });

  it("autoFixAnswerCell normalizes lowercase, prefixes, and option text", () => {
    const opts = { A: "Goroutine", B: "Channel", C: "Mutex", D: "WaitGroup" };
    expect(autoFixAnswerCell("b", opts)).toMatchObject({ letter: "B", autoFixed: true });
    expect(autoFixAnswerCell("C)", opts)).toMatchObject({ letter: "C", autoFixed: true });
    expect(autoFixAnswerCell("Option D", opts)).toMatchObject({ letter: "D", autoFixed: true });
    expect(autoFixAnswerCell("mutex", opts)).toMatchObject({ letter: "C", autoFixed: true });
    expect(autoFixAnswerCell("A", opts)).toMatchObject({ letter: "A", autoFixed: false });
    expect(autoFixAnswerCell("Unknown", opts)).toMatchObject({ letter: null, autoFixed: false });
  });

  it("resolveQuickSkillMatch and resolveQuickCatalogMatch handle TYPO (dist 1, 6+ chars) vs SIMILAR (dist 2)", () => {
    expect(resolveQuickSkillMatch("Go", SKILLS).status).toBe("EXISTING");
    expect(resolveQuickSkillMatch("NodeJS", SKILLS).status).toBe("ALIAS");
    expect(resolveQuickSkillMatch("Cobol", SKILLS).status).toBe("ARCHIVED_MATCH");
    expect(resolveQuickSkillMatch("Kubernetez", SKILLS)).toMatchObject({
      status: "TYPO",
      needsReview: false,
    });
    expect(resolveQuickSkillMatch("Kubernetxx", SKILLS)).toMatchObject({
      status: "SIMILAR",
      needsReview: true,
    });
    expect(resolveQuickSkillMatch("No.de.js", SKILLS)).toMatchObject({
      status: "COMPACT_COLLISION",
      needsReview: true,
    });
    expect(resolveQuickSkillMatch("GraphQL", SKILLS)).toMatchObject({
      status: "NEW",
      needsReview: false,
    });
    expect(resolveQuickCatalogMatch("DevOps & Cloud", AREAS)).toMatchObject({
      status: "SAME_WORDS",
      needsReview: false,
    });
  });

  it("detectImportKindFromHeaders detects team, underscore, JD, and invalid headers", () => {
    expect(detectImportKindFromHeaders(["Kind", "Question", "OptionA"])).toBe("QUESTIONS");
    expect(detectImportKindFromHeaders(["question_text", "option_a"])).toBe("QUESTIONS");
    expect(detectImportKindFromHeaders(["job_title", "experience_band", "content"])).toBe("JOB_DESCRIPTION");
    expect(detectImportKindFromHeaders(["foo", "bar"])).toBeNull();
  });

  it("neutralizes formula injection in skipped rows Excel export", async () => {
    expect(neutralizeFormulaCell("=cmd|'/C calc'!A0")).toBe("'=cmd|'/C calc'!A0");
    expect(neutralizeFormulaCell("+1+1")).toBe("'+1+1");
    expect(neutralizeFormulaCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(neutralizeFormulaCell("Normal text")).toBe("Normal text");

    const built = await buildSkippedRowsXlsx(["Question"], [
      { rowNumber: 2, cells: ["=1+1"], reason: "Invalid" },
    ]);
    expect(built.truncated).toBe(false);
    expect(built.buffer.byteLength).toBeGreaterThan(100);
  });

  it("getImportSpotCheck returns at most 5 questions and enforces ownership", async () => {
    const db = {
      admin_import_jobs: {
        findUnique: vi.fn(async () => ({
          id: "imp-1",
          admin_user_id: "user-add",
          kind: "QUESTIONS",
        })),
      },
      question: {
        findMany: vi.fn(async () =>
          Array.from({ length: 8 }, (_, i) => ({
            id: `q-${i}`,
            questionText: `Question ${i}?`,
            difficulty: "EASY",
            publish_status: "LIVE",
            questionOptions: [
              { optionKey: "A", text: "One", isCorrect: true },
              { optionKey: "B", text: "Two", isCorrect: false },
              { optionKey: "C", text: "Three", isCorrect: false },
              { optionKey: "D", text: "Four", isCorrect: false },
            ],
          }))
        ),
      },
      codingQuestion: { findMany: vi.fn(async () => []) },
    };

    const otherAddOnly = {
      id: "adm-2",
      userId: "user-other",
      email: "other@example.com",
      name: "Other",
      role: "ADMIN_ADD_ONLY" as const,
    };
    await expect(getImportSpotCheck(otherAddOnly, "imp-1", db as never)).rejects.toMatchObject({
      status: 403,
    });

    const owner = {
      id: "adm-1",
      userId: "user-add",
      email: "add@example.com",
      name: "Add",
      role: "ADMIN_ADD_ONLY" as const,
    };
    const items = await getImportSpotCheck(owner, "imp-1", db as never);
    expect(items).toHaveLength(5);
    expect(items[0].correctOption).toBe("A");
  });

  it("buildImportReasonsCsv neutralizes formula cells", async () => {
    const db = {
      admin_import_jobs: {
        findUnique: vi.fn(async () => ({
          id: "imp-1",
          admin_user_id: "user-full",
          file_name: "test.xlsx",
          summary: {
            skippedReasons: [{ rowNumber: 2, reason: "=HYPERLINK(\"http://evil\")" }],
          },
        })),
      },
    };
    const full = {
      id: "adm-f",
      userId: "user-full",
      email: "full@example.com",
      name: "Full",
      role: "ADMIN_FULL" as const,
    };
    const res = await buildImportReasonsCsv(full, "imp-1", db as never);
    expect(res.csv).toContain("'=HYPERLINK");
  });
});
