import { randomInt, randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AdminUser } from "@/lib/admin/auth";
import { can } from "@/lib/admin/permissions";
import { writeAudit } from "@/lib/admin/audit";
import { AdminApiError } from "@/lib/admin/api";
import { revalidateCatalog } from "@/lib/catalog/cache";
import {
  normalizeCatalogName,
  normalizeSkillDisplayName,
  normalizeSkillGroup,
  resolveUniqueSlugAndId,
} from "@/lib/admin/slug";
import {
  buildSkippedRowsXlsx,
  detectImportKindFromHeaders,
  HEADER_ALIASES,
  MAX_IMPORT_ROWS,
  normalizeHeaderKey,
  parseDifficultyVariant,
  parseExperienceBandVariant,
  parseTeamTestList,
} from "@/lib/admin/imports/columns";
import { buildInjectionSafeCsv } from "@/lib/admin/imports/csv";
import {
  getSmartImportCaps,
  isCodingSupportedForSkills,
  parseAssessmentTypeCell,
  type CatalogAreaSnapshot,
  type CatalogCategorySnapshot,
  type CatalogJobTitleSnapshot,
  type CatalogSkillSnapshot,
  type CatalogSnapshot,
} from "@/lib/admin/imports/resolve";
import {
  autoFixAnswerCell,
  decideRowPublishStatus,
  evaluateQuickQualityGate,
  resolveQuickCatalogMatch,
  resolveQuickSkillMatch,
  type SaveAsMode,
  type ShuffleMode,
} from "@/lib/admin/imports/quick";
import {
  CreateCodingQuestionSchema,
  CreateMcqQuestionSchema,
  hasCaseOnlyOptionDuplicates,
  normalizeQuestionForDupCheck,
} from "@/lib/admin/validations/questions";
import {
  CreateJobDescriptionSchema,
  bandToExperienceLevel,
  normalizeJdContent,
} from "@/lib/admin/validations/jobDescriptions";
import { computeMcqCoverageState } from "@/lib/admin/coverage/definitions";
import {
  checkAdminImportRateLimit,
  getAdminImportRateLimitConfig,
} from "@/lib/rate-limit";
import { normalizeSkillName } from "@/lib/skills/normalize";
import {
  computeFileHash,
  parseImportFileBuffer,
  shuffleMcqOptionsCrypto,
} from "@/lib/admin/services/imports";

type TxClient = Prisma.TransactionClient;
type AnyDb = PrismaClient | TxClient;

const CHUNK_SIZE = 100;
const MAX_SKIPPED_XLSX_BYTES = 1024 * 1024; // 1 MB

export interface QuickImportOptions {
  saveAsMode: SaveAsMode;
  defaultJobTitleId?: string;
  defaultCategoryId?: string;
  skipDuplicates?: boolean;
  shuffleMode?: ShuffleMode;
  linkSkillsToJobTitles?: boolean;
  forcePublishNewJobTitles?: boolean;
  importAgain?: boolean;
}

export interface QuickImportMappingNote {
  entityKind: "CATEGORY" | "AREA" | "JOB_TITLE" | "SKILL";
  from: string;
  to: string;
  action: "USED_EXISTING" | "MAPPED" | "CREATED_DRAFT" | "CREATED_LIVE" | "RESTORED" | "USED_JOB_TITLE_AREA";
  reason?: string;
}

export interface QuickImportResultDTO {
  status: "COMPLETED" | "NEEDS_CATEGORY" | "DUPLICATE_FILE";
  jobId?: string;
  previousJobId?: string;
  previousCommittedAt?: string;
  message?: string;
  areaNamesNeedingCategory?: string[];
  categories?: Array<{ id: string; name: string; kind: string }>;
  kind?: "QUESTIONS" | "JOB_DESCRIPTION";
  fileName?: string;
  totalRows?: number;
  importedCount?: number;
  liveCount?: number;
  draftCount?: number;
  skippedCount?: number;
  autoFixedCount?: number;
  codingDraftCount?: number;
  shuffledOptions?: boolean;
  qualityGateReasons?: string[];
  matchedOrCreated?: {
    skills: QuickImportMappingNote[];
    jobTitles: QuickImportMappingNote[];
    areas: QuickImportMappingNote[];
    categories: QuickImportMappingNote[];
  };
  pleaseReview?: Array<{
    entityKind: string;
    name: string;
    reason: string;
  }>;
  notes?: string[];
  skippedReasons?: Array<{ rowNumber: number; reason: string }>;
  skippedXlsxBase64?: string;
  skippedXlsxTruncated?: boolean;
  filterUrl?: string;
  timingsMs?: {
    parseMs: number;
    matchMs: number;
    txMs: number;
    totalMs: number;
  };
}

export interface SpotCheckQuestionDTO {
  id: string;
  kind: "MCQ" | "CODING";
  difficulty: string;
  publishStatus: string;
  text: string;
  options?: Array<{ optionKey: string; text: string; isCorrect: boolean }>;
  correctOption?: string;
  language?: string;
}

async function loadQuickSnapshot(
  kind: "QUESTIONS" | "JOB_DESCRIPTION",
  db: AnyDb
): Promise<{
  snapshot: CatalogSnapshot;
  existingMcqByNorm: Map<string, string>;
  existingCodingByKey: Map<string, string>;
  existingJdByKey: Map<string, string>;
}> {
  const [skills, areas, jobTitles, categories] = await Promise.all([
    db.skill.findMany({
      select: {
        id: true,
        name: true,
        normalizedName: true,
        publish_status: true,
        active: true,
        groupName: true,
      },
    }),
    db.areaOfInterest.findMany({
      select: {
        id: true,
        name: true,
        categoryId: true,
        publish_status: true,
        active: true,
        displayOrder: true,
        assessmentClassification: true,
        category: { select: { name: true, kind: true } },
      },
    }),
    db.jobTitle.findMany({
      select: {
        id: true,
        name: true,
        areaOfInterestId: true,
        assessmentFlow: true,
        publish_status: true,
        active: true,
        created_by: true,
        areaOfInterest: {
          select: { name: true, assessmentClassification: true },
        },
      },
    }),
    db.category.findMany({
      select: {
        id: true,
        name: true,
        kind: true,
        publish_status: true,
        active: true,
        displayOrder: true,
      },
    }),
  ]);

  const existingMcqByNorm = new Map<string, string>();
  const existingCodingByKey = new Map<string, string>();
  const existingJdByKey = new Map<string, string>();

  if (kind === "QUESTIONS") {
    const [mcqs, codings] = await Promise.all([
      db.question.findMany({ select: { id: true, questionText: true } }),
      db.codingQuestion.findMany({ select: { id: true, title: true, functionName: true } }),
    ]);
    for (const q of mcqs) {
      const norm = normalizeQuestionForDupCheck(q.questionText);
      if (!existingMcqByNorm.has(norm)) existingMcqByNorm.set(norm, q.id);
    }
    for (const c of codings) {
      const key = `${normalizeQuestionForDupCheck(c.title)}::${c.functionName.toLowerCase()}`;
      if (!existingCodingByKey.has(key)) existingCodingByKey.set(key, c.id);
    }
  } else {
    const jds = await db.jobDescription.findMany({
      where: { createdByUserId: null },
      select: { id: true, jobTitleId: true, experience_band: true, content: true },
    });
    for (const jd of jds) {
      const norm = normalizeJdContent(jd.content).replace(/\s+/g, " ").toLowerCase();
      const key = `${jd.jobTitleId}::${jd.experience_band ?? "2-5"}::${norm}`;
      if (!existingJdByKey.has(key)) existingJdByKey.set(key, jd.id);
    }
  }

  return {
    snapshot: {
      categories: categories.map((c) => ({
        id: c.id,
        name: c.name,
        kind: c.kind === "TOPIC_TRACK" ? "TOPIC_TRACK" : "JOB_TRACK",
        publishStatus: c.publish_status,
        active: c.active,
        displayOrder: c.displayOrder,
      })),
      areas: areas.map((a) => ({
        id: a.id,
        name: a.name,
        categoryId: a.categoryId,
        categoryName: a.category.name,
        categoryKind: a.category.kind === "TOPIC_TRACK" ? "TOPIC_TRACK" : "JOB_TRACK",
        classification: a.assessmentClassification === "GENERAL" ? "GENERAL" : "ROLE_BASED",
        publishStatus: a.publish_status,
        active: a.active,
        displayOrder: a.displayOrder,
      })),
      jobTitles: jobTitles.map((j) => ({
        id: j.id,
        name: j.name,
        areaId: j.areaOfInterestId,
        areaName: j.areaOfInterest.name,
        areaClassification: j.areaOfInterest.assessmentClassification === "GENERAL" ? "GENERAL" : "ROLE_BASED",
        assessmentFlow:
          j.assessmentFlow === "CODING"
            ? "CODING"
            : j.assessmentFlow === "BASIC_MCQ"
            ? "BASIC_MCQ"
            : "BASIC_SKILLS_MCQ",
        publishStatus: j.publish_status,
        active: j.active,
        createdBy: j.created_by,
      })),
      skills: skills.map((s) => ({
        id: s.id,
        name: s.name,
        normalizedName: s.normalizedName,
        publishStatus: s.publish_status,
        active: s.active,
        groupName: s.groupName,
      })),
    },
    existingMcqByNorm,
    existingCodingByKey,
    existingJdByKey,
  };
}

function inferFunctionName(starterCode: string, language: "javascript" | "python"): string {
  if (language === "python") {
    const m = starterCode.match(/def\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(/);
    if (m) return m[1];
  } else {
    const m = starterCode.match(/function\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\(/);
    if (m) return m[1];
  }
  return "solve";
}

export async function quickImport(
  admin: AdminUser,
  params: {
    fileName: string;
    mimeType?: string;
    buffer: Buffer;
    options: QuickImportOptions;
    enforceRateLimit?: boolean;
  },
  db: AnyDb = prisma
): Promise<QuickImportResultDTO> {
  if (!can(admin.role, "import")) {
    throw new AdminApiError("You do not have permission to import catalog items.", 403);
  }

  const totalStart = Date.now();
  const parseStart = Date.now();
  const fileHash = computeFileHash(params.buffer);

  // Parse as QUESTIONS first to inspect headers (500 max rows)
  const parsed = await parseImportFileBuffer({
    kind: "QUESTIONS",
    fileName: params.fileName,
    mimeType: params.mimeType,
    buffer: params.buffer,
  });

  const detectedKind = detectImportKindFromHeaders(parsed.headers);
  if (!detectedKind) {
    throw new AdminApiError(
      "Could not detect sheet columns. Download the sample Excel file to see the supported headers.",
      400
    );
  }
  if (parsed.rows.length === 0) {
    throw new AdminApiError("The uploaded file has no data rows.", 400);
  }
  if (parsed.rows.length > MAX_IMPORT_ROWS[detectedKind]) {
    throw new AdminApiError(
      `File exceeds the maximum of ${MAX_IMPORT_ROWS[detectedKind]} rows.`,
      400
    );
  }
  const parseMs = Date.now() - parseStart;

  // Validate defaultJobTitleId / defaultCategoryId if provided (reject forged IDs)
  const matchStart = Date.now();
  const loaded = await loadQuickSnapshot(detectedKind, db);
  const { snapshot } = loaded;

  if (params.options.defaultJobTitleId) {
    const jt = snapshot.jobTitles.find((j) => j.id === params.options.defaultJobTitleId);
    if (!jt || !jt.active || jt.areaClassification !== "ROLE_BASED") {
      throw new AdminApiError("Selected default job title does not exist or is archived.", 400);
    }
  }
  if (params.options.defaultCategoryId) {
    const cat = snapshot.categories.find((c) => c.id === params.options.defaultCategoryId);
    if (!cat || !cat.active) {
      throw new AdminApiError("Selected category does not exist or is archived.", 400);
    }
  }

  // Same-file duplicate check (Amendment 9)
  const existingCommitted = await db.admin_import_jobs.findFirst({
    where: {
      admin_user_id: admin.userId,
      kind: detectedKind,
      file_hash: fileHash,
      status: "COMMITTED",
    },
    select: { id: true, committed_at: true },
  });

  if (existingCommitted && !params.options.importAgain) {
    const dateLabel = existingCommitted.committed_at
      ? existingCommitted.committed_at.toISOString().slice(0, 10)
      : "earlier";
    return {
      status: "DUPLICATE_FILE",
      previousJobId: existingCommitted.id,
      previousCommittedAt: existingCommitted.committed_at?.toISOString(),
      fileName: params.fileName,
      message: `This file was imported on ${dateLabel}. Import it again anyway?`,
    };
  }

  // Map headers
  const headerMap = new Map<string, number>();
  const unknownColumns: string[] = [];
  parsed.headers.forEach((rawH, idx) => {
    const trimmed = rawH.trim();
    if (!trimmed) return;
    const canonical = HEADER_ALIASES[normalizeHeaderKey(trimmed)];
    if (canonical) {
      if (!headerMap.has(canonical)) headerMap.set(canonical, idx);
    } else {
      unknownColumns.push(trimmed);
    }
  });
  const getCell = (row: (typeof parsed.rows)[number], col: string) => {
    const idx = headerMap.get(col);
    return idx === undefined ? "" : row.cells[idx] ?? "";
  };

  // Pre-scan distinct tags and check for NEW areas missing a category (Amendment 4: dry run!)
  const caps = getSmartImportCaps();
  const skipDuplicates = params.options.skipDuplicates !== false;
  const saveAsMode: SaveAsMode =
    admin.role === "ADMIN_ADD_ONLY" ? "ALWAYS_DRAFT" : params.options.saveAsMode;

  const skillMeta = new Map<string, { raw: string; match: ReturnType<typeof resolveQuickSkillMatch>; group?: string }>();
  const areaMeta = new Map<string, { raw: string; match: ReturnType<typeof resolveQuickCatalogMatch<CatalogAreaSnapshot>>; coJts: Set<string>; coCat?: string }>();
  const jtMeta = new Map<string, { raw: string; match: ReturnType<typeof resolveQuickCatalogMatch<CatalogJobTitleSnapshot>>; coAreas: Set<string>; coSkills: Set<string>; coFlow?: string }>();
  const catMeta = new Map<string, { raw: string; match: ReturnType<typeof resolveQuickCatalogMatch<CatalogCategorySnapshot>> }>();

  for (const row of parsed.rows) {
    const skills = getCell(row, "skills").split("|").map((s) => s.trim().replace(/\s+/g, " ")).filter(Boolean);
    const areas = getCell(row, "areas").split("|").map((s) => s.trim().replace(/\s+/g, " ")).filter(Boolean);
    const jtsRaw = detectedKind === "JOB_DESCRIPTION" ? getCell(row, "job_title") : getCell(row, "job_titles");
    const jts = jtsRaw.split("|").map((s) => s.trim().replace(/\s+/g, " ")).filter(Boolean);
    const cats = getCell(row, "category").split("|").map((s) => s.trim().replace(/\s+/g, " ")).filter(Boolean);
    const sg = getCell(row, "skill_group").trim() || undefined;
    const at = getCell(row, "assessment_type").trim() || undefined;

    for (const s of skills) {
      if (!skillMeta.has(s)) {
        skillMeta.set(s, { raw: s, match: resolveQuickSkillMatch(s, snapshot.skills), group: sg });
      }
    }
    for (const j of jts) {
      let entry = jtMeta.get(j);
      if (!entry) {
        entry = {
          raw: j,
          match: resolveQuickCatalogMatch(j, snapshot.jobTitles, { pathResolver: (x) => `${x.areaName} > ${x.name}` }),
          coAreas: new Set(),
          coSkills: new Set(),
          coFlow: at,
        };
        jtMeta.set(j, entry);
      }
      for (const a of areas) entry.coAreas.add(a);
      for (const s of skills) entry.coSkills.add(s);
    }
    for (const a of areas) {
      let entry = areaMeta.get(a);
      if (!entry) {
        entry = {
          raw: a,
          match: resolveQuickCatalogMatch(a, snapshot.areas, { pathResolver: (x) => `${x.categoryName} > ${x.name}` }),
          coJts: new Set(),
          coCat: cats[0],
        };
        areaMeta.set(a, entry);
      }
      for (const j of jts) entry.coJts.add(j);
      if (!entry.coCat && cats[0]) entry.coCat = cats[0];
    }
    for (const c of cats) {
      if (!catMeta.has(c)) {
        catMeta.set(c, { raw: c, match: resolveQuickCatalogMatch(c, snapshot.categories) });
      }
    }
  }

  // Check if any NEW area (that is NOT superseded by an existing job title's area) needs a category
  const areasNeedingCategory: string[] = [];
  for (const a of areaMeta.values()) {
    if (a.match.status === "EXISTING" || a.match.status === "SAME_WORDS" || a.match.status === "TYPO" || a.match.status === "ARCHIVED_MATCH") {
      continue;
    }
    const existingCoJt = Array.from(a.coJts)
      .map((jr) => jtMeta.get(jr)?.match.match)
      .find((x): x is CatalogJobTitleSnapshot => Boolean(x));
    if (existingCoJt) continue; // Job title decides the area!
    if (a.coCat || params.options.defaultCategoryId || a.match.similarTo?.categoryId) {
      continue;
    }
    areasNeedingCategory.push(a.raw);
  }

  if (areasNeedingCategory.length > 0) {
    // Amendment 4: dry run — use validate rate limit, write nothing, do NOT consume commit limit!
    if (params.enforceRateLimit !== false) {
      const rl = await checkAdminImportRateLimit(admin.userId, "validate");
      if (!rl.allowed) {
        const { validatePerHour } = getAdminImportRateLimitConfig();
        throw new AdminApiError(
          `Import validation rate limit reached (${validatePerHour} per hour). Please wait and try again.`,
          429
        );
      }
    }
    return {
      status: "NEEDS_CATEGORY",
      message: "Choose a category for the new area(s) in this file before importing.",
      areaNamesNeedingCategory: areasNeedingCategory,
      categories: snapshot.categories
        .filter((c) => c.active)
        .map((c) => ({ id: c.id, name: c.name, kind: c.kind })),
    };
  }

  // Real import consumes commit rate limit
  if (params.enforceRateLimit !== false) {
    const rl = await checkAdminImportRateLimit(admin.userId, "commit");
    if (!rl.allowed) {
      const { commitPerHour } = getAdminImportRateLimitConfig();
      throw new AdminApiError(
        `Import rate limit reached (${commitPerHour} per hour). Please wait before importing again.`,
        429
      );
    }
  }

  // Assign creation caps
  const cappedSkippedRaw = {
    skills: new Set<string>(),
    jobTitles: new Set<string>(),
    areas: new Set<string>(),
    categories: new Set<string>(),
  };
  const newCatsToCreate: Array<{ raw: string; name: string; kind: "JOB_TRACK" | "TOPIC_TRACK"; needsReview: boolean }> = [];
  const newAreasToCreate: Array<{ raw: string; name: string; categoryId?: string; categoryRaw?: string; needsReview: boolean }> = [];
  const newJtsToCreate: Array<{ raw: string; name: string; areaId?: string; areaRaw?: string; flow: "BASIC_MCQ" | "BASIC_SKILLS_MCQ" | "CODING"; needsReview: boolean }> = [];
  const newSkillsToCreate: Array<{ raw: string; name: string; normalizedName: string; group?: string; needsReview: boolean }> = [];

  for (const c of catMeta.values()) {
    if (c.match.status === "NEW" || c.match.status === "SIMILAR") {
      if (newCatsToCreate.length >= caps.categories) {
        cappedSkippedRaw.categories.add(c.raw);
        continue;
      }
      newCatsToCreate.push({
        raw: c.raw,
        name: c.raw,
        kind: "JOB_TRACK",
        needsReview: c.match.needsReview,
      });
    }
  }
  for (const a of areaMeta.values()) {
    if (a.match.status === "NEW" || a.match.status === "SIMILAR") {
      const existingCoJt = Array.from(a.coJts)
        .map((jr) => jtMeta.get(jr)?.match.match)
        .find((x): x is CatalogJobTitleSnapshot => Boolean(x));
      if (existingCoJt) continue; // Job title decides the area!
      if (newAreasToCreate.length >= caps.areas) {
        cappedSkippedRaw.areas.add(a.raw);
        continue;
      }
      const explicitCat = a.coCat ? catMeta.get(a.coCat)?.match.match?.id : undefined;
      newAreasToCreate.push({
        raw: a.raw,
        name: a.raw,
        categoryId: explicitCat ?? params.options.defaultCategoryId ?? a.match.similarTo?.categoryId,
        categoryRaw: explicitCat ? undefined : a.coCat,
        needsReview: a.match.needsReview,
      });
    }
  }
  for (const j of jtMeta.values()) {
    if (j.match.status === "NEW" || j.match.status === "SIMILAR") {
      if (newJtsToCreate.length >= caps.jobTitles) {
        cappedSkippedRaw.jobTitles.add(j.raw);
        continue;
      }
      const coAreaRaw = Array.from(j.coAreas)[0];
      const existingArea = coAreaRaw ? areaMeta.get(coAreaRaw)?.match.match : undefined;
      const parsedFlow = parseAssessmentTypeCell(j.coFlow) ?? "BASIC_SKILLS_MCQ";
      const safeFlow =
        parsedFlow === "CODING" && !isCodingSupportedForSkills(Array.from(j.coSkills))
          ? "BASIC_SKILLS_MCQ"
          : parsedFlow;
      newJtsToCreate.push({
        raw: j.raw,
        name: j.raw,
        areaId: existingArea?.id,
        areaRaw: existingArea ? undefined : coAreaRaw,
        flow: safeFlow,
        needsReview: j.match.needsReview,
      });
    }
  }
  for (const s of skillMeta.values()) {
    if (
      s.match.status === "NEW" ||
      s.match.status === "SIMILAR" ||
      s.match.status === "COMPACT_COLLISION"
    ) {
      if (newSkillsToCreate.length >= caps.skills) {
        cappedSkippedRaw.skills.add(s.raw);
        continue;
      }
      newSkillsToCreate.push({
        raw: s.raw,
        name: s.raw,
        normalizedName: normalizeSkillName(s.raw),
        group: s.group,
        needsReview: s.match.needsReview,
      });
    }
  }

  // Row parsing + auto-fix + skip collection
  interface PreparedQuickMcq {
    rowNumber: number;
    questionText: string;
    difficulty: "EASY" | "MEDIUM" | "HARD";
    explanation: string | null;
    options: Array<{ optionKey: "A" | "B" | "C" | "D"; text: string; isCorrect: boolean }>;
    skillKeys: string[];
    areaKeys: string[];
    jtKeys: string[];
    fileStatusLive: boolean;
    autoFixed: boolean;
  }
  interface PreparedQuickCoding {
    rowNumber: number;
    title: string;
    problemStatement: string;
    difficulty: "EASY" | "MEDIUM" | "HARD";
    language: "javascript" | "python";
    functionName: string;
    starterCode: string | null;
    constraints: string | null;
    referenceSolution: string | null;
    testCases: Array<{ name?: string; input: string; expectedOutput: string; visibility: "PUBLIC" | "HIDDEN" }>;
    skillKeys: string[];
    jtKeys: string[];
  }
  interface PreparedQuickJd {
    rowNumber: number;
    jtKey: string;
    title: string;
    content: string;
    experienceBand: "0-2" | "2-5" | "5+";
    experienceLevel: "JUNIOR" | "MID" | "SENIOR";
    skillKeys: string[];
  }

  const skippedRows: Array<{ rowNumber: number; cells: string[]; reason: string }> = [];
  const preparedMcqs: PreparedQuickMcq[] = [];
  const preparedCodings: PreparedQuickCoding[] = [];
  const preparedJds: PreparedQuickJd[] = [];
  const seenMcqNorm = new Map<string, number>();
  const seenCodingKey = new Map<string, number>();
  const seenJdKey = new Map<string, number>();
  const answerCounts: Record<"A" | "B" | "C" | "D", number> = { A: 0, B: 0, C: 0, D: 0 };
  const notesSet = new Set<string>();
  let autoFixedCount = 0;

  if (admin.role === "ADMIN_ADD_ONLY") {
    notesSet.add("Add-only admins save all imports as drafts. A full admin can publish them later.");
  }

  for (const row of parsed.rows) {
    const statusRaw = getCell(row, "status").trim().toUpperCase();
    const fileStatusLive = statusRaw === "LIVE";

    if (detectedKind === "QUESTIONS") {
      const kRaw = getCell(row, "kind").trim().toUpperCase();
      const rowKind: "MCQ" | "CODING" | null = !kRaw || kRaw === "MCQ" ? "MCQ" : kRaw === "CODING" ? "CODING" : null;
      if (!rowKind) {
        skippedRows.push({ rowNumber: row.rowNumber, cells: row.cells, reason: `Unsupported Kind "${kRaw}".` });
        continue;
      }

      const rawSkills = getCell(row, "skills").split("|").map((s) => s.trim().replace(/\s+/g, " ")).filter(Boolean);
      const rawAreas = getCell(row, "areas").split("|").map((s) => s.trim().replace(/\s+/g, " ")).filter(Boolean);
      const rawJts = getCell(row, "job_titles").split("|").map((s) => s.trim().replace(/\s+/g, " ")).filter(Boolean);

      if (rawSkills.length === 0 && rawJts.length === 0 && !params.options.defaultJobTitleId) {
        skippedRows.push({ rowNumber: row.rowNumber, cells: row.cells, reason: "Missing both skill and job title." });
        continue;
      }
      if (rawSkills.some((s) => cappedSkippedRaw.skills.has(s))) {
        skippedRows.push({ rowNumber: row.rowNumber, cells: row.cells, reason: "Too many new skills in one file; split the file." });
        continue;
      }
      if (rawJts.some((j) => cappedSkippedRaw.jobTitles.has(j))) {
        skippedRows.push({ rowNumber: row.rowNumber, cells: row.cells, reason: "Too many new job titles in one file; split the file." });
        continue;
      }
      if (rawAreas.some((a) => cappedSkippedRaw.areas.has(a))) {
        skippedRows.push({ rowNumber: row.rowNumber, cells: row.cells, reason: "Too many new areas in one file; split the file." });
        continue;
      }

      let rowAutoFixed = false;
      const diffRaw = getCell(row, "difficulty").trim();
      let difficulty = parseDifficultyVariant(diffRaw);
      if (!difficulty) {
        difficulty = "MEDIUM";
        rowAutoFixed = true;
        notesSet.add("Missing or unrecognized difficulty values were set to Medium.");
      }

      if (rowKind === "MCQ") {
        const qText = getCell(row, "question_text").trim();
        const optA = getCell(row, "option_a").trim();
        const optB = getCell(row, "option_b").trim();
        const optC = getCell(row, "option_c").trim();
        const optD = getCell(row, "option_d").trim();
        const ansFix = autoFixAnswerCell(getCell(row, "correct_option"), { A: optA, B: optB, C: optC, D: optD });
        if (ansFix.autoFixed) rowAutoFixed = true;
        if (!ansFix.letter) {
          skippedRows.push({ rowNumber: row.rowNumber, cells: row.cells, reason: "No valid correct answer (use A, B, C, D or option text)." });
          continue;
        }
        const options = [
          { optionKey: "A" as const, text: optA, isCorrect: ansFix.letter === "A" },
          { optionKey: "B" as const, text: optB, isCorrect: ansFix.letter === "B" },
          { optionKey: "C" as const, text: optC, isCorrect: ansFix.letter === "C" },
          { optionKey: "D" as const, text: optD, isCorrect: ansFix.letter === "D" },
        ];
        const zodRes = CreateMcqQuestionSchema.safeParse({
          kind: "MCQ",
          questionText: qText,
          difficulty,
          explanation: getCell(row, "explanation").trim() || null,
          options,
          skillIds: rawSkills.length > 0 ? rawSkills : ["__fallback__"],
          areaIds: [],
          jobTitleIds: [],
          origin: "MANUAL",
        });
        if (!zodRes.success) {
          skippedRows.push({ rowNumber: row.rowNumber, cells: row.cells, reason: zodRes.error.errors[0]?.message || "Invalid MCQ row." });
          continue;
        }
        if (hasCaseOnlyOptionDuplicates(zodRes.data.options)) {
          notesSet.add("Some MCQs have options that differ only by letter case (kept as valid).");
        }
        const norm = normalizeQuestionForDupCheck(zodRes.data.questionText);
        if (seenMcqNorm.has(norm)) {
          skippedRows.push({ rowNumber: row.rowNumber, cells: row.cells, reason: `Duplicate question in file (same as row ${seenMcqNorm.get(norm)}).` });
          continue;
        }
        seenMcqNorm.set(norm, row.rowNumber);
        if (skipDuplicates && loaded.existingMcqByNorm.has(norm)) {
          skippedRows.push({ rowNumber: row.rowNumber, cells: row.cells, reason: "Already exists in the question library." });
          continue;
        }
        if (rowAutoFixed) autoFixedCount++;
        answerCounts[ansFix.letter]++;
        preparedMcqs.push({
          rowNumber: row.rowNumber,
          questionText: zodRes.data.questionText,
          difficulty: zodRes.data.difficulty,
          explanation: zodRes.data.explanation ?? null,
          options: zodRes.data.options,
          skillKeys: rawSkills,
          areaKeys: rawAreas,
          jtKeys: rawJts,
          fileStatusLive,
          autoFixed: rowAutoFixed,
        });
      } else {
        // CODING
        const starterCode = getCell(row, "starter_code");
        const langRaw = getCell(row, "language").trim().toLowerCase();
        const language: "javascript" | "python" | null =
          langRaw === "python" || langRaw === "py"
            ? "python"
            : langRaw === "javascript" || langRaw === "js" || (!langRaw && /function\s+\w+/.test(starterCode))
            ? "javascript"
            : !langRaw && /def\s+\w+/.test(starterCode)
            ? "python"
            : null;
        if (!language) {
          skippedRows.push({ rowNumber: row.rowNumber, cells: row.cells, reason: "Unsupported coding language (use JavaScript or Python)." });
          continue;
        }
        const shownRes = parseTeamTestList(getCell(row, "shown_tests"), "PUBLIC", "ShownTests");
        const hiddenRes = parseTeamTestList(getCell(row, "hidden_tests"), "HIDDEN", "HiddenTests");
        const testCases = [
          ...("tests" in shownRes ? shownRes.tests : []),
          ...("tests" in hiddenRes ? hiddenRes.tests : []),
        ].map((tc) => ({
          ...tc,
          name: tc.name ?? undefined,
        }));
        if (testCases.length === 0) {
          skippedRows.push({ rowNumber: row.rowNumber, cells: row.cells, reason: "Coding row needs at least one valid ShownTests or HiddenTests case." });
          continue;
        }
        const qText = getCell(row, "question_text").trim();
        const title = getCell(row, "title").trim() || qText.slice(0, 80);
        const fnName = getCell(row, "function_name").trim() || inferFunctionName(starterCode, language);
        const zodRes = CreateCodingQuestionSchema.safeParse({
          kind: "CODING",
          title,
          problemStatement: getCell(row, "problem_statement").trim() || qText,
          difficulty,
          language,
          functionName: fnName,
          starterCode: starterCode.trim() ? starterCode : null,
          constraints: getCell(row, "constraints").trim() || null,
          referenceSolution: getCell(row, "reference_solution").trim() || null,
          testCases,
          skillIds: rawSkills.length > 0 ? rawSkills : ["__fallback__"],
          jobTitleIds: [],
        });
        if (!zodRes.success) {
          skippedRows.push({ rowNumber: row.rowNumber, cells: row.cells, reason: zodRes.error.errors[0]?.message || "Invalid coding row." });
          continue;
        }
        const dupKey = `${normalizeQuestionForDupCheck(zodRes.data.title)}::${zodRes.data.functionName.toLowerCase()}`;
        if (seenCodingKey.has(dupKey)) {
          skippedRows.push({ rowNumber: row.rowNumber, cells: row.cells, reason: `Duplicate coding question in file (row ${seenCodingKey.get(dupKey)}).` });
          continue;
        }
        seenCodingKey.set(dupKey, row.rowNumber);
        if (skipDuplicates && loaded.existingCodingByKey.has(dupKey)) {
          skippedRows.push({ rowNumber: row.rowNumber, cells: row.cells, reason: "Already exists in the coding library." });
          continue;
        }
        preparedCodings.push({
          rowNumber: row.rowNumber,
          title: zodRes.data.title,
          problemStatement: zodRes.data.problemStatement,
          difficulty: zodRes.data.difficulty,
          language: zodRes.data.language,
          functionName: zodRes.data.functionName,
          starterCode: zodRes.data.starterCode ?? null,
          constraints: zodRes.data.constraints ?? null,
          referenceSolution: zodRes.data.referenceSolution ?? null,
          testCases: zodRes.data.testCases.map((tc) => ({
            ...tc,
            name: tc.name ?? undefined,
          })),
          skillKeys: rawSkills,
          jtKeys: rawJts,
        });
      }
    } else {
      // JOB_DESCRIPTION
      const jtRaw = getCell(row, "job_title").trim();
      const content = getCell(row, "content").trim();
      const titleRaw = getCell(row, "title").trim();
      const bandRes = parseExperienceBandVariant(getCell(row, "experience_band"));
      const band = "band" in bandRes ? bandRes.band : "2-5";
      if (!jtRaw && !params.options.defaultJobTitleId) {
        skippedRows.push({ rowNumber: row.rowNumber, cells: row.cells, reason: "Missing job title." });
        continue;
      }
      const rawSkills = getCell(row, "skills").split("|").map((s) => s.trim()).filter(Boolean);
      const zodRes = CreateJobDescriptionSchema.safeParse({
        title: titleRaw || `${jtRaw || "Job"} - ${band}`,
        content,
        experienceBand: band,
        origin: "MANUAL",
        skillIds: rawSkills.slice(0, 30),
      });
      if (!zodRes.success) {
        skippedRows.push({ rowNumber: row.rowNumber, cells: row.cells, reason: zodRes.error.errors[0]?.message || "Invalid job description row." });
        continue;
      }
      const normKey = `${jtRaw || params.options.defaultJobTitleId}::${band}::${normalizeJdContent(zodRes.data.content).replace(/\s+/g, " ").toLowerCase()}`;
      if (seenJdKey.has(normKey)) {
        skippedRows.push({ rowNumber: row.rowNumber, cells: row.cells, reason: "Duplicate job description in file." });
        continue;
      }
      seenJdKey.set(normKey, row.rowNumber);
      preparedJds.push({
        rowNumber: row.rowNumber,
        jtKey: jtRaw,
        title: zodRes.data.title,
        content: zodRes.data.content,
        experienceBand: band,
        experienceLevel: bandToExperienceLevel(band),
        skillKeys: rawSkills,
      });
    }
  }

  // Quality gate (Amendment 1)
  const qualityGate = evaluateQuickQualityGate({
    totalNonBlankRows: parsed.rows.length,
    skippedCount: skippedRows.length,
    autoFixedCount,
    mcqCount: preparedMcqs.length,
    answerCounts,
  });

  // Shuffle mode decision
  const mcqSkewed =
    preparedMcqs.length >= 20 &&
    (["A", "B", "C", "D"] as const).some(
      (k) => answerCounts[k] === 0 || answerCounts[k] / preparedMcqs.length > 0.45
    );
  const shuffleMode = params.options.shuffleMode ?? "AUTO";
  const shouldShuffle =
    shuffleMode === "ON" || (shuffleMode === "AUTO" && mcqSkewed);
  if (shouldShuffle && shuffleMode === "AUTO") {
    notesSet.add("Answer order A–D was shuffled automatically because the correct letters were skewed.");
  }
  if (preparedCodings.length > 0) {
    notesSet.add(`${preparedCodings.length} coding question(s) were saved as drafts (verify them in the code runner before going live).`);
  }
  if (unknownColumns.length > 0) {
    notesSet.add(`Ignored unknown columns: ${unknownColumns.join(", ")}.`);
  }

  const matchMs = Date.now() - matchStart;

  // Build skipped Excel in memory (Amendment 3: do NOT store original row content in DB!)
  let skippedXlsxBase64: string | undefined;
  let skippedXlsxTruncated = false;
  if (skippedRows.length > 0) {
    const built = await buildSkippedRowsXlsx(parsed.headers, skippedRows);
    skippedXlsxTruncated = built.truncated;
    if (built.buffer.byteLength <= MAX_SKIPPED_XLSX_BYTES) {
      skippedXlsxBase64 = built.buffer.toString("base64");
    } else {
      skippedXlsxTruncated = true;
    }
  }

  // Commit in ONE transaction
  const txStart = Date.now();
  const jobId = `imp-${randomUUID().slice(0, 12)}`;
  const now = new Date();
  const storedFileHash = existingCommitted && params.options.importAgain ? `${fileHash}:again:${jobId}` : fileHash;

  const matchedSkillsNotes: QuickImportMappingNote[] = [];
  const matchedJtNotes: QuickImportMappingNote[] = [];
  const matchedAreaNotes: QuickImportMappingNote[] = [];
  const matchedCatNotes: QuickImportMappingNote[] = [];
  const pleaseReview: Array<{ entityKind: string; name: string; reason: string }> = [];

  const createdCategoryIds: string[] = [];
  const createdAreaIds: string[] = [];
  const createdJobTitleIds: string[] = [];
  const createdSkillIds: string[] = [];
  const createdQuestionIds: string[] = [];
  const createdCodingIds: string[] = [];
  const createdJdIds: string[] = [];
  const usedCategoryIds = new Set<string>();
  const usedAreaIds = new Set<string>();
  const usedJobTitleIds = new Set<string>();
  const usedSkillIds = new Set<string>();

  const skillIdByRaw = new Map<string, string>();
  const skillStateByRaw = new Map<string, { name: string; willBeLive: boolean; needsReview: boolean }>();
  const areaIdByRaw = new Map<string, string>();
  const jtIdByRaw = new Map<string, string>();
  const catIdByRaw = new Map<string, string>();

  let liveCount = 0;
  let draftCount = 0;
  const draftBySkillReason = new Map<string, number>();

  const wantsFileLive =
    admin.role === "ADMIN_FULL" &&
    !qualityGate.forcedDraft &&
    (saveAsMode === "ALWAYS_LIVE" ||
      (saveAsMode === "FOLLOW_FILE" &&
        preparedMcqs.some((m) => m.fileStatusLive)));

  const runTx = async (tx: TxClient) => {
    await tx.admin_import_jobs.create({
      data: {
        id: jobId,
        admin_user_id: admin.userId,
        kind: detectedKind,
        file_name: params.fileName.slice(0, 255),
        file_hash: storedFileHash,
        status: "COMMITTED",
        total_rows: parsed.rows.length,
        valid_rows: preparedMcqs.length + preparedCodings.length + preparedJds.length,
        error_rows: skippedRows.length,
        created_count: 0,
        options: params.options as unknown as Prisma.InputJsonValue,
        summary: {},
        committed_at: now,
      },
    });

    // 1. Existing, mapped, and restored categories
    for (const c of catMeta.values()) {
      if (c.match.match) {
        catIdByRaw.set(c.raw, c.match.match.id);
        usedCategoryIds.add(c.match.match.id);
        if (!c.match.match.active) {
          await tx.category.update({
            where: { id: c.match.match.id },
            data: { active: true, publish_status: "DRAFT", updated_by: admin.userId, updated_at: now },
          });
          matchedCatNotes.push({ entityKind: "CATEGORY", from: c.raw, to: c.match.match.name, action: "RESTORED" });
          await writeAudit(tx, { adminUserId: admin.userId, action: "RESTORE", entityType: "CATEGORY", entityId: c.match.match.id, after: { active: true, publishStatus: "DRAFT", source: "one-click import", importJobId: jobId } });
        } else {
          matchedCatNotes.push({
            entityKind: "CATEGORY",
            from: c.raw,
            to: c.match.match.name,
            action: c.match.status === "EXISTING" ? "USED_EXISTING" : "MAPPED",
          });
        }
      }
    }
    let nextCatOrder = snapshot.categories.reduce((m, c) => Math.max(m, c.displayOrder), -1) + 1;
    for (const nc of newCatsToCreate) {
      const cleanName = normalizeCatalogName(nc.name);
      const { slug, id } = await resolveUniqueSlugAndId(tx, "category", cleanName, "cat");
      const pubStatus = wantsFileLive && !nc.needsReview ? "LIVE" : "DRAFT";
      await tx.category.create({
        data: {
          id,
          name: cleanName,
          slug,
          kind: nc.kind,
          displayOrder: nextCatOrder++,
          publish_status: pubStatus,
          published_at: pubStatus === "LIVE" ? now : null,
          published_by: pubStatus === "LIVE" ? admin.userId : null,
          active: true,
          created_by: admin.userId,
          updated_by: admin.userId,
          updated_at: now,
        },
      });
      catIdByRaw.set(nc.raw, id);
      createdCategoryIds.push(id);
      matchedCatNotes.push({
        entityKind: "CATEGORY",
        from: nc.raw,
        to: cleanName,
        action: pubStatus === "LIVE" ? "CREATED_LIVE" : "CREATED_DRAFT",
      });
      if (nc.needsReview) {
        pleaseReview.push({ entityKind: "Category", name: cleanName, reason: "Created as draft because it looks similar to an existing category." });
      }
      await writeAudit(tx, { adminUserId: admin.userId, action: "CREATE", entityType: "CATEGORY", entityId: id, after: { name: cleanName, publishStatus: pubStatus, source: "one-click import", importJobId: jobId } });
    }

    // 2. Areas
    for (const a of areaMeta.values()) {
      const existingCoJt = Array.from(a.coJts)
        .map((jr) => jtMeta.get(jr)?.match.match)
        .find((x): x is CatalogJobTitleSnapshot => Boolean(x));
      if (a.match.match) {
        areaIdByRaw.set(a.raw, a.match.match.id);
        usedAreaIds.add(a.match.match.id);
        if (!a.match.match.active) {
          await tx.areaOfInterest.update({
            where: { id: a.match.match.id },
            data: { active: true, publish_status: "DRAFT", updated_by: admin.userId, updated_at: now },
          });
          matchedAreaNotes.push({ entityKind: "AREA", from: a.raw, to: a.match.match.name, action: "RESTORED" });
          await writeAudit(tx, { adminUserId: admin.userId, action: "RESTORE", entityType: "AREA", entityId: a.match.match.id, after: { active: true, publishStatus: "DRAFT", source: "one-click import", importJobId: jobId } });
        } else {
          matchedAreaNotes.push({
            entityKind: "AREA",
            from: a.raw,
            to: a.match.match.name,
            action: a.match.status === "EXISTING" ? "USED_EXISTING" : "MAPPED",
          });
        }
      } else if (existingCoJt) {
        areaIdByRaw.set(a.raw, existingCoJt.areaId);
        usedAreaIds.add(existingCoJt.areaId);
        matchedAreaNotes.push({
          entityKind: "AREA",
          from: a.raw,
          to: existingCoJt.areaName,
          action: "USED_JOB_TITLE_AREA",
          reason: `Used the job title's area (${existingCoJt.areaName})`,
        });
      }
    }
    let nextAreaOrder = snapshot.areas.reduce((m, a) => Math.max(m, a.displayOrder), -1) + 1;
    for (const na of newAreasToCreate) {
      const cleanName = normalizeCatalogName(na.name);
      const catId = na.categoryId ?? (na.categoryRaw ? catIdByRaw.get(na.categoryRaw) : undefined) ?? params.options.defaultCategoryId;
      if (!catId) continue;
      const parentCat = snapshot.categories.find((c) => c.id === catId);
      const classification = parentCat?.kind === "TOPIC_TRACK" ? "GENERAL" : "ROLE_BASED";
      const { slug, id } = await resolveUniqueSlugAndId(tx, "areaOfInterest", cleanName, "area");
      const pubStatus = wantsFileLive && !na.needsReview && (!parentCat || parentCat.publishStatus === "LIVE" || createdCategoryIds.includes(catId)) ? "LIVE" : "DRAFT";
      await tx.areaOfInterest.create({
        data: {
          id,
          name: cleanName,
          slug,
          categoryId: catId,
          assessmentClassification: classification,
          displayOrder: nextAreaOrder++,
          publish_status: pubStatus,
          published_at: pubStatus === "LIVE" ? now : null,
          published_by: pubStatus === "LIVE" ? admin.userId : null,
          active: true,
          created_by: admin.userId,
          updated_by: admin.userId,
          updated_at: now,
        },
      });
      areaIdByRaw.set(na.raw, id);
      createdAreaIds.push(id);
      matchedAreaNotes.push({
        entityKind: "AREA",
        from: na.raw,
        to: cleanName,
        action: pubStatus === "LIVE" ? "CREATED_LIVE" : "CREATED_DRAFT",
      });
      if (na.needsReview) {
        pleaseReview.push({ entityKind: "Area", name: cleanName, reason: "Created as draft because it looks similar to an existing area." });
      }
      await writeAudit(tx, { adminUserId: admin.userId, action: "CREATE", entityType: "AREA", entityId: id, after: { name: cleanName, categoryId: catId, publishStatus: pubStatus, source: "one-click import", importJobId: jobId } });
    }

    // 3. Skills (must decide LIVE/DRAFT before questions!)
    for (const s of skillMeta.values()) {
      if (s.match.match) {
        skillIdByRaw.set(s.raw, s.match.match.id);
        usedSkillIds.add(s.match.match.id);
        if (!s.match.match.active) {
          await tx.skill.update({
            where: { id: s.match.match.id },
            data: { active: true, publish_status: "DRAFT", updated_by: admin.userId, updated_at: now },
          });
          skillStateByRaw.set(s.raw, { name: s.match.match.name, willBeLive: false, needsReview: true });
          matchedSkillsNotes.push({ entityKind: "SKILL", from: s.raw, to: s.match.match.name, action: "RESTORED" });
          await writeAudit(tx, { adminUserId: admin.userId, action: "RESTORE", entityType: "SKILL", entityId: s.match.match.id, after: { active: true, publishStatus: "DRAFT", source: "one-click import", importJobId: jobId } });
        } else {
          skillStateByRaw.set(s.raw, {
            name: s.match.match.name,
            willBeLive: s.match.match.publishStatus === "LIVE",
            needsReview: false,
          });
          matchedSkillsNotes.push({
            entityKind: "SKILL",
            from: s.raw,
            to: s.match.match.name,
            action: s.match.status === "EXISTING" ? "USED_EXISTING" : "MAPPED",
          });
        }
      }
    }
    for (const ns of newSkillsToCreate) {
      const cleanName = normalizeSkillDisplayName(ns.name);
      const groupName = ns.group ? normalizeSkillGroup(ns.group) : null;
      const { slug, id } = await resolveUniqueSlugAndId(tx, "skill", cleanName, "skill");
      const pubStatus = wantsFileLive && !ns.needsReview ? "LIVE" : "DRAFT";
      await tx.skill.create({
        data: {
          id,
          name: cleanName,
          normalizedName: ns.normalizedName,
          groupName,
          slug,
          publish_status: pubStatus,
          published_at: pubStatus === "LIVE" ? now : null,
          published_by: pubStatus === "LIVE" ? admin.userId : null,
          active: true,
          created_by: admin.userId,
          updated_by: admin.userId,
          updated_at: now,
        },
      });
      skillIdByRaw.set(ns.raw, id);
      skillStateByRaw.set(ns.raw, {
        name: cleanName,
        willBeLive: pubStatus === "LIVE",
        needsReview: ns.needsReview,
      });
      createdSkillIds.push(id);
      matchedSkillsNotes.push({
        entityKind: "SKILL",
        from: ns.raw,
        to: cleanName,
        action: pubStatus === "LIVE" ? "CREATED_LIVE" : "CREATED_DRAFT",
      });
      if (ns.needsReview) {
        pleaseReview.push({
          entityKind: "Skill",
          name: cleanName,
          reason: "Created as draft because it looks similar to an existing skill.",
        });
      }
      await writeAudit(tx, { adminUserId: admin.userId, action: "CREATE", entityType: "SKILL", entityId: id, after: { name: cleanName, publishStatus: pubStatus, source: "one-click import", importJobId: jobId } });
    }

    // 4. Job titles
    for (const j of jtMeta.values()) {
      if (j.match.match) {
        jtIdByRaw.set(j.raw, j.match.match.id);
        usedJobTitleIds.add(j.match.match.id);
        if (!j.match.match.active) {
          await tx.jobTitle.update({
            where: { id: j.match.match.id },
            data: { active: true, publish_status: "DRAFT", updated_by: admin.userId, updated_at: now },
          });
          matchedJtNotes.push({ entityKind: "JOB_TITLE", from: j.raw, to: j.match.match.name, action: "RESTORED" });
          await writeAudit(tx, { adminUserId: admin.userId, action: "RESTORE", entityType: "JOB_TITLE", entityId: j.match.match.id, after: { active: true, publishStatus: "DRAFT", source: "one-click import", importJobId: jobId } });
        } else {
          matchedJtNotes.push({
            entityKind: "JOB_TITLE",
            from: j.raw,
            to: j.match.match.name,
            action: j.match.status === "EXISTING" ? "USED_EXISTING" : "MAPPED",
          });
        }
      }
    }
    for (const nj of newJtsToCreate) {
      const cleanName = normalizeCatalogName(nj.name);
      const areaId = nj.areaId ?? (nj.areaRaw ? areaIdByRaw.get(nj.areaRaw) : undefined);
      if (!areaId) continue;

      // Check coverage gate for new job title
      const jtMcqCounts = { easy: 0, medium: 0, hard: 0, total: 0 };
      for (const m of preparedMcqs) {
        if (!m.jtKeys.includes(nj.raw)) continue;
        if (m.difficulty === "EASY") jtMcqCounts.easy++;
        else if (m.difficulty === "MEDIUM") jtMcqCounts.medium++;
        else jtMcqCounts.hard++;
        jtMcqCounts.total++;
      }
      const cov = computeMcqCoverageState(jtMcqCounts);
      const meetsUsable = cov.state === "READY" || cov.state === "USABLE" || Boolean(params.options.forcePublishNewJobTitles);
      const pubStatus = wantsFileLive && !nj.needsReview && meetsUsable ? "LIVE" : "DRAFT";

      const { slug, id } = await resolveUniqueSlugAndId(tx, "jobTitle", cleanName, "job");
      await tx.jobTitle.create({
        data: {
          id,
          name: cleanName,
          slug,
          areaOfInterestId: areaId,
          assessmentFlow: nj.flow,
          supportsCodingMode: nj.flow === "CODING",
          publish_status: pubStatus,
          published_at: pubStatus === "LIVE" ? now : null,
          published_by: pubStatus === "LIVE" ? admin.userId : null,
          active: true,
          created_by: admin.userId,
          updated_by: admin.userId,
          updated_at: now,
        },
      });
      jtIdByRaw.set(nj.raw, id);
      createdJobTitleIds.push(id);
      matchedJtNotes.push({
        entityKind: "JOB_TITLE",
        from: nj.raw,
        to: cleanName,
        action: pubStatus === "LIVE" ? "CREATED_LIVE" : "CREATED_DRAFT",
      });
      if (nj.needsReview) {
        pleaseReview.push({ entityKind: "Job title", name: cleanName, reason: "Created as draft because it looks similar to an existing job title." });
      } else if (wantsFileLive && !meetsUsable) {
        pleaseReview.push({
          entityKind: "Job title",
          name: cleanName,
          reason: `Job title ${cleanName} was created as a draft: it needs 15 questions and 8 Medium to go live.`,
        });
      }
      await writeAudit(tx, { adminUserId: admin.userId, action: "CREATE", entityType: "JOB_TITLE", entityId: id, after: { name: cleanName, areaId, assessmentFlow: nj.flow, publishStatus: pubStatus, source: "one-click import", importJobId: jobId } });
    }

    // 5. Link skills to job titles (Amendment 7: add-only allowed ONLY for newly created job titles)
    const shouldLinkSkills = params.options.linkSkillsToJobTitles !== false;
    if (shouldLinkSkills) {
      const links: Prisma.JobTitleSkillCreateManyInput[] = [];
      let skippedLiveLink = false;
      for (const j of jtMeta.values()) {
        const jtId = jtIdByRaw.get(j.raw);
        if (!jtId) continue;
        const isNew = createdJobTitleIds.includes(jtId);
        if (!isNew && admin.role === "ADMIN_ADD_ONLY" && j.match.match?.publishStatus === "LIVE") {
          skippedLiveLink = true;
          continue;
        }
        if (!isNew && params.options.linkSkillsToJobTitles !== true) {
          continue;
        }
        const sids = Array.from(j.coSkills)
          .map((sr) => skillIdByRaw.get(sr))
          .filter((x): x is string => Boolean(x));
        sids.forEach((sid, idx) => {
          links.push({
            id: `jts-${randomUUID().slice(0, 12)}`,
            jobTitleId: jtId,
            skillId: sid,
            weight: new Prisma.Decimal("1.0"),
            isCore: isNew && idx === 0,
          });
        });
      }
      if (skippedLiveLink) {
        notesSet.add("Linking skills to existing Live job titles was skipped (needs a full admin).");
      }
      if (links.length > 0) {
        await tx.jobTitleSkill.createMany({ data: links, skipDuplicates: true });
      }
    }

    // 6. Questions (MCQs)
    if (preparedMcqs.length > 0) {
      const qRows: Prisma.QuestionCreateManyInput[] = [];
      const optRows: Prisma.QuestionOptionCreateManyInput[] = [];
      const qsRows: Prisma.QuestionSkillCreateManyInput[] = [];
      const qaRows: Prisma.question_areasCreateManyInput[] = [];
      const qjtRows: Prisma.question_job_titlesCreateManyInput[] = [];

      for (const item of preparedMcqs) {
        const skillStates = item.skillKeys
          .map((sk) => skillStateByRaw.get(sk))
          .filter((x): x is NonNullable<typeof x> => Boolean(x));
        const decision = decideRowPublishStatus({
          adminRole: admin.role,
          saveAsMode,
          fileStatusLive: item.fileStatusLive,
          rowKind: "MCQ",
          qualityGateForcedDraft: qualityGate.forcedDraft,
          skills: skillStates,
        });
        if (decision.publishStatus === "LIVE") liveCount++;
        else {
          draftCount++;
          if (decision.blockingSkillName) {
            draftBySkillReason.set(
              decision.blockingSkillName,
              (draftBySkillReason.get(decision.blockingSkillName) ?? 0) + 1
            );
          }
        }

        const qId = `q-${randomUUID().slice(0, 12)}`;
        createdQuestionIds.push(qId);
        qRows.push({
          id: qId,
          questionText: item.questionText,
          difficulty: item.difficulty,
          source: "LIBRARY",
          explanation: item.explanation,
          active: true,
          publish_status: decision.publishStatus,
          published_at: decision.publishStatus === "LIVE" ? now : null,
          published_by: decision.publishStatus === "LIVE" ? admin.userId : null,
          origin: "CSV",
          created_by: admin.userId,
          updated_by: admin.userId,
          updated_at: now,
          import_job_id: jobId,
        });

        const finalOpts = shouldShuffle ? shuffleMcqOptionsCrypto(item.options) : item.options;
        finalOpts.forEach((o, idx) => {
          optRows.push({
            id: `${qId}-opt-${o.optionKey.toLowerCase()}`,
            questionId: qId,
            optionKey: o.optionKey,
            text: o.text,
            isCorrect: o.isCorrect,
            displayOrder: idx,
          });
        });

        const sids = Array.from(
          new Set(item.skillKeys.map((sk) => skillIdByRaw.get(sk)).filter((x): x is string => Boolean(x)))
        );
        for (const sid of sids) {
          qsRows.push({ id: `qs-${randomUUID().slice(0, 12)}`, questionId: qId, skillId: sid });
        }
        const aids = Array.from(
          new Set(item.areaKeys.map((ak) => areaIdByRaw.get(ak)).filter((x): x is string => Boolean(x)))
        );
        for (const aid of aids) {
          qaRows.push({ question_id: qId, area_of_interest_id: aid });
        }
        const jids = Array.from(
          new Set(
            item.jtKeys.length > 0
              ? item.jtKeys.map((jk) => jtIdByRaw.get(jk)).filter((x): x is string => Boolean(x))
              : params.options.defaultJobTitleId
              ? [params.options.defaultJobTitleId]
              : []
          )
        );
        for (const jid of jids) {
          qjtRows.push({ question_id: qId, job_title_id: jid });
        }
      }

      for (let i = 0; i < qRows.length; i += CHUNK_SIZE) {
        await tx.question.createMany({ data: qRows.slice(i, i + CHUNK_SIZE) });
      }
      for (let i = 0; i < optRows.length; i += CHUNK_SIZE * 4) {
        await tx.questionOption.createMany({ data: optRows.slice(i, i + CHUNK_SIZE * 4) });
      }
      for (let i = 0; i < qsRows.length; i += CHUNK_SIZE * 4) {
        await tx.questionSkill.createMany({ data: qsRows.slice(i, i + CHUNK_SIZE * 4), skipDuplicates: true });
      }
      for (let i = 0; i < qaRows.length; i += CHUNK_SIZE * 4) {
        await tx.question_areas.createMany({ data: qaRows.slice(i, i + CHUNK_SIZE * 4), skipDuplicates: true });
      }
      for (let i = 0; i < qjtRows.length; i += CHUNK_SIZE * 4) {
        await tx.question_job_titles.createMany({ data: qjtRows.slice(i, i + CHUNK_SIZE * 4), skipDuplicates: true });
      }
    }

    // 7. Coding questions (always DRAFT)
    if (preparedCodings.length > 0) {
      const cqRows: Prisma.CodingQuestionCreateManyInput[] = [];
      const tcRows: Prisma.CodingTestCaseCreateManyInput[] = [];
      const cqsRows: Prisma.CodingQuestionSkillCreateManyInput[] = [];
      const cqjtRows: Prisma.coding_question_job_titlesCreateManyInput[] = [];
      for (const item of preparedCodings) {
        draftCount++;
        const cqId = `cq-${randomUUID().slice(0, 12)}`;
        createdCodingIds.push(cqId);
        cqRows.push({
          id: cqId,
          title: item.title,
          problemStatement: item.problemStatement,
          language: item.language,
          functionName: item.functionName,
          starterCode: item.starterCode,
          constraints: item.constraints,
          difficulty: item.difficulty,
          reference_solution: item.referenceSolution,
          reference_verified_at: null,
          active: true,
          publish_status: "DRAFT",
          origin: "CSV",
          created_by: admin.userId,
          updated_by: admin.userId,
          updated_at: now,
          import_job_id: jobId,
        });
        item.testCases.forEach((tc, idx) => {
          tcRows.push({
            id: `${cqId}-tc-${idx + 1}`,
            codingQuestionId: cqId,
            name: tc.name ?? null,
            input: tc.input,
            expectedOutput: tc.expectedOutput,
            visibility: tc.visibility,
            displayOrder: idx,
          });
        });
        for (const sk of item.skillKeys) {
          const sid = skillIdByRaw.get(sk);
          if (sid) cqsRows.push({ id: `cqs-${randomUUID().slice(0, 12)}`, codingQuestionId: cqId, skillId: sid });
        }
        for (const jk of item.jtKeys) {
          const jid = jtIdByRaw.get(jk);
          if (jid) cqjtRows.push({ coding_question_id: cqId, job_title_id: jid });
        }
      }
      for (let i = 0; i < cqRows.length; i += CHUNK_SIZE) {
        await tx.codingQuestion.createMany({ data: cqRows.slice(i, i + CHUNK_SIZE) });
      }
      for (let i = 0; i < tcRows.length; i += CHUNK_SIZE * 4) {
        await tx.codingTestCase.createMany({ data: tcRows.slice(i, i + CHUNK_SIZE * 4) });
      }
      for (let i = 0; i < cqsRows.length; i += CHUNK_SIZE * 4) {
        await tx.codingQuestionSkill.createMany({ data: cqsRows.slice(i, i + CHUNK_SIZE * 4), skipDuplicates: true });
      }
      for (let i = 0; i < cqjtRows.length; i += CHUNK_SIZE * 4) {
        await tx.coding_question_job_titles.createMany({ data: cqjtRows.slice(i, i + CHUNK_SIZE * 4), skipDuplicates: true });
      }
    }

    // 8. Job descriptions (always DRAFT)
    if (preparedJds.length > 0) {
      const jdRows: Prisma.JobDescriptionCreateManyInput[] = [];
      const jdsRows: Prisma.JdSkillCreateManyInput[] = [];
      for (const item of preparedJds) {
        const jtId = (item.jtKey ? jtIdByRaw.get(item.jtKey) : undefined) ?? params.options.defaultJobTitleId;
        if (!jtId) continue;
        draftCount++;
        const jdId = `jd-${randomUUID().slice(0, 12)}`;
        createdJdIds.push(jdId);
        jdRows.push({
          id: jdId,
          jobTitleId: jtId,
          title: item.title,
          content: item.content,
          source: "LIBRARY",
          experience_band: item.experienceBand,
          experienceLevel: item.experienceLevel,
          isDefault: false,
          active: true,
          publish_status: "DRAFT",
          origin: "CSV",
          created_by: admin.userId,
          updated_by: admin.userId,
          updated_at: now,
          import_job_id: jobId,
        });
        for (const sk of item.skillKeys.slice(0, 30)) {
          const sid = skillIdByRaw.get(sk);
          if (sid) jdsRows.push({ id: `jds-${randomUUID().slice(0, 12)}`, jobDescriptionId: jdId, skillId: sid });
        }
      }
      for (let i = 0; i < jdRows.length; i += CHUNK_SIZE) {
        await tx.jobDescription.createMany({ data: jdRows.slice(i, i + CHUNK_SIZE) });
      }
      for (let i = 0; i < jdsRows.length; i += CHUNK_SIZE * 4) {
        await tx.jdSkill.createMany({ data: jdsRows.slice(i, i + CHUNK_SIZE * 4), skipDuplicates: true });
      }
    }

    for (const [skillName, cnt] of draftBySkillReason.entries()) {
      notesSet.add(`${cnt} question(s) saved as drafts because skill "${skillName}" needs review.`);
    }

    const totalCreated = createdQuestionIds.length + createdCodingIds.length + createdJdIds.length;
    const compactSkipped = skippedRows.slice(0, 200).map((s) => ({
      rowNumber: s.rowNumber,
      reason: s.reason.slice(0, 200),
    }));

    await tx.admin_import_jobs.update({
      where: { id: jobId },
      data: {
        created_count: totalCreated,
        summary: {
          liveCount,
          draftCount,
          skippedCount: skippedRows.length,
          autoFixedCount,
          shuffledOptions: shouldShuffle,
          qualityGateReasons: qualityGate.reasons,
          createdEntities: {
            categoryIds: createdCategoryIds.slice(0, 200),
            areaIds: createdAreaIds.slice(0, 200),
            jobTitleIds: createdJobTitleIds.slice(0, 200),
            skillIds: createdSkillIds.slice(0, 200),
          },
          usedEntities: {
            categoryIds: Array.from(usedCategoryIds).slice(0, 200),
            areaIds: Array.from(usedAreaIds).slice(0, 200),
            jobTitleIds: Array.from(usedJobTitleIds).slice(0, 200),
            skillIds: Array.from(usedSkillIds).slice(0, 200),
          },
          skippedReasons: compactSkipped,
          pleaseReview: pleaseReview.slice(0, 50),
          notes: Array.from(notesSet).slice(0, 20),
        } as unknown as Prisma.InputJsonValue,
      },
    });

    // Amendment 2: ONE summary audit entry for questions / JDs inside the same transaction
    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "IMPORT",
      entityType: "IMPORT_JOB",
      entityId: jobId,
      after: {
        source: "one-click import",
        kind: detectedKind,
        createdCount: totalCreated,
        liveCount,
        draftCount,
        skippedCount: skippedRows.length,
        firstCreatedIds: [...createdQuestionIds, ...createdCodingIds, ...createdJdIds].slice(0, 100),
      },
    });
  };

  let committed = false;
  if ("$transaction" in db && typeof db.$transaction === "function") {
    await db.$transaction(runTx, { timeout: 60_000, maxWait: 10_000 });
    committed = true;
  } else {
    await runTx(db as TxClient);
  }

  if (committed) {
    revalidateCatalog();
  }

  const txMs = Date.now() - txStart;
  const filterUrl =
    detectedKind === "JOB_DESCRIPTION"
      ? `/admin/job-titles`
      : `/admin/questions?importJobId=${encodeURIComponent(jobId)}`;

  return {
    status: "COMPLETED",
    jobId,
    kind: detectedKind,
    fileName: params.fileName,
    totalRows: parsed.rows.length,
    importedCount: createdQuestionIds.length + createdCodingIds.length + createdJdIds.length,
    liveCount,
    draftCount,
    skippedCount: skippedRows.length,
    autoFixedCount,
    codingDraftCount: createdCodingIds.length,
    shuffledOptions: shouldShuffle,
    qualityGateReasons: qualityGate.reasons,
    matchedOrCreated: {
      skills: matchedSkillsNotes,
      jobTitles: matchedJtNotes,
      areas: matchedAreaNotes,
      categories: matchedCatNotes,
    },
    pleaseReview,
    notes: Array.from(notesSet),
    skippedReasons: skippedRows.slice(0, 200).map((s) => ({ rowNumber: s.rowNumber, reason: s.reason })),
    skippedXlsxBase64,
    skippedXlsxTruncated,
    filterUrl,
    timingsMs: {
      parseMs,
      matchMs,
      txMs,
      totalMs: Date.now() - totalStart,
    },
  };
}

/**
 * Spot-check endpoint helper (Amendment 6):
 * - Admin only
 * - Questions of that import only
 * - At most 5 chosen with cryptographically secure shuffle
 * - Includes options and correct answer for admin review
 */
export async function getImportSpotCheck(
  admin: AdminUser,
  jobId: string,
  db: AnyDb = prisma
): Promise<SpotCheckQuestionDTO[]> {
  if (!can(admin.role, "view")) {
    throw new AdminApiError("Forbidden", 403);
  }

  const job = await db.admin_import_jobs.findUnique({
    where: { id: jobId },
    select: { id: true, admin_user_id: true, kind: true },
  });
  if (!job) {
    throw new AdminApiError("Import job not found.", 404);
  }
  if (job.admin_user_id !== admin.userId && !can(admin.role, "edit_any")) {
    throw new AdminApiError("Forbidden", 403);
  }

  const [mcqs, codings] = await Promise.all([
    db.question.findMany({
      where: { import_job_id: jobId },
      select: {
        id: true,
        questionText: true,
        difficulty: true,
        publish_status: true,
        questionOptions: {
          orderBy: { displayOrder: "asc" },
          select: { optionKey: true, text: true, isCorrect: true },
        },
      },
    }),
    db.codingQuestion.findMany({
      where: { import_job_id: jobId },
      select: {
        id: true,
        title: true,
        difficulty: true,
        publish_status: true,
        language: true,
      },
    }),
  ]);

  const combined: SpotCheckQuestionDTO[] = [
    ...mcqs.map((q) => ({
      id: q.id,
      kind: "MCQ" as const,
      difficulty: q.difficulty,
      publishStatus: q.publish_status,
      text: q.questionText,
      options: q.questionOptions.map((o) => ({
        optionKey: o.optionKey,
        text: o.text,
        isCorrect: o.isCorrect,
      })),
      correctOption: q.questionOptions.find((o) => o.isCorrect)?.optionKey,
    })),
    ...codings.map((c) => ({
      id: c.id,
      kind: "CODING" as const,
      difficulty: c.difficulty,
      publishStatus: c.publish_status,
      text: c.title,
      language: c.language,
    })),
  ];

  // Cryptographically secure Fisher-Yates shuffle
  for (let i = combined.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const tmp = combined[i];
    combined[i] = combined[j];
    combined[j] = tmp;
  }

  return combined.slice(0, 5);
}

/**
 * Builds an injection-safe CSV of stored skipped row reasons (Amendment 3).
 */
export async function buildImportReasonsCsv(
  admin: AdminUser,
  jobId: string,
  db: AnyDb = prisma
): Promise<{ fileName: string; csv: string }> {
  if (!can(admin.role, "import")) {
    throw new AdminApiError("Forbidden", 403);
  }
  const job = await db.admin_import_jobs.findUnique({
    where: { id: jobId },
    select: { id: true, admin_user_id: true, file_name: true, summary: true },
  });
  if (!job) {
    throw new AdminApiError("Import job not found.", 404);
  }
  if (job.admin_user_id !== admin.userId && !can(admin.role, "edit_any")) {
    throw new AdminApiError("Forbidden", 403);
  }
  const summary = (job.summary ?? {}) as {
    skippedReasons?: Array<{ rowNumber: number; reason: string }>;
  };
  const rows = (summary.skippedReasons ?? []).map((r) => [
    String(r.rowNumber),
    r.reason,
  ]);
  const csv = buildInjectionSafeCsv(["Row", "Reason"], rows);
  return {
    fileName: `skipped-reasons-${job.id}.csv`,
    csv,
  };
}
