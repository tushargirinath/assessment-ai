import { createHash, randomInt, randomUUID } from "node:crypto";
import { Prisma, PrismaClient } from "@prisma/client";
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
  SKILL_ALIASES,
  compactSkillKey,
  extractSkillsDeterministic,
  normalizeSkillName,
} from "@/lib/skills/normalize";
import {
  CreateCodingQuestionSchema,
  CreateMcqQuestionSchema,
  hasCaseOnlyOptionDuplicates,
  normalizeQuestionForDupCheck,
} from "@/lib/admin/validations/questions";
import {
  buildSmartImportPlan,
  planItemKey,
  type CatalogSnapshot,
  type ObservedTagUsage,
} from "@/lib/admin/imports/resolve";
import {
  getOrCreateObserved,
  indexSmartPlanByRaw,
  validateNewEntityName,
  validatePlanDecisionsAgainstSnapshot,
} from "@/lib/admin/imports/smartHelpers";
import {
  computeCodingCoverageState,
  computeMcqCoverageState,
  lowerCoverageState,
} from "@/lib/admin/coverage/definitions";
import {
  CreateJobDescriptionSchema,
  bandToExperienceLevel,
  normalizeJdContent,
} from "@/lib/admin/validations/jobDescriptions";
import { EXPERIENCE_BAND_LABELS } from "@/lib/labels";
import {
  checkAdminImportRateLimit,
  getAdminImportRateLimitConfig,
} from "@/lib/rate-limit";
import {
  AdminAiCallError,
  adminAnalyzeSkills,
} from "@/lib/ai-client";
import {
  enforceAdminAiBudgetAndRateLimit,
  reconcileAdminAiUsage,
} from "@/lib/admin/aiBudget";
import {
  HEADER_ALIASES,
  IMPORT_COLUMN_SPECS,
  MAX_AI_JD_ROWS_PER_IMPORT,
  MAX_CODING_ROWS_IN_MIXED,
  MAX_CREATED_SKILLS_PER_IMPORT,
  MAX_IMPORT_FILE_BYTES,
  MAX_IMPORT_ROWS,
  normalizeHeaderKey,
  parseDifficultyVariant,
  parseExperienceBandVariant,
  parseTeamTestList,
} from "@/lib/admin/imports/columns";
import {
  buildInjectionSafeCsv,
  parseCsvBuffer,
  type ParsedSpreadsheetResult,
} from "@/lib/admin/imports/csv";
import { parseXlsxBuffer } from "@/lib/admin/imports/xlsx";
import type {
  AnswerBalanceSummaryDTO,
  CatalogMappingChoice,
  ImportCommitResultDTO,
  ImportJobDetailDTO,
  ImportJobListItemDTO,
  ImportJobStatus,
  ImportKind,
  ImportOptions,
  ImportPublishEntityDTO,
  ImportPublishPreviewDTO,
  ImportPublishResultDTO,
  ImportRowOverrideDTO,
  ImportRowResultDTO,
  ImportUndoResultDTO,
  ImportValidationSummaryDTO,
  SkillMappingChoice,
  SmartImportPlanDTO,
  UnresolvedTagItemDTO,
} from "@/lib/admin/dto/imports";

type TxClient = Prisma.TransactionClient;
type AnyDb = PrismaClient | TxClient;

const CHUNK_SIZE = 100;
const NEAR_DUP_CAP_PER_ROW = 300;
const NEAR_DUP_TIME_BUDGET_MS = 2_500;

function assertCanImport(admin: AdminUser) {
  if (!can(admin.role, "import")) {
    throw new AdminApiError(
      "You do not have permission to import catalog items",
      403
    );
  }
}

export function computeFileHash(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

/**
 * Cryptographically random Fisher-Yates shuffle of 4 MCQ options,
 * re-assigning keys A..D while keeping `isCorrect` on the exact right option text.
 */
export function shuffleMcqOptionsCrypto(
  options: Array<{ optionKey: "A" | "B" | "C" | "D"; text: string; isCorrect: boolean }>
): Array<{ optionKey: "A" | "B" | "C" | "D"; text: string; isCorrect: boolean }> {
  const keys: Array<"A" | "B" | "C" | "D"> = ["A", "B", "C", "D"];
  const copy = options.map((o) => ({ ...o }));
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy.map((o, idx) => ({
    optionKey: keys[idx],
    text: o.text,
    isCorrect: o.isCorrect,
  }));
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
    }
  }
  return dp[n];
}

function findTopSimilarItems(
  rawName: string,
  candidates: Array<{ id: string; name: string }>,
  limit = 5
): Array<{ id: string; name: string; score: number }> {
  const target = compactSkillKey(rawName);
  if (!target) return [];
  const rawTokens = rawName
    .toLowerCase()
    .split(/[^a-z0-9+#]+/)
    .filter((t) => t.length >= 2);
  const scored: Array<{ id: string; name: string; score: number }> = [];
  for (const c of candidates) {
    const ck = compactSkillKey(c.name);
    if (!ck) continue;
    let score = 0;
    const tokenIdx = rawTokens.indexOf(ck);
    if (ck === target) {
      score = 1;
    } else if (tokenIdx !== -1) {
      score = Math.max(0.85, 0.95 - tokenIdx * 0.02);
    } else if (ck.includes(target) || target.includes(ck)) {
      score = Math.min(ck.length, target.length) / Math.max(ck.length, target.length);
      score = Math.max(0.6, score);
    } else {
      const maxLen = Math.max(ck.length, target.length);
      const dist = levenshtein(ck, target);
      const ratio = 1 - dist / maxLen;
      if (ratio >= 0.4) score = ratio;
    }
    if (score > 0) {
      scored.push({
        id: c.id,
        name: c.name,
        score: Math.round(score * 100) / 100,
      });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return scored.slice(0, limit);
}

export async function parseImportFileBuffer(params: {
  kind: ImportKind;
  fileName: string;
  mimeType?: string;
  buffer: Buffer;
}): Promise<ParsedSpreadsheetResult> {
  if (params.buffer.byteLength === 0) {
    throw new AdminApiError("Uploaded file is empty.", 400);
  }
  if (params.buffer.byteLength > MAX_IMPORT_FILE_BYTES) {
    throw new AdminApiError("Uploaded file exceeds the 2 MB limit.", 413);
  }

  const lowerName = params.fileName.toLowerCase();
  if (lowerName.endsWith(".xlsm") || lowerName.endsWith(".xls")) {
    throw new AdminApiError(
      "Legacy .xls and macro-enabled .xlsm files are not supported. Use .csv or .xlsx.",
      400
    );
  }

  const isXlsxName = lowerName.endsWith(".xlsx");
  const isCsvName = lowerName.endsWith(".csv");
  if (!isXlsxName && !isCsvName) {
    throw new AdminApiError(
      "Unsupported file extension. Upload a .csv or .xlsx file.",
      400
    );
  }

  const maxRows = MAX_IMPORT_ROWS[params.kind];
  if (isXlsxName) {
    return parseXlsxBuffer(params.buffer, maxRows);
  }
  return parseCsvBuffer(params.buffer, maxRows);
}

async function purgeOldValidatedJobs(db: AnyDb) {
  try {
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    await db.admin_import_jobs.deleteMany({
      where: {
        status: "VALIDATED",
        created_at: { lt: cutoff },
      },
    });
  } catch {
    // Opportunistic cleanup; never fail user request
  }
}

interface CatalogMaps {
  skillByNorm: Map<
    string,
    { id: string; name: string; normalizedName: string; publishStatus: string; active: boolean }
  >;
  skillByCompact: Map<
    string,
    { id: string; name: string; normalizedName: string; publishStatus: string; active: boolean }
  >;
  skillById: Map<
    string,
    { id: string; name: string; normalizedName: string; publishStatus: string; active: boolean }
  >;
  allActiveSkillsForExtractor: Array<{
    id: string;
    name: string;
    normalizedName: string;
  }>;
  areaByPath: Map<string, { id: string; name: string; active: boolean; classification: string }>;
  areaById: Map<string, { id: string; name: string; active: boolean; classification: string }>;
  areasByLowerName: Map<
    string,
    Array<{ id: string; name: string; categoryName: string; active: boolean; classification: string }>
  >;
  allActiveAreas: Array<{ id: string; name: string }>;
  jobTitleByPath: Map<
    string,
    { id: string; name: string; active: boolean; areaClassification: string }
  >;
  jobTitlesByLowerName: Map<
    string,
    Array<{
      id: string;
      name: string;
      areaName: string;
      active: boolean;
      areaClassification: string;
    }>
  >;
  jobTitleById: Map<
    string,
    { id: string; name: string; active: boolean; areaClassification: string }
  >;
  allActiveRoleJobTitles: Array<{ id: string; name: string }>;
  existingMcqByNorm: Map<string, string>;
  existingCodingByKey: Map<string, string>;
  existingJdByKey: Map<string, string>;
  mcqBySkill: Map<string, Array<{ id: string; tokens: Set<string> }>>;
  codingBySkill: Map<string, Array<{ id: string; tokens: Set<string> }>>;
  snapshot: CatalogSnapshot;
}

function tokenizeSimple(text: string): Set<string> {
  const norm = normalizeQuestionForDupCheck(text).replace(/[^a-z0-9\s+#]/g, " ");
  return new Set(norm.split(/\s+/).filter((t) => t.length >= 2));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  const union = a.size + b.size - inter;
  return union === 0 ? 0 : inter / union;
}

async function loadCatalogMaps(
  kind: ImportKind,
  db: AnyDb
): Promise<CatalogMaps> {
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

  const skillByNorm = new Map<
    string,
    { id: string; name: string; normalizedName: string; publishStatus: string; active: boolean }
  >();
  const skillByCompact = new Map<
    string,
    { id: string; name: string; normalizedName: string; publishStatus: string; active: boolean }
  >();
  const skillById = new Map<
    string,
    { id: string; name: string; normalizedName: string; publishStatus: string; active: boolean }
  >();
  const allActiveSkillsForExtractor: Array<{
    id: string;
    name: string;
    normalizedName: string;
  }> = [];

  for (const s of skills) {
    const entry = {
      id: s.id,
      name: s.name,
      normalizedName: s.normalizedName,
      publishStatus: s.publish_status,
      active: s.active,
    };
    skillById.set(s.id, entry);
    skillByNorm.set(s.normalizedName, entry);
    skillByNorm.set(normalizeSkillName(s.name), entry);
    skillByCompact.set(compactSkillKey(s.name), entry);
    if (s.active) {
      allActiveSkillsForExtractor.push({
        id: s.id,
        name: s.name,
        normalizedName: s.normalizedName,
      });
    }
  }

  const areaByPath = new Map<
    string,
    { id: string; name: string; active: boolean; classification: string }
  >();
  const areaById = new Map<
    string,
    { id: string; name: string; active: boolean; classification: string }
  >();
  const areasByLowerName = new Map<
    string,
    Array<{ id: string; name: string; categoryName: string; active: boolean; classification: string }>
  >();
  const allActiveAreas: Array<{ id: string; name: string }> = [];

  for (const a of areas) {
    areaById.set(a.id, {
      id: a.id,
      name: a.name,
      active: a.active,
      classification: a.assessmentClassification,
    });
    if (a.active) {
      allActiveAreas.push({ id: a.id, name: `${a.category.name} > ${a.name}` });
    }
    const pathKey = `${a.category.name} > ${a.name}`.toLowerCase();
    areaByPath.set(pathKey, {
      id: a.id,
      name: a.name,
      active: a.active,
      classification: a.assessmentClassification,
    });
    const low = a.name.trim().toLowerCase();
    const list = areasByLowerName.get(low) ?? [];
    list.push({
      id: a.id,
      name: a.name,
      categoryName: a.category.name,
      active: a.active,
      classification: a.assessmentClassification,
    });
    areasByLowerName.set(low, list);
  }

  const jobTitleByPath = new Map<
    string,
    { id: string; name: string; active: boolean; areaClassification: string }
  >();
  const jobTitlesByLowerName = new Map<
    string,
    Array<{
      id: string;
      name: string;
      areaName: string;
      active: boolean;
      areaClassification: string;
    }>
  >();
  const jobTitleById = new Map<
    string,
    { id: string; name: string; active: boolean; areaClassification: string }
  >();
  const allActiveRoleJobTitles: Array<{ id: string; name: string }> = [];

  for (const j of jobTitles) {
    jobTitleById.set(j.id, {
      id: j.id,
      name: j.name,
      active: j.active,
      areaClassification: j.areaOfInterest.assessmentClassification,
    });
    if (j.active && j.areaOfInterest.assessmentClassification === "ROLE_BASED") {
      allActiveRoleJobTitles.push({ id: j.id, name: j.name });
    }
    const pathKey = `${j.areaOfInterest.name} > ${j.name}`.toLowerCase();
    jobTitleByPath.set(pathKey, {
      id: j.id,
      name: j.name,
      active: j.active,
      areaClassification: j.areaOfInterest.assessmentClassification,
    });
    const low = j.name.trim().toLowerCase();
    const list = jobTitlesByLowerName.get(low) ?? [];
    list.push({
      id: j.id,
      name: j.name,
      areaName: j.areaOfInterest.name,
      active: j.active,
      areaClassification: j.areaOfInterest.assessmentClassification,
    });
    jobTitlesByLowerName.set(low, list);
  }

  const existingMcqByNorm = new Map<string, string>();
  const existingCodingByKey = new Map<string, string>();
  const existingJdByKey = new Map<string, string>();
  const mcqBySkill = new Map<string, Array<{ id: string; tokens: Set<string> }>>();
  const codingBySkill = new Map<string, Array<{ id: string; tokens: Set<string> }>>();

  if (kind === "MCQ" || kind === "QUESTIONS") {
    const existing = await db.question.findMany({
      select: {
        id: true,
        questionText: true,
        questionSkills: { select: { skillId: true } },
      },
    });
    for (const q of existing) {
      const norm = normalizeQuestionForDupCheck(q.questionText);
      if (!existingMcqByNorm.has(norm)) existingMcqByNorm.set(norm, q.id);
      const tokens = tokenizeSimple(q.questionText);
      for (const qs of q.questionSkills) {
        const list = mcqBySkill.get(qs.skillId) ?? [];
        if (list.length < NEAR_DUP_CAP_PER_ROW) {
          list.push({ id: q.id, tokens });
          mcqBySkill.set(qs.skillId, list);
        }
      }
    }
  }
  if (kind === "CODING" || kind === "QUESTIONS") {
    const existing = await db.codingQuestion.findMany({
      select: {
        id: true,
        title: true,
        functionName: true,
        codingQuestionSkills: { select: { skillId: true } },
      },
    });
    for (const cq of existing) {
      const key = `${normalizeQuestionForDupCheck(cq.title)}::${cq.functionName.toLowerCase()}`;
      if (!existingCodingByKey.has(key)) existingCodingByKey.set(key, cq.id);
      const tokens = tokenizeSimple(cq.title);
      for (const cqs of cq.codingQuestionSkills) {
        const list = codingBySkill.get(cqs.skillId) ?? [];
        if (list.length < NEAR_DUP_CAP_PER_ROW) {
          list.push({ id: cq.id, tokens });
          codingBySkill.set(cqs.skillId, list);
        }
      }
    }
  }
  if (kind === "JOB_DESCRIPTION") {
    const existing = await db.jobDescription.findMany({
      where: { createdByUserId: null },
      select: {
        id: true,
        jobTitleId: true,
        experience_band: true,
        content: true,
      },
    });
    for (const jd of existing) {
      const key = `${jd.jobTitleId}::${jd.experience_band ?? ""}::${jd.content.trim().replace(/\s+/g, " ").toLowerCase()}`;
      if (!existingJdByKey.has(key)) existingJdByKey.set(key, jd.id);
    }
  }

  const snapshot: CatalogSnapshot = {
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
      classification:
        a.assessmentClassification === "GENERAL" ? "GENERAL" : "ROLE_BASED",
      publishStatus: a.publish_status,
      active: a.active,
      displayOrder: a.displayOrder,
    })),
    jobTitles: jobTitles.map((j) => ({
      id: j.id,
      name: j.name,
      areaId: j.areaOfInterestId,
      areaName: j.areaOfInterest.name,
      areaClassification:
        j.areaOfInterest.assessmentClassification === "GENERAL"
          ? "GENERAL"
          : "ROLE_BASED",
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
  };

  return {
    skillByNorm,
    skillByCompact,
    skillById,
    allActiveSkillsForExtractor,
    areaByPath,
    areaById,
    areasByLowerName,
    allActiveAreas,
    jobTitleByPath,
    jobTitlesByLowerName,
    jobTitleById,
    allActiveRoleJobTitles,
    existingMcqByNorm,
    existingCodingByKey,
    existingJdByKey,
    mcqBySkill,
    codingBySkill,
    snapshot,
  };
}

function validateUserMappings(options: ImportOptions, maps: CatalogMaps) {
  if (options.skillMappings) {
    for (const [rawName, choice] of Object.entries(options.skillMappings)) {
      if (choice.action === "MAP") {
        const target = maps.skillById.get(choice.targetId);
        if (!target || !target.active) {
          throw new AdminApiError(
            `Invalid skill mapping target for "${rawName}": skill does not exist or is archived.`,
            400
          );
        }
      }
    }
  }
  if (options.areaMappings) {
    for (const [rawName, choice] of Object.entries(options.areaMappings)) {
      if (choice.action === "MAP") {
        const target = maps.areaById.get(choice.targetId);
        if (!target || !target.active) {
          throw new AdminApiError(
            `Invalid area mapping target for "${rawName}": area does not exist or is archived.`,
            400
          );
        }
      }
    }
  }
  if (options.jobTitleMappings) {
    for (const [rawName, choice] of Object.entries(options.jobTitleMappings)) {
      if (choice.action === "MAP") {
        const target = maps.jobTitleById.get(choice.targetId);
        if (
          !target ||
          !target.active ||
          target.areaClassification !== "ROLE_BASED"
        ) {
          throw new AdminApiError(
            `Invalid job title mapping target for "${rawName}": job title does not exist, is archived, or is not ROLE_BASED.`,
            400
          );
        }
      }
    }
  }
}

function resolveSkillToken(
  rawToken: string,
  maps: CatalogMaps,
  options: ImportOptions,
  pendingNewSkills: Map<string, { name: string; normalizedName: string }>,
  unknownSkillCounts: Map<string, number>
): {
  skillId?: string;
  pendingNewKey?: string;
  displayName: string;
  ignored?: boolean;
  warning?: string;
  error?: string;
} {
  const trimmed = rawToken.trim().replace(/\s+/g, " ");
  if (!trimmed) return { displayName: "", error: "Empty skill name" };

  // Check explicit per-import mapping first
  const mapped = options.skillMappings?.[trimmed];
  if (mapped) {
    if (mapped.action === "IGNORE") {
      return {
        displayName: "",
        ignored: true,
        warning: `Ignored skill tag "${trimmed}".`,
      };
    }
    if (mapped.action === "MAP") {
      const target = maps.skillById.get(mapped.targetId);
      if (target && target.active) {
        return {
          skillId: target.id,
          displayName: target.name,
          warning:
            target.publishStatus === "DRAFT"
              ? `Skill "${target.name}" is Draft (candidates will not see it until published).`
              : undefined,
        };
      }
    }
    if (mapped.action === "CREATE") {
      // Fall through to creation rules below even if createMissingSkills flag is false
    }
  }

  const norm = normalizeSkillName(trimmed);
  const aliased = SKILL_ALIASES[norm] ?? norm;
  const found =
    maps.skillByNorm.get(aliased) ??
    maps.skillByNorm.get(norm) ??
    maps.skillByCompact.get(compactSkillKey(trimmed));

  if (found) {
    if (!found.active) {
      return {
        displayName: found.name,
        error: `Skill "${found.name}" is archived.`,
      };
    }
    return {
      skillId: found.id,
      displayName: found.name,
      warning:
        found.publishStatus === "DRAFT"
          ? `Skill "${found.name}" is Draft (candidates will not see it until published).`
          : undefined,
    };
  }

  const shouldCreate =
    mapped?.action === "CREATE" || options.createMissingSkills;

  if (!shouldCreate) {
    unknownSkillCounts.set(trimmed, (unknownSkillCounts.get(trimmed) ?? 0) + 1);
    return {
      displayName: trimmed,
      error: `Unknown skill "${trimmed}".`,
    };
  }

  if (/[<>]/.test(trimmed) || /[\u0000-\u001F\u007F]/.test(trimmed)) {
    return {
      displayName: trimmed,
      error: `Invalid skill name "${trimmed}": cannot contain HTML or control characters.`,
    };
  }
  if (
    trimmed.length < 2 ||
    trimmed.length > 60 ||
    !/[a-zA-Z0-9]/.test(trimmed)
  ) {
    return {
      displayName: trimmed,
      error: `Invalid skill name "${trimmed}": must be 2 to 60 characters and contain a letter or digit.`,
    };
  }

  const compact = compactSkillKey(trimmed);
  const compactCollision = maps.skillByCompact.get(compact);
  if (compactCollision) {
    return {
      displayName: trimmed,
      error: `Skill "${trimmed}" collides with existing skill "${compactCollision.name}".`,
    };
  }

  if (!pendingNewSkills.has(norm)) {
    pendingNewSkills.set(norm, { name: trimmed, normalizedName: norm });
  }
  return {
    pendingNewKey: norm,
    displayName: `${trimmed} (new draft)`,
  };
}

function resolveAreaToken(
  rawToken: string,
  maps: CatalogMaps,
  options: ImportOptions,
  unknownAreaCounts: Map<string, number>
): { areaId?: string; ignored?: boolean; warning?: string; error?: string } {
  const trimmed = rawToken.trim();
  const mapped = options.areaMappings?.[trimmed];
  if (mapped) {
    if (mapped.action === "IGNORE") {
      return { ignored: true, warning: `Ignored area tag "${trimmed}".` };
    }
    if (mapped.action === "MAP") {
      const target = maps.areaById.get(mapped.targetId);
      if (target && target.active) {
        return { areaId: target.id };
      }
    }
  }

  const low = trimmed.toLowerCase();
  if (trimmed.includes(">")) {
    const normalizedPath = trimmed
      .split(">")
      .map((p) => p.trim())
      .join(" > ")
      .toLowerCase();
    const match = maps.areaByPath.get(normalizedPath);
    if (!match) {
      unknownAreaCounts.set(trimmed, (unknownAreaCounts.get(trimmed) ?? 0) + 1);
      return { error: `Unknown area "${trimmed}".` };
    }
    if (!match.active) return { error: `Area "${match.name}" is archived.` };
    return { areaId: match.id };
  }
  const matches = maps.areasByLowerName.get(low) ?? [];
  if (matches.length === 0) {
    unknownAreaCounts.set(trimmed, (unknownAreaCounts.get(trimmed) ?? 0) + 1);
    return { error: `Unknown area "${trimmed}".` };
  }
  if (matches.length > 1) {
    const choices = matches.map((m) => `${m.categoryName} > ${m.name}`).join("; ");
    return { error: `Ambiguous area "${trimmed}" (${choices}).` };
  }
  if (!matches[0].active) {
    return { error: `Area "${matches[0].name}" is archived.` };
  }
  return { areaId: matches[0].id };
}

function resolveJobTitleToken(
  rawToken: string,
  maps: CatalogMaps,
  options: ImportOptions,
  unknownJtCounts: Map<string, number>
): {
  jobTitleId?: string;
  jobTitleName?: string;
  ignored?: boolean;
  warning?: string;
  error?: string;
} {
  const trimmed = rawToken.trim();
  const mapped = options.jobTitleMappings?.[trimmed];
  if (mapped) {
    if (mapped.action === "IGNORE") {
      return { ignored: true, warning: `Ignored job title tag "${trimmed}".` };
    }
    if (mapped.action === "MAP") {
      const target = maps.jobTitleById.get(mapped.targetId);
      if (
        target &&
        target.active &&
        target.areaClassification === "ROLE_BASED"
      ) {
        return { jobTitleId: target.id, jobTitleName: target.name };
      }
    }
  }

  const low = trimmed.toLowerCase();
  if (trimmed.includes(">")) {
    const normalizedPath = trimmed
      .split(">")
      .map((p) => p.trim())
      .join(" > ")
      .toLowerCase();
    const match = maps.jobTitleByPath.get(normalizedPath);
    if (!match) {
      unknownJtCounts.set(trimmed, (unknownJtCounts.get(trimmed) ?? 0) + 1);
      return { error: `Unknown job title "${trimmed}".` };
    }
    if (!match.active) return { error: `Job title "${match.name}" is archived.` };
    if (match.areaClassification !== "ROLE_BASED") {
      return {
        error: `Job title "${match.name}" does not belong to a ROLE_BASED area.`,
      };
    }
    return { jobTitleId: match.id, jobTitleName: match.name };
  }
  const matches = maps.jobTitlesByLowerName.get(low) ?? [];
  if (matches.length === 0) {
    unknownJtCounts.set(trimmed, (unknownJtCounts.get(trimmed) ?? 0) + 1);
    return { error: `Unknown job title "${trimmed}".` };
  }
  if (matches.length > 1) {
    const choices = matches.map((m) => `${m.areaName} > ${m.name}`).join("; ");
    return { error: `Ambiguous job title "${trimmed}" (${choices}).` };
  }
  const match = matches[0];
  if (!match.active) return { error: `Job title "${match.name}" is archived.` };
  if (match.areaClassification !== "ROLE_BASED") {
    return {
      error: `Job title "${match.name}" does not belong to a ROLE_BASED area.`,
    };
  }
  return { jobTitleId: match.id, jobTitleName: match.name };
}

interface PreparedMcqRow {
  rowNumber: number;
  externalRef?: string;
  questionText: string;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  explanation: string | null;
  options: Array<{ optionKey: "A" | "B" | "C" | "D"; text: string; isCorrect: boolean }>;
  skillIds: string[];
  pendingSkillKeys: string[];
  areaIds: string[];
  jobTitleIds: string[];
}

interface PreparedCodingRow {
  rowNumber: number;
  externalRef?: string;
  title: string;
  problemStatement: string;
  language: "javascript" | "python";
  functionName: string;
  starterCode: string | null;
  constraints: string | null;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  referenceSolution: string | null;
  testCases: Array<{
    name?: string | null;
    input: string;
    expectedOutput: string;
    visibility: "PUBLIC" | "HIDDEN";
  }>;
  skillIds: string[];
  pendingSkillKeys: string[];
  jobTitleIds: string[];
}

interface PreparedJdRow {
  rowNumber: number;
  externalRef?: string;
  jobTitleId: string;
  experienceBand: "0-2" | "2-5" | "5+";
  experienceLevel: "JUNIOR" | "MID" | "SENIOR";
  title: string;
  content: string;
  skillIds: string[];
  pendingSkillKeys: string[];
  needsAiMatch: boolean;
}

interface DryRunEvaluation {
  summary: Omit<ImportValidationSummaryDTO, "jobId">;
  smartPlan: SmartImportPlanDTO;
  observedTags: {
    skills: Array<{
      rawName: string;
      rowCount: number;
      coJobTitles: string[];
      coAreas: string[];
      coCategories: string[];
      coSkills: string[];
      coAssessmentTypes: string[];
      coSkillGroups: string[];
    }>;
    areas: Array<{
      rawName: string;
      rowCount: number;
      coJobTitles: string[];
      coAreas: string[];
      coCategories: string[];
      coSkills: string[];
      coAssessmentTypes: string[];
      coSkillGroups: string[];
    }>;
    jobTitles: Array<{
      rawName: string;
      rowCount: number;
      coJobTitles: string[];
      coAreas: string[];
      coCategories: string[];
      coSkills: string[];
      coAssessmentTypes: string[];
      coSkillGroups: string[];
    }>;
    categories: Array<{
      rawName: string;
      rowCount: number;
      coJobTitles: string[];
      coAreas: string[];
      coCategories: string[];
      coSkills: string[];
      coAssessmentTypes: string[];
      coSkillGroups: string[];
    }>;
    hasStatusLive: boolean;
  };
  preparedMcqs: PreparedMcqRow[];
  preparedCodings: PreparedCodingRow[];
  preparedJds: PreparedJdRow[];
}

function computeAnswerBalance(
  mcqs: PreparedMcqRow[]
): AnswerBalanceSummaryDTO | undefined {
  if (mcqs.length < 20) return undefined;
  const counts: Record<"A" | "B" | "C" | "D", number> = {
    A: 0,
    B: 0,
    C: 0,
    D: 0,
  };
  let longestCorrectCount = 0;

  for (const q of mcqs) {
    const correct = q.options.find((o) => o.isCorrect);
    if (correct) {
      counts[correct.optionKey]++;
      const maxLen = Math.max(...q.options.map((o) => o.text.length));
      const longestCount = q.options.filter((o) => o.text.length === maxLen).length;
      if (correct.text.length === maxLen && longestCount === 1) {
        longestCorrectCount++;
      }
    }
  }

  const n = mcqs.length;
  const shares: Record<"A" | "B" | "C" | "D", number> = {
    A: Math.round((counts.A / n) * 1000) / 1000,
    B: Math.round((counts.B / n) * 1000) / 1000,
    C: Math.round((counts.C / n) * 1000) / 1000,
    D: Math.round((counts.D / n) * 1000) / 1000,
  };
  const longestCorrectShare = Math.round((longestCorrectCount / n) * 1000) / 1000;

  const warnings: string[] = [];
  for (const key of ["A", "B", "C", "D"] as const) {
    if (counts[key] === 0) {
      warnings.push(`Option ${key} is never the correct answer (0%).`);
    } else if (shares[key] > 0.45) {
      warnings.push(
        `Option ${key} is the correct answer in ${Math.round(
          shares[key] * 100
        )}% of MCQs (> 45%).`
      );
    }
  }
  if (longestCorrectShare > 0.4) {
    warnings.push(
      `The correct option is strictly the longest option in ${Math.round(
        longestCorrectShare * 100
      )}% of MCQs (> 40%).`
    );
  }

  return {
    mcqCount: n,
    counts,
    shares,
    longestCorrectCount,
    longestCorrectShare,
    warnings,
    recommendShuffle: warnings.length > 0,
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

function evaluateImportRows(params: {
  kind: ImportKind;
  fileName: string;
  fileHash: string;
  parsed: ParsedSpreadsheetResult;
  options: ImportOptions;
  maps: CatalogMaps;
  admin?: AdminUser;
  rowOverrides?: Record<string, ImportRowOverrideDTO>;
}): DryRunEvaluation {
  validateUserMappings(params.options, params.maps);
  const planErr = validatePlanDecisionsAgainstSnapshot(
    params.options,
    params.maps.snapshot
  );
  if (planErr) {
    throw new AdminApiError(planErr, 400);
  }

  const specs = IMPORT_COLUMN_SPECS[params.kind];
  const canonicalKeys = new Set(specs.map((s) => s.key));
  const allRecognizedKeys = new Set(Object.values(HEADER_ALIASES));

  const headerMap = new Map<string, number>();
  const unknownColumns: string[] = [];
  const foundColumns: string[] = [];
  let teamHeaderHits = 0;

  params.parsed.headers.forEach((rawH, idx) => {
    const trimmed = rawH.trim();
    if (!trimmed) return;
    foundColumns.push(trimmed);

    const normAliasKey = normalizeHeaderKey(trimmed);
    const canonical = HEADER_ALIASES[normAliasKey];
    if (
      normAliasKey === "question" ||
      normAliasKey === "optiona" ||
      normAliasKey === "skilltags" ||
      normAliasKey === "showntests" ||
      normAliasKey === "hiddentests"
    ) {
      teamHeaderHits++;
    }

    if (canonical && (canonicalKeys.has(canonical) || allRecognizedKeys.has(canonical))) {
      if (!headerMap.has(canonical)) headerMap.set(canonical, idx);
      if (!canonicalKeys.has(canonical) && canonical !== "status" && canonical !== "kind") {
        // Still allow status/kind silently on MCQ/CODING, warn only on unrelated columns
      }
    } else {
      unknownColumns.push(trimmed);
    }
  });

  const requiredColumns: string[] = [];
  const missingRequiredColumns: string[] = [];
  for (const spec of specs) {
    if (!spec.required) continue;
    if (
      params.kind === "JOB_DESCRIPTION" &&
      spec.key === "job_title" &&
      params.options.defaultJobTitleId
    ) {
      continue;
    }
    requiredColumns.push(spec.teamHeader ?? spec.key);
    if (!headerMap.has(spec.key)) {
      missingRequiredColumns.push(spec.teamHeader ?? spec.key);
    }
  }

  if (missingRequiredColumns.length > 0) {
    const emptyPlan: SmartImportPlanDTO = {
      useExistingCount: 0,
      mapToExistingCount: 0,
      createNewCount: 0,
      needsDecisionCount: 0,
      isAllAutomatic: true,
      summaryText: "No catalog tags to resolve.",
      items: [],
      linkSkillsToJobTitles: false,
      linkSkillsExplanation: "",
      canLinkSkillsToSelectedJobTitles: true,
      statusLivePreselectsPublish: false,
      caps: {
        skills: { count: 0, max: 20 },
        jobTitles: { count: 0, max: 10 },
        areas: { count: 0, max: 5 },
        categories: { count: 0, max: 1 },
      },
    };
    return {
      summary: {
        kind: params.kind,
        fileName: params.fileName,
        fileHash: params.fileHash,
        totalRows: params.parsed.rows.length,
        validRows: 0,
        warningRows: 0,
        errorRows: 0,
        skippedDuplicates: 0,
        skillsToCreate: [],
        missingRequiredColumns,
        foundColumns,
        requiredColumns,
        suggestedTemplate: teamHeaderHits >= 2 ? "team" : "standard",
        unknownColumns,
        nearDuplicateCapped: false,
        smartPlan: emptyPlan,
        rows: [],
      },
      smartPlan: emptyPlan,
      observedTags: {
        skills: [],
        areas: [],
        jobTitles: [],
        categories: [],
        hasStatusLive: false,
      },
      preparedMcqs: [],
      preparedCodings: [],
      preparedJds: [],
    };
  }

  const getCell = (row: ParsedSpreadsheetResult["rows"][number], col: string) => {
    const idx = headerMap.get(col);
    if (idx === undefined) return "";
    return row.cells[idx] ?? "";
  };
  const getCellMeta = (row: ParsedSpreadsheetResult["rows"][number], col: string) => {
    const idx = headerMap.get(col);
    if (idx === undefined || !row.cellMeta) return undefined;
    return row.cellMeta[idx];
  };

  // Pass 1: collect all distinct catalog tags and co-occurrences for Smart Import Plan
  const observedSkills = new Map<string, ObservedTagUsage>();
  const observedAreas = new Map<string, ObservedTagUsage>();
  const observedJobTitles = new Map<string, ObservedTagUsage>();
  const observedCategories = new Map<string, ObservedTagUsage>();
  let hasStatusLive = false;

  for (const row of params.parsed.rows) {
    const statusRaw = getCell(row, "status").trim();
    if (statusRaw.toUpperCase() === "LIVE") hasStatusLive = true;

    const skillsList = getCell(row, "skills")
      .split("|")
      .map((s) => s.trim().replace(/\s+/g, " "))
      .filter(Boolean);
    const areasList = getCell(row, "areas")
      .split("|")
      .map((s) => s.trim().replace(/\s+/g, " "))
      .filter(Boolean);
    const jtsRawCell =
      params.kind === "JOB_DESCRIPTION"
        ? getCell(row, "job_title")
        : getCell(row, "job_titles");
    const jtsList = jtsRawCell
      .split("|")
      .map((s) => s.trim().replace(/\s+/g, " "))
      .filter(Boolean);
    const catList = getCell(row, "category")
      .split("|")
      .map((s) => s.trim().replace(/\s+/g, " "))
      .filter(Boolean);
    const assessmentTypeVal = getCell(row, "assessment_type").trim();
    const skillGroupVal = getCell(row, "skill_group").trim();

    for (const s of skillsList) {
      const obs = getOrCreateObserved(observedSkills, s);
      obs.rowCount++;
      for (const j of jtsList) obs.coJobTitles.add(j);
      for (const a of areasList) obs.coAreas.add(a);
      for (const c of catList) obs.coCategories.add(c);
      if (skillGroupVal) obs.coSkillGroups.add(skillGroupVal);
    }
    for (const a of areasList) {
      const obs = getOrCreateObserved(observedAreas, a);
      obs.rowCount++;
      for (const j of jtsList) obs.coJobTitles.add(j);
      for (const c of catList) obs.coCategories.add(c);
      for (const s of skillsList) obs.coSkills.add(s);
    }
    for (const j of jtsList) {
      const obs = getOrCreateObserved(observedJobTitles, j);
      obs.rowCount++;
      for (const a of areasList) obs.coAreas.add(a);
      for (const c of catList) obs.coCategories.add(c);
      for (const s of skillsList) obs.coSkills.add(s);
      if (assessmentTypeVal) obs.coAssessmentTypes.add(assessmentTypeVal);
    }
    for (const c of catList) {
      const obs = getOrCreateObserved(observedCategories, c);
      obs.rowCount++;
      for (const a of areasList) obs.coAreas.add(a);
      for (const j of jtsList) obs.coJobTitles.add(j);
    }
  }

  const smartPlan = buildSmartImportPlan({
    snapshot: params.maps.snapshot,
    observed: {
      skills: observedSkills,
      areas: observedAreas,
      jobTitles: observedJobTitles,
      categories: observedCategories,
      hasStatusLive,
    },
    options: params.options,
    adminRole: params.admin?.role ?? "ADMIN_FULL",
    adminUserId: params.admin?.userId ?? "",
  });
  const planLookup = indexSmartPlanByRaw(smartPlan);

  const pendingNewSkills = new Map<
    string,
    { name: string; normalizedName: string; skillGroup?: string }
  >();
  const unknownSkillCounts = new Map<string, number>();
  const unknownAreaCounts = new Map<string, number>();
  const unknownJtCounts = new Map<string, number>();

  const resolveSmartSkill = (rawToken: string) => {
    const trimmed = rawToken.trim().replace(/\s+/g, " ");
    if (!trimmed) return { displayName: "", error: "Empty skill name" };
    const planItem = planLookup.skillByRaw.get(trimmed);
    if (!planItem) {
      return resolveSkillToken(
        trimmed,
        params.maps,
        params.options,
        pendingNewSkills,
        unknownSkillCounts
      );
    }
    if (planItem.selectedAction === "IGNORE") {
      return {
        displayName: "",
        ignored: true,
        warning: `Ignored skill tag "${trimmed}".`,
      };
    }
    if (planItem.group === "NEEDS_DECISION") {
      return {
        displayName: trimmed,
        error: planItem.blockedReason ?? planItem.reason,
      };
    }
    if (
      (planItem.selectedAction === "USE_EXISTING" ||
        planItem.selectedAction === "MAP" ||
        planItem.selectedAction === "RESTORE") &&
      planItem.targetId
    ) {
      const display = planItem.targetName ?? trimmed;
      const warn =
        planItem.selectedAction === "RESTORE"
          ? `Skill "${display}" will be restored as Draft.`
          : planItem.targetStatus === "DRAFT"
          ? `Skill "${display}" is Draft (candidates will not see it until published).`
          : undefined;
      return {
        skillId: planItem.targetId,
        displayName: display,
        warning: warn,
      };
    }
    // CREATE
    const nameErr = validateNewEntityName("SKILL", trimmed);
    if (nameErr) {
      return { displayName: trimmed, error: nameErr };
    }
    const norm = normalizeSkillName(trimmed);
    if (!pendingNewSkills.has(norm)) {
      pendingNewSkills.set(norm, {
        name: trimmed,
        normalizedName: norm,
        skillGroup: planItem.skillGroup,
      });
    }
    return {
      pendingNewKey: norm,
      displayName: `${trimmed} (new draft)`,
    };
  };

  const resolveSmartArea = (rawToken: string): {
    areaId?: string;
    ignored?: boolean;
    warning?: string;
    error?: string;
  } => {
    const trimmed = rawToken.trim().replace(/\s+/g, " ");
    const planItem = planLookup.areaByRaw.get(trimmed);
    if (!planItem) {
      return resolveAreaToken(trimmed, params.maps, params.options, unknownAreaCounts);
    }
    if (planItem.selectedAction === "IGNORE") {
      return { ignored: true, warning: `Ignored area tag "${trimmed}".` };
    }
    if (planItem.group === "NEEDS_DECISION") {
      return { error: planItem.blockedReason ?? planItem.reason };
    }
    if (
      (planItem.selectedAction === "USE_EXISTING" ||
        planItem.selectedAction === "MAP" ||
        planItem.selectedAction === "USE_JOB_TITLE_AREA" ||
        planItem.selectedAction === "RESTORE") &&
      planItem.targetId
    ) {
      return { areaId: planItem.targetId };
    }
    const nameErr = validateNewEntityName("AREA", trimmed);
    if (nameErr) return { error: nameErr };
    return { areaId: `__NEW_AREA__:${trimmed}` };
  };

  const resolveSmartJobTitle = (rawToken: string): {
    jobTitleId?: string;
    jobTitleName?: string;
    ignored?: boolean;
    warning?: string;
    error?: string;
  } => {
    const trimmed = rawToken.trim().replace(/\s+/g, " ");
    const planItem = planLookup.jobTitleByRaw.get(trimmed);
    if (!planItem) {
      return resolveJobTitleToken(trimmed, params.maps, params.options, unknownJtCounts);
    }
    if (planItem.selectedAction === "IGNORE") {
      return { ignored: true, warning: `Ignored job title tag "${trimmed}".` };
    }
    if (planItem.group === "NEEDS_DECISION") {
      return { error: planItem.blockedReason ?? planItem.reason };
    }
    if (
      (planItem.selectedAction === "USE_EXISTING" ||
        planItem.selectedAction === "MAP" ||
        planItem.selectedAction === "RESTORE") &&
      planItem.targetId
    ) {
      return {
        jobTitleId: planItem.targetId,
        jobTitleName: planItem.targetName ?? trimmed,
      };
    }
    const nameErr = validateNewEntityName("JOB_TITLE", trimmed);
    if (nameErr) return { error: nameErr };
    return {
      jobTitleId: `__NEW_JT__:${trimmed}`,
      jobTitleName: trimmed,
    };
  };

  const seenExternalRefs = new Map<string, number>();
  const seenInFileMcq = new Map<string, number>();
  const seenInFileCoding = new Map<string, number>();
  const seenInFileJd = new Map<string, number>();

  const rows: ImportRowResultDTO[] = [];
  const preparedMcqs: PreparedMcqRow[] = [];
  const preparedCodings: PreparedCodingRow[] = [];
  const preparedJds: PreparedJdRow[] = [];

  let validRows = 0;
  let warningRows = 0;
  let errorRows = 0;
  let skippedDuplicates = 0;
  let nearDuplicateCapped = false;
  let codingRowCount = 0;
  const nearDupStart = Date.now();

  for (const row of params.parsed.rows) {
    const errors: string[] = [];
    const warnings: string[] = [];
    const resolvedSkills: string[] = [];
    const missingSkills: string[] = [];

    const extRef = getCell(row, "external_ref").trim() || undefined;
    if (extRef) {
      if (extRef.length > 100) {
        errors.push("external_ref must be at most 100 characters.");
      } else if (seenExternalRefs.has(extRef)) {
        errors.push(
          `Duplicate external_ref "${extRef}" (first seen at row ${seenExternalRefs.get(extRef)}).`
        );
      } else {
        seenExternalRefs.set(extRef, row.rowNumber);
      }
    }

    // Status column check (always import as DRAFT)
    const statusRaw = getCell(row, "status").trim();
    if (statusRaw && statusRaw.toUpperCase() !== "DRAFT") {
      warnings.push("Status is ignored: imports always create drafts");
    }

    // Determine row kind
    let rowKind: "MCQ" | "CODING" | "JOB_DESCRIPTION";
    if (params.kind === "QUESTIONS") {
      const kRaw = getCell(row, "kind").trim().toUpperCase();
      if (!kRaw || kRaw === "MCQ") {
        rowKind = "MCQ";
      } else if (kRaw === "CODING") {
        rowKind = "CODING";
        codingRowCount++;
        if (codingRowCount > MAX_CODING_ROWS_IN_MIXED) {
          errors.push(
            `Mixed sheet exceeds the maximum of ${MAX_CODING_ROWS_IN_MIXED} coding rows.`
          );
        }
      } else {
        errors.push(`Invalid Kind "${kRaw}". Expected MCQ, CODING, or blank.`);
        rowKind = "MCQ";
      }
    } else {
      rowKind = params.kind;
    }

    if (rowKind === "MCQ") {
      const override = params.rowOverrides?.[String(row.rowNumber)];
      const qText = override ? override.questionText : getCell(row, "question_text");
      const optA = override ? override.optionA : getCell(row, "option_a");
      const optB = override ? override.optionB : getCell(row, "option_b");
      const optC = override ? override.optionC : getCell(row, "option_c");
      const optD = override ? override.optionD : getCell(row, "option_d");
      const correctRaw = override
        ? override.correctOption
        : getCell(row, "correct_option").trim().toUpperCase();
      const diffRaw = override ? override.difficulty : getCell(row, "difficulty");
      const explanation = getCell(row, "explanation");
      const skillsRaw = getCell(row, "skills");
      const areasRaw = getCell(row, "areas");
      const jtsRaw = getCell(row, "job_titles");

      const difficulty = parseDifficultyVariant(diffRaw);
      if (!difficulty) {
        errors.push(`Invalid difficulty "${diffRaw.trim()}". Use Easy, Medium, or Hard.`);
      }
      if (!["A", "B", "C", "D"].includes(correctRaw)) {
        errors.push(`Invalid correct_option "${correctRaw}". Must be A, B, C, or D.`);
      }

      const skillTokens = skillsRaw
        .split("|")
        .map((s) => s.trim())
        .filter(Boolean);
      const skillIds: string[] = [];
      const pendingSkillKeys: string[] = [];
      for (const tok of skillTokens) {
        const res = resolveSmartSkill(tok);
        if (res.error) errors.push(res.error);
        if (res.warning) warnings.push(res.warning);
        if (res.skillId && !skillIds.includes(res.skillId)) {
          skillIds.push(res.skillId);
          resolvedSkills.push(res.displayName);
        } else if (res.pendingNewKey && !pendingSkillKeys.includes(res.pendingNewKey)) {
          pendingSkillKeys.push(res.pendingNewKey);
          missingSkills.push(tok);
          resolvedSkills.push(res.displayName);
        }
      }

      const areaTokens = areasRaw
        .split("|")
        .map((s) => s.trim())
        .filter(Boolean);
      const areaIds: string[] = [];
      for (const tok of areaTokens) {
        const res = resolveSmartArea(tok);
        if (res.error) errors.push(res.error);
        if (res.warning) warnings.push(res.warning);
        if (res.areaId && !areaIds.includes(res.areaId)) {
          areaIds.push(res.areaId);
        }
      }

      const jtTokens = jtsRaw
        .split("|")
        .map((s) => s.trim())
        .filter(Boolean);
      const jobTitleIds: string[] = [];
      if (jtTokens.length === 0 && params.options.defaultJobTitleId) {
        jobTitleIds.push(params.options.defaultJobTitleId);
      } else {
        for (const tok of jtTokens) {
          const res = resolveSmartJobTitle(tok);
          if (res.error) errors.push(res.error);
          if (res.warning) warnings.push(res.warning);
          if (res.jobTitleId && !jobTitleIds.includes(res.jobTitleId)) {
            jobTitleIds.push(res.jobTitleId);
          }
        }
      }

      const zodRes = CreateMcqQuestionSchema.safeParse({
        kind: "MCQ",
        questionText: qText,
        difficulty: difficulty ?? "MEDIUM",
        explanation: explanation.trim() ? explanation : null,
        options: [
          { optionKey: "A", text: optA, isCorrect: correctRaw === "A" },
          { optionKey: "B", text: optB, isCorrect: correctRaw === "B" },
          { optionKey: "C", text: optC, isCorrect: correctRaw === "C" },
          { optionKey: "D", text: optD, isCorrect: correctRaw === "D" },
        ],
        skillIds:
          skillIds.length + pendingSkillKeys.length > 0
            ? [...skillIds, ...pendingSkillKeys]
            : [],
        areaIds,
        jobTitleIds,
        origin: "MANUAL",
      });

      if (!zodRes.success) {
        for (const issue of zodRes.error.errors) {
          errors.push(issue.message);
        }
      } else if (hasCaseOnlyOptionDuplicates(zodRes.data.options)) {
        warnings.push("Two or more options differ only by letter case.");
      }

      let isSkippedDup = false;
      if (zodRes.success) {
        const norm = normalizeQuestionForDupCheck(zodRes.data.questionText);
        if (seenInFileMcq.has(norm)) {
          errors.push(
            `Duplicate question_text within file (first seen at row ${seenInFileMcq.get(norm)}).`
          );
        } else {
          seenInFileMcq.set(norm, row.rowNumber);
          const dbDupId = params.maps.existingMcqByNorm.get(norm);
          if (dbDupId) {
            if (params.options.skipDuplicates) {
              isSkippedDup = true;
              warnings.push(`Skipped duplicate of existing question ${dbDupId}.`);
            } else {
              errors.push(`Exact duplicate of existing question ${dbDupId}.`);
            }
          } else if (
            Date.now() - nearDupStart < NEAR_DUP_TIME_BUDGET_MS &&
            skillIds.length > 0
          ) {
            const qTokens = tokenizeSimple(zodRes.data.questionText);
            for (const sid of skillIds) {
              const pool = params.maps.mcqBySkill.get(sid) ?? [];
              if (pool.length >= NEAR_DUP_CAP_PER_ROW) {
                nearDuplicateCapped = true;
              }
              const hit = pool.find((p) => jaccard(qTokens, p.tokens) >= 0.72);
              if (hit) {
                warnings.push(`Near-duplicate of question ${hit.id}.`);
                break;
              }
            }
          } else if (skillIds.length > 0) {
            nearDuplicateCapped = true;
          }
        }
      }

      const rowStatus =
        errors.length > 0
          ? "ERROR"
          : isSkippedDup
            ? "SKIPPED"
            : warnings.length > 0
              ? "WARNING"
              : "VALID";

      if (rowStatus === "ERROR") errorRows++;
      else if (rowStatus === "SKIPPED") skippedDuplicates++;
      else if (rowStatus === "WARNING") {
        validRows++;
        warningRows++;
      } else {
        validRows++;
      }

      if (errors.length === 0 && !isSkippedDup && zodRes.success) {
        preparedMcqs.push({
          rowNumber: row.rowNumber,
          externalRef: extRef,
          questionText: zodRes.data.questionText,
          difficulty: zodRes.data.difficulty,
          explanation: zodRes.data.explanation ?? null,
          options: zodRes.data.options,
          skillIds,
          pendingSkillKeys,
          areaIds,
          jobTitleIds,
        });
      }

      if (rows.length < 500) {
        rows.push({
          rowNumber: row.rowNumber,
          status: rowStatus,
          externalRef: extRef,
          preview: {
            kind: "MCQ",
            question: qText.slice(0, 120),
            difficulty: diffRaw.trim(),
          },
          resolvedSkills,
          missingSkills,
          errors,
          warnings,
        });
      }
    } else if (rowKind === "CODING") {
      const rawTitle = getCell(row, "title").trim();
      const rawQuestion = getCell(row, "question_text").trim();
      const title = rawTitle || rawQuestion.slice(0, 120);
      const rawStatement = getCell(row, "problem_statement").trim();
      const problemStatement =
        rawStatement ||
        (rawQuestion.length >= 20
          ? rawQuestion
          : `${rawQuestion} (See starter code and test cases.)`.padEnd(20, " "));

      const starterCode = getCell(row, "starter_code");
      const rawLang = getCell(row, "language").trim().toLowerCase();
      const language: "javascript" | "python" =
        rawLang === "python"
          ? "python"
          : !rawLang && starterCode.includes("def ")
            ? "python"
            : "javascript";

      if (rawLang && rawLang !== "javascript" && rawLang !== "python") {
        errors.push(`Invalid language "${rawLang}". Must be javascript or python.`);
      }

      const rawFnName = getCell(row, "function_name").trim();
      const functionName = rawFnName || inferFunctionName(starterCode, language);

      const constraints = getCell(row, "constraints");
      const diffRaw = getCell(row, "difficulty");
      const skillsRaw = getCell(row, "skills");
      const jtsRaw = getCell(row, "job_titles");
      const testsRaw = getCell(row, "tests");
      const shownRaw = getCell(row, "shown_tests");
      const hiddenRaw = getCell(row, "hidden_tests");
      const referenceSolution = getCell(row, "reference_solution");

      const difficulty = parseDifficultyVariant(diffRaw);
      if (!difficulty) {
        errors.push(`Invalid difficulty "${diffRaw.trim()}". Use Easy, Medium, or Hard.`);
      }

      let parsedTests: Array<{
        name?: string | null;
        input: string;
        expectedOutput: string;
        visibility: "PUBLIC" | "HIDDEN";
      }> = [];

      if (testsRaw.trim()) {
        try {
          const rawArr = JSON.parse(testsRaw);
          if (!Array.isArray(rawArr)) {
            errors.push("tests column must be a JSON array.");
          } else {
            parsedTests = rawArr.map((item: Record<string, unknown>) => ({
              name: typeof item.name === "string" ? item.name : null,
              input: JSON.stringify(item.input),
              expectedOutput: JSON.stringify(item.expected_output),
              visibility:
                String(item.visibility ?? "").toUpperCase() === "HIDDEN"
                  ? "HIDDEN"
                  : "PUBLIC",
            }));
          }
        } catch {
          errors.push("tests column must contain valid JSON.");
        }
      } else {
        const shownRes = parseTeamTestList(shownRaw, "PUBLIC", "ShownTests");
        const hiddenRes = parseTeamTestList(hiddenRaw, "HIDDEN", "HiddenTests");
        if (shownRes.error) errors.push(shownRes.error);
        if (hiddenRes.error) errors.push(hiddenRes.error);
        parsedTests = [...shownRes.tests, ...hiddenRes.tests];
      }

      const skillTokens = skillsRaw
        .split("|")
        .map((s) => s.trim())
        .filter(Boolean);
      const skillIds: string[] = [];
      const pendingSkillKeys: string[] = [];
      for (const tok of skillTokens) {
        const res = resolveSmartSkill(tok);
        if (res.error) errors.push(res.error);
        if (res.warning) warnings.push(res.warning);
        if (res.skillId && !skillIds.includes(res.skillId)) {
          skillIds.push(res.skillId);
          resolvedSkills.push(res.displayName);
        } else if (res.pendingNewKey && !pendingSkillKeys.includes(res.pendingNewKey)) {
          pendingSkillKeys.push(res.pendingNewKey);
          missingSkills.push(tok);
          resolvedSkills.push(res.displayName);
        }
      }

      const jtTokens = jtsRaw
        .split("|")
        .map((s) => s.trim())
        .filter(Boolean);
      const jobTitleIds: string[] = [];
      if (jtTokens.length === 0 && params.options.defaultJobTitleId) {
        jobTitleIds.push(params.options.defaultJobTitleId);
      } else {
        for (const tok of jtTokens) {
          const res = resolveSmartJobTitle(tok);
          if (res.error) errors.push(res.error);
          if (res.warning) warnings.push(res.warning);
          if (res.jobTitleId && !jobTitleIds.includes(res.jobTitleId)) {
            jobTitleIds.push(res.jobTitleId);
          }
        }
      }

      const zodRes = CreateCodingQuestionSchema.safeParse({
        kind: "CODING",
        title,
        problemStatement,
        difficulty: difficulty ?? "MEDIUM",
        language,
        functionName,
        starterCode: starterCode.trim() ? starterCode : null,
        constraints: constraints.trim() ? constraints : null,
        referenceSolution: referenceSolution.trim() ? referenceSolution : null,
        testCases: parsedTests,
        skillIds:
          skillIds.length + pendingSkillKeys.length > 0
            ? [...skillIds, ...pendingSkillKeys]
            : [],
        jobTitleIds,
      });

      if (!zodRes.success) {
        for (const issue of zodRes.error.errors) {
          errors.push(issue.message);
        }
      }

      let isSkippedDup = false;
      if (zodRes.success) {
        const dupKey = `${normalizeQuestionForDupCheck(zodRes.data.title)}::${zodRes.data.functionName.toLowerCase()}`;
        if (seenInFileCoding.has(dupKey)) {
          errors.push(
            `Duplicate coding title + function_name within file (first seen at row ${seenInFileCoding.get(dupKey)}).`
          );
        } else {
          seenInFileCoding.set(dupKey, row.rowNumber);
          const dbDupId = params.maps.existingCodingByKey.get(dupKey);
          if (dbDupId) {
            if (params.options.skipDuplicates) {
              isSkippedDup = true;
              warnings.push(`Skipped duplicate of coding question ${dbDupId}.`);
            } else {
              errors.push(`Exact duplicate of coding question ${dbDupId}.`);
            }
          }
        }
      }

      const rowStatus =
        errors.length > 0
          ? "ERROR"
          : isSkippedDup
            ? "SKIPPED"
            : warnings.length > 0
              ? "WARNING"
              : "VALID";

      if (rowStatus === "ERROR") errorRows++;
      else if (rowStatus === "SKIPPED") skippedDuplicates++;
      else if (rowStatus === "WARNING") {
        validRows++;
        warningRows++;
      } else {
        validRows++;
      }

      if (errors.length === 0 && !isSkippedDup && zodRes.success) {
        preparedCodings.push({
          rowNumber: row.rowNumber,
          externalRef: extRef,
          title: zodRes.data.title,
          problemStatement: zodRes.data.problemStatement,
          language: zodRes.data.language,
          functionName: zodRes.data.functionName,
          starterCode: zodRes.data.starterCode ?? null,
          constraints: zodRes.data.constraints ?? null,
          difficulty: zodRes.data.difficulty,
          referenceSolution: zodRes.data.referenceSolution ?? null,
          testCases: zodRes.data.testCases,
          skillIds,
          pendingSkillKeys,
          jobTitleIds,
        });
      }

      if (rows.length < 500) {
        rows.push({
          rowNumber: row.rowNumber,
          status: rowStatus,
          externalRef: extRef,
          preview: {
            kind: "CODING",
            title: title.slice(0, 100),
            language,
            difficulty: diffRaw.trim(),
          },
          resolvedSkills,
          missingSkills,
          errors,
          warnings,
        });
      }
    } else {
      // JOB_DESCRIPTION
      const jtRaw = getCell(row, "job_title").trim();
      const bandRaw = getCell(row, "experience_band");
      const bandMeta = getCellMeta(row, "experience_band");
      const titleRaw = getCell(row, "title").trim();
      const contentRaw = getCell(row, "content");
      const skillsRaw = getCell(row, "skills");

      let resolvedJobTitleId = "";
      let resolvedJobTitleName = "";
      if (!jtRaw && params.options.defaultJobTitleId) {
        const def = params.maps.jobTitleById.get(params.options.defaultJobTitleId);
        if (!def) {
          errors.push("Selected default job title does not exist.");
        } else if (!def.active) {
          errors.push(`Default job title "${def.name}" is archived.`);
        } else if (def.areaClassification !== "ROLE_BASED") {
          errors.push(`Default job title "${def.name}" is not in a ROLE_BASED area.`);
        } else {
          resolvedJobTitleId = def.id;
          resolvedJobTitleName = def.name;
        }
      } else {
        const jtRes = resolveSmartJobTitle(jtRaw);
        if (jtRes.error) errors.push(jtRes.error);
        if (jtRes.warning) warnings.push(jtRes.warning);
        resolvedJobTitleId = jtRes.jobTitleId ?? "";
        resolvedJobTitleName = jtRes.jobTitleName ?? "";
      }

      const bandRes = parseExperienceBandVariant(bandRaw, bandMeta);
      if ("error" in bandRes) {
        errors.push(bandRes.error);
      }

      const experienceBand = "band" in bandRes ? bandRes.band : "2-5";
      const effectiveTitle =
        titleRaw ||
        (resolvedJobTitleName
          ? `${resolvedJobTitleName} - ${EXPERIENCE_BAND_LABELS[experienceBand]}`
          : "Job Description");

      const skillTokens = skillsRaw
        .split("|")
        .map((s) => s.trim())
        .filter(Boolean);
      const skillIds: string[] = [];
      const pendingSkillKeys: string[] = [];
      let needsAiMatch = false;

      if (skillTokens.length > 0) {
        for (const tok of skillTokens) {
          const res = resolveSmartSkill(tok);
          if (res.error) errors.push(res.error);
          if (res.warning) warnings.push(res.warning);
          if (res.skillId && !skillIds.includes(res.skillId)) {
            skillIds.push(res.skillId);
            resolvedSkills.push(res.displayName);
          } else if (res.pendingNewKey && !pendingSkillKeys.includes(res.pendingNewKey)) {
            pendingSkillKeys.push(res.pendingNewKey);
            missingSkills.push(tok);
            resolvedSkills.push(res.displayName);
          }
        }
      } else if (contentRaw.trim().length >= 20) {
        const extracted = extractSkillsDeterministic(
          contentRaw,
          params.maps.allActiveSkillsForExtractor
        );
        for (const sid of extracted.matchedSkillIds.slice(0, 30)) {
          const s = params.maps.allActiveSkillsForExtractor.find((x) => x.id === sid);
          if (s) {
            skillIds.push(s.id);
            resolvedSkills.push(s.name);
          }
        }
        if (skillIds.length === 0) {
          needsAiMatch = true;
          if (params.options.useAiForUnmatched) {
            warnings.push(
              "No deterministic skill match; AI skill matching will run at commit."
            );
          } else {
            warnings.push("No skills matched from content.");
          }
        }
      }

      const zodRes = CreateJobDescriptionSchema.safeParse({
        title: effectiveTitle,
        content: contentRaw,
        experienceBand,
        origin: "MANUAL",
        skillIds: skillIds.slice(0, 30),
      });
      if (!zodRes.success) {
        for (const issue of zodRes.error.errors) {
          errors.push(issue.message);
        }
      }

      let isSkippedDup = false;
      if (zodRes.success && resolvedJobTitleId) {
        const normContent = normalizeJdContent(zodRes.data.content)
          .replace(/\s+/g, " ")
          .toLowerCase();
        const dupKey = `${resolvedJobTitleId}::${experienceBand}::${normContent}`;
        if (seenInFileJd.has(dupKey)) {
          errors.push(
            `Duplicate job description within file (first seen at row ${seenInFileJd.get(dupKey)}).`
          );
        } else {
          seenInFileJd.set(dupKey, row.rowNumber);
          const dbDupId = params.maps.existingJdByKey.get(dupKey);
          if (dbDupId) {
            if (params.options.skipDuplicates) {
              isSkippedDup = true;
              warnings.push(`Skipped duplicate of existing JD ${dbDupId}.`);
            } else {
              errors.push(`Exact duplicate of existing JD ${dbDupId}.`);
            }
          }
        }
      }

      const rowStatus =
        errors.length > 0
          ? "ERROR"
          : isSkippedDup
            ? "SKIPPED"
            : warnings.length > 0
              ? "WARNING"
              : "VALID";

      if (rowStatus === "ERROR") errorRows++;
      else if (rowStatus === "SKIPPED") skippedDuplicates++;
      else if (rowStatus === "WARNING") {
        validRows++;
        warningRows++;
      } else {
        validRows++;
      }

      if (errors.length === 0 && !isSkippedDup && zodRes.success && resolvedJobTitleId) {
        preparedJds.push({
          rowNumber: row.rowNumber,
          externalRef: extRef,
          jobTitleId: resolvedJobTitleId,
          experienceBand,
          experienceLevel: bandToExperienceLevel(experienceBand),
          title: zodRes.data.title,
          content: zodRes.data.content,
          skillIds: skillIds.slice(0, 30),
          pendingSkillKeys,
          needsAiMatch,
        });
      }

      if (rows.length < 500) {
        rows.push({
          rowNumber: row.rowNumber,
          status: rowStatus,
          externalRef: extRef,
          preview: {
            jobTitle: resolvedJobTitleName || jtRaw,
            band: EXPERIENCE_BAND_LABELS[experienceBand],
            title: effectiveTitle.slice(0, 80),
          },
          resolvedSkills,
          missingSkills,
          errors,
          warnings,
        });
      }
    }
  }

  if (pendingNewSkills.size > MAX_CREATED_SKILLS_PER_IMPORT) {
    throw new AdminApiError(
      `Creating ${pendingNewSkills.size} missing skills exceeds the limit of ${MAX_CREATED_SKILLS_PER_IMPORT} per import.`,
      400
    );
  }

  const buildUnresolvedList = (
    countsMap: Map<string, number>,
    candidates: Array<{ id: string; name: string }>
  ): UnresolvedTagItemDTO[] =>
    Array.from(countsMap.entries()).map(([rawName, rowCount]) => ({
      rawName,
      rowCount,
      suggestions: findTopSimilarItems(rawName, candidates, 5),
    }));

  const unresolvedNames = {
    skills: buildUnresolvedList(
      unknownSkillCounts,
      params.maps.allActiveSkillsForExtractor
    ),
    areas: buildUnresolvedList(unknownAreaCounts, params.maps.allActiveAreas),
    jobTitles: buildUnresolvedList(
      unknownJtCounts,
      params.maps.allActiveRoleJobTitles
    ),
  };

  const answerBalance = computeAnswerBalance(preparedMcqs);

  const serializeObserved = (map: Map<string, ObservedTagUsage>) =>
    Array.from(map.values()).map((o) => ({
      rawName: o.rawName,
      rowCount: o.rowCount,
      coJobTitles: Array.from(o.coJobTitles),
      coAreas: Array.from(o.coAreas),
      coCategories: Array.from(o.coCategories),
      coSkills: Array.from(o.coSkills),
      coAssessmentTypes: Array.from(o.coAssessmentTypes),
      coSkillGroups: Array.from(o.coSkillGroups),
    }));

  return {
    summary: {
      kind: params.kind,
      fileName: params.fileName,
      fileHash: params.fileHash,
      totalRows: params.parsed.rows.length,
      validRows,
      warningRows,
      errorRows,
      skippedDuplicates,
      skillsToCreate: Array.from(pendingNewSkills.values()).map((s) => ({
        name: s.name,
        normalizedName: s.normalizedName,
      })),
      missingRequiredColumns,
      foundColumns,
      requiredColumns,
      unknownColumns,
      nearDuplicateCapped,
      unresolvedNames,
      answerBalance,
      smartPlan,
      overrideCount: params.rowOverrides ? Object.keys(params.rowOverrides).length : 0,
      rows,
    },
    smartPlan,
    observedTags: {
      skills: serializeObserved(observedSkills),
      areas: serializeObserved(observedAreas),
      jobTitles: serializeObserved(observedJobTitles),
      categories: serializeObserved(observedCategories),
      hasStatusLive,
    },
    preparedMcqs,
    preparedCodings,
    preparedJds,
  };
}

export async function validateImport(
  admin: AdminUser,
  params: {
    kind: ImportKind;
    fileName: string;
    mimeType?: string;
    buffer: Buffer;
    options: ImportOptions;
    revalidationJobId?: string;
    enforceRateLimit?: boolean;
  },
  db: AnyDb = prisma
): Promise<ImportValidationSummaryDTO> {
  assertCanImport(admin);

  const fileHash = computeFileHash(params.buffer);

  // If re-validating an existing VALIDATED job (e.g., resolving unknown names),
  // update that job in-place without consuming another upload rate-limit slot.
  let existingRevalJob: {
    id: string;
    rowOverrides?: Record<string, ImportRowOverrideDTO>;
  } | null = null;
  if (params.revalidationJobId) {
    const found = await db.admin_import_jobs.findUnique({
      where: { id: params.revalidationJobId },
      select: {
        id: true,
        admin_user_id: true,
        status: true,
        file_hash: true,
        kind: true,
        summary: true,
      },
    });
    if (
      found &&
      (found.admin_user_id === admin.userId || can(admin.role, "edit_any")) &&
      found.status === "VALIDATED" &&
      found.file_hash === fileHash &&
      found.kind === params.kind
    ) {
      const prevSum = (found.summary ?? {}) as {
        rowOverrides?: Record<string, ImportRowOverrideDTO>;
      };
      existingRevalJob = { id: found.id, rowOverrides: prevSum.rowOverrides };
    }
  }

  if (!existingRevalJob && params.enforceRateLimit !== false) {
    const rl = await checkAdminImportRateLimit(admin.userId, "validate");
    if (!rl.allowed) {
      const { validatePerHour } = getAdminImportRateLimitConfig();
      throw new AdminApiError(
        `Import validation rate limit reached (${validatePerHour} per hour). Please wait before validating again.`,
        429
      );
    }
  }

  await purgeOldValidatedJobs(db);

  const parsed = await parseImportFileBuffer({
    kind: params.kind,
    fileName: params.fileName,
    mimeType: params.mimeType,
    buffer: params.buffer,
  });

  const maps = await loadCatalogMaps(params.kind, db);
  const evaluated = evaluateImportRows({
    kind: params.kind,
    fileName: params.fileName,
    fileHash,
    parsed,
    options: params.options,
    maps,
    admin,
    rowOverrides: existingRevalJob?.rowOverrides,
  });

  const effectiveOptions: ImportOptions = {
    ...params.options,
    ...(evaluated.summary.answerBalance?.recommendShuffle &&
    params.options.shuffleOptions === undefined
      ? { shuffleOptions: true }
      : {}),
  };

  const summaryPayload = {
    rows: evaluated.summary.rows,
    skillsToCreate: evaluated.summary.skillsToCreate,
    skippedDuplicates: evaluated.summary.skippedDuplicates,
    nearDuplicateCapped: evaluated.summary.nearDuplicateCapped,
    unknownColumns: evaluated.summary.unknownColumns,
    answerBalance: evaluated.summary.answerBalance,
    smartPlan: evaluated.smartPlan,
    observedTags: evaluated.observedTags,
    ...(existingRevalJob?.rowOverrides
      ? { rowOverrides: existingRevalJob.rowOverrides }
      : {}),
  } as unknown as Prisma.InputJsonValue;

  if (existingRevalJob) {
    await db.admin_import_jobs.update({
      where: { id: existingRevalJob.id },
      data: {
        total_rows: evaluated.summary.totalRows,
        valid_rows: evaluated.summary.validRows,
        error_rows: evaluated.summary.errorRows,
        options: effectiveOptions as unknown as Prisma.InputJsonValue,
        summary: summaryPayload,
      },
    });
    return {
      jobId: existingRevalJob.id,
      ...evaluated.summary,
    };
  }

  const jobId = `imp-${randomUUID().slice(0, 12)}`;
  await db.admin_import_jobs.create({
    data: {
      id: jobId,
      admin_user_id: admin.userId,
      kind: params.kind,
      file_name: params.fileName.slice(0, 255),
      file_hash: fileHash,
      status: "VALIDATED",
      total_rows: evaluated.summary.totalRows,
      valid_rows: evaluated.summary.validRows,
      error_rows: evaluated.summary.errorRows,
      created_count: 0,
      options: effectiveOptions as unknown as Prisma.InputJsonValue,
      summary: summaryPayload,
    },
  });

  return {
    jobId,
    ...evaluated.summary,
  };
}

export async function commitImport(
  admin: AdminUser,
  params: {
    jobId: string;
    fileName: string;
    mimeType?: string;
    buffer: Buffer;
    options: ImportOptions;
    importAgain?: boolean;
    enforceRateLimit?: boolean;
  },
  db: AnyDb = prisma
): Promise<ImportCommitResultDTO> {
  assertCanImport(admin);

  if (params.enforceRateLimit !== false) {
    const rl = await checkAdminImportRateLimit(admin.userId, "commit");
    if (!rl.allowed) {
      const { commitPerHour } = getAdminImportRateLimitConfig();
      throw new AdminApiError(
        `Import commit rate limit reached (${commitPerHour} per hour). Please wait before committing again.`,
        429
      );
    }
  }

  const job = await db.admin_import_jobs.findUnique({
    where: { id: params.jobId },
  });
  if (!job || job.admin_user_id !== admin.userId) {
    throw new AdminApiError("Import validation job not found.", 404);
  }
  if (job.status !== "VALIDATED") {
    throw new AdminApiError(
      `Import job is already ${job.status.toLowerCase()} and cannot be committed again.`,
      409
    );
  }

  const fileHash = computeFileHash(params.buffer);
  if (job.file_hash !== fileHash) {
    throw new AdminApiError(
      "Uploaded file does not match the validated file. Please re-validate first.",
      400
    );
  }

  const kind = job.kind as ImportKind;

  const existingCommitted = await db.admin_import_jobs.findFirst({
    where: {
      admin_user_id: admin.userId,
      kind,
      file_hash: fileHash,
      status: "COMMITTED",
    },
    select: { id: true },
  });

  if (existingCommitted && !params.importAgain) {
    throw new AdminApiError(
      "This file has already been imported. Confirm 'Import again' to proceed.",
      409,
      { requiresImportAgain: true }
    );
  }

  const previousSummary = (job.summary ?? {}) as {
    rows?: ImportRowResultDTO[];
    rowOverrides?: Record<string, ImportRowOverrideDTO>;
  };

  // (a) Re-validate against CURRENT database BEFORE transaction
  const parsed = await parseImportFileBuffer({
    kind,
    fileName: params.fileName,
    mimeType: params.mimeType,
    buffer: params.buffer,
  });
  const maps = await loadCatalogMaps(kind, db);
  const evaluated = evaluateImportRows({
    kind,
    fileName: params.fileName,
    fileHash,
    parsed,
    options: params.options,
    maps,
    admin,
    rowOverrides: previousSummary.rowOverrides,
  });

  if (evaluated.summary.missingRequiredColumns.length > 0) {
    throw new AdminApiError(
      `Missing required columns: ${evaluated.summary.missingRequiredColumns.join(", ")}`,
      400
    );
  }

  if (evaluated.smartPlan.needsDecisionCount > 0) {
    throw new AdminApiError(
      "Resolve all pending plan decisions before importing.",
      400
    );
  }

  if (
    params.options.linkSkillsToJobTitles &&
    !evaluated.smartPlan.canLinkSkillsToSelectedJobTitles
  ) {
    throw new AdminApiError(
      "Add-only admins cannot link skills to existing Live job titles or another admin's draft.",
      403
    );
  }

  const prevRowMap = new Map(
    (previousSummary.rows ?? []).map((r) => [r.rowNumber, r.status])
  );
  let changedSincePreviewCount = 0;
  for (const r of evaluated.summary.rows) {
    const prevStatus = prevRowMap.get(r.rowNumber);
    if (prevStatus && prevStatus !== r.status) {
      changedSincePreviewCount++;
    }
  }

  const rowsToInsert =
    evaluated.preparedMcqs.length +
    evaluated.preparedCodings.length +
    evaluated.preparedJds.length;
  if (rowsToInsert > 0) {
    const rawCap = process.env.ADMIN_IMPORT_ROWS_PER_DAY;
    const parsedCap = rawCap ? Number.parseInt(rawCap.trim(), 10) : Number.NaN;
    const dailyRowCap =
      Number.isFinite(parsedCap) && parsedCap > 0 ? parsedCap : 10000;
    const utcDayStart = new Date();
    utcDayStart.setUTCHours(0, 0, 0, 0);
    let committedToday = 0;
    if (typeof db.admin_import_jobs.aggregate === "function") {
      const agg = await db.admin_import_jobs.aggregate({
        where: {
          admin_user_id: admin.userId,
          status: "COMMITTED",
          committed_at: { gte: utcDayStart },
        },
        _sum: { created_count: true },
      });
      committedToday = agg._sum.created_count ?? 0;
    }
    if (committedToday + rowsToInsert > dailyRowCap) {
      throw new AdminApiError(
        `Daily import row limit reached (${committedToday.toLocaleString()} of ${dailyRowCap.toLocaleString()} rows committed today in UTC; this import needs ${rowsToInsert.toLocaleString()}). Please try again after 00:00 UTC.`,
        429
      );
    }
  }

  // (b) Optional JD AI skill matching BEFORE transaction (max 25 rows, atomic budget)
  let aiMatchedRowsCount = 0;
  let aiWarningCount = 0;
  if (kind === "JOB_DESCRIPTION" && params.options.useAiForUnmatched) {
    const unmatched = evaluated.preparedJds
      .filter((jd) => jd.needsAiMatch)
      .slice(0, MAX_AI_JD_ROWS_PER_IMPORT);

    if (unmatched.length > 0) {
      const candidateSkills = maps.allActiveSkillsForExtractor
        .slice(0, 400)
        .map((s) => ({ id: s.id, name: s.name }));

      let reserved = 0;
      let dateUtc = "";
      try {
        const resv = await enforceAdminAiBudgetAndRateLimit(
          admin.userId,
          unmatched.length,
          db as PrismaClient
        );
        reserved = unmatched.length;
        dateUtc = resv.dateUtc;

        let actualMade = 0;
        for (const jd of unmatched) {
          try {
            const resp = await adminAnalyzeSkills({
              jdText: jd.content.slice(0, 8000),
              candidateSkills,
              maxProposals: 0,
            });
            actualMade += resp.llmRequestsMade;
            if (resp.matchedSkillIds.length > 0) {
              jd.skillIds = Array.from(
                new Set([...jd.skillIds, ...resp.matchedSkillIds])
              ).slice(0, 30);
              aiMatchedRowsCount++;
            }
          } catch (err) {
            actualMade +=
              err instanceof AdminAiCallError ? (err.llmRequestsMade ?? 0) : 0;
            aiWarningCount++;
          }
        }
        await reconcileAdminAiUsage(
          admin.userId,
          dateUtc,
          reserved,
          actualMade,
          db as PrismaClient
        );
      } catch {
        aiWarningCount += unmatched.length;
      }
    }
  }

  const createdCategoryIds: string[] = [];
  const createdAreaIds: string[] = [];
  const createdJobTitleIds: string[] = [];
  const createdSkillIds: string[] = [];
  const createdEntitiesSummary: Array<{
    entityType: "CATEGORY" | "AREA" | "JOB_TITLE" | "SKILL";
    id: string;
    name: string;
  }> = [];
  let linksCreatedCount = 0;
  const createdIds: string[] = [];
  const committedAt = new Date();
  const storedFileHash =
    existingCommitted && params.importAgain
      ? `${fileHash}:again:${job.id}`
      : fileHash;
  const shouldShuffle = Boolean(params.options.shuffleOptions);

  // (c) Open ONE transaction that ONLY writes
  const runWriteTx = async (tx: TxClient) => {
    const flipped = await tx.admin_import_jobs.updateMany({
      where: {
        id: job.id,
        admin_user_id: admin.userId,
        status: "VALIDATED",
      },
      data: {
        status: "COMMITTED",
        file_hash: storedFileHash,
        committed_at: committedAt,
      },
    });
    if (flipped.count !== 1) {
      throw new AdminApiError(
        "Import job was already processed concurrently.",
        409
      );
    }

    const plan = evaluated.smartPlan;
    const newCategoryIdByRaw = new Map<string, string>();
    const newAreaIdByRaw = new Map<string, string>();
    const newJobTitleIdByRaw = new Map<string, string>();
    const newSkillIdByNorm = new Map<string, string>();
    const newSkillIdByRaw = new Map<string, string>();

    const usedCategoryIds = new Set<string>();
    const usedAreaIds = new Set<string>();
    const usedJobTitleIds = new Set<string>();
    const usedSkillIds = new Set<string>();

    // 0. Restore any ARCHIVED_MATCH items selected for RESTORE
    for (const item of plan.items) {
      if (item.selectedAction !== "RESTORE" || !item.targetId) continue;
      if (item.entityKind === "CATEGORY") {
        await tx.category.update({
          where: { id: item.targetId },
          data: { active: true, publish_status: "DRAFT", updated_by: admin.userId, updated_at: committedAt },
        });
        usedCategoryIds.add(item.targetId);
      } else if (item.entityKind === "AREA") {
        await tx.areaOfInterest.update({
          where: { id: item.targetId },
          data: { active: true, publish_status: "DRAFT", updated_by: admin.userId, updated_at: committedAt },
        });
        usedAreaIds.add(item.targetId);
      } else if (item.entityKind === "JOB_TITLE") {
        await tx.jobTitle.update({
          where: { id: item.targetId },
          data: { active: true, publish_status: "DRAFT", updated_by: admin.userId, updated_at: committedAt },
        });
        usedJobTitleIds.add(item.targetId);
      } else if (item.entityKind === "SKILL") {
        await tx.skill.update({
          where: { id: item.targetId },
          data: { active: true, publish_status: "DRAFT", updated_by: admin.userId, updated_at: committedAt },
        });
        usedSkillIds.add(item.targetId);
      }
      await writeAudit(tx, {
        adminUserId: admin.userId,
        action: "RESTORE",
        entityType: item.entityKind === "AREA" ? "AREA" : item.entityKind,
        entityId: item.targetId,
        after: { active: true, publishStatus: "DRAFT", source: "import", importJobId: job.id },
      });
    }

    // Track existing/mapped items for publish-import
    for (const item of plan.items) {
      if (!item.targetId) continue;
      if (item.entityKind === "CATEGORY") usedCategoryIds.add(item.targetId);
      else if (item.entityKind === "AREA") usedAreaIds.add(item.targetId);
      else if (item.entityKind === "JOB_TITLE") usedJobTitleIds.add(item.targetId);
      else if (item.entityKind === "SKILL") usedSkillIds.add(item.targetId);
    }

    // 1a. Create NEW categories (DRAFT)
    let nextCatOrder =
      maps.snapshot.categories.reduce((m, c) => Math.max(m, c.displayOrder), -1) + 1;
    for (const item of plan.items) {
      if (item.entityKind !== "CATEGORY" || item.selectedAction !== "CREATE") continue;
      const cleanName = normalizeCatalogName(item.rawName);
      const { slug, id: catId } = await resolveUniqueSlugAndId(
        tx,
        "category",
        cleanName,
        "cat"
      );
      const catKind = item.categoryKind ?? "JOB_TRACK";
      await tx.category.create({
        data: {
          id: catId,
          name: cleanName,
          slug,
          kind: catKind,
          displayOrder: nextCatOrder++,
          publish_status: "DRAFT",
          active: true,
          created_by: admin.userId,
          updated_by: admin.userId,
          updated_at: committedAt,
        },
      });
      newCategoryIdByRaw.set(item.rawName, catId);
      createdCategoryIds.push(catId);
      createdEntitiesSummary.push({ entityType: "CATEGORY", id: catId, name: cleanName });
      await writeAudit(tx, {
        adminUserId: admin.userId,
        action: "CREATE",
        entityType: "CATEGORY",
        entityId: catId,
        after: { name: cleanName, kind: catKind, publishStatus: "DRAFT", source: "import", importJobId: job.id },
      });
    }

    // 1b. Create NEW areas (DRAFT)
    let nextAreaOrder =
      maps.snapshot.areas.reduce((m, a) => Math.max(m, a.displayOrder), -1) + 1;
    for (const item of plan.items) {
      if (item.entityKind !== "AREA" || item.selectedAction !== "CREATE") continue;
      const cleanName = normalizeCatalogName(item.rawName);
      let catId = item.parentId ?? plan.defaultCategoryIdForNewAreas;
      if (!catId && item.parentLabel) {
        catId = newCategoryIdByRaw.get(item.parentLabel);
      }
      if (!catId && createdCategoryIds.length > 0) {
        catId = createdCategoryIds[0];
      }
      if (!catId) {
        throw new AdminApiError(`Missing parent category for new area "${cleanName}".`, 400);
      }
      const parentCat =
        maps.snapshot.categories.find((c) => c.id === catId) ??
        ({ kind: "JOB_TRACK" } as const);
      const classification =
        parentCat.kind === "TOPIC_TRACK" ? "GENERAL" : "ROLE_BASED";
      const { slug, id: areaId } = await resolveUniqueSlugAndId(
        tx,
        "areaOfInterest",
        cleanName,
        "area"
      );
      await tx.areaOfInterest.create({
        data: {
          id: areaId,
          name: cleanName,
          slug,
          categoryId: catId,
          assessmentClassification: classification,
          displayOrder: nextAreaOrder++,
          publish_status: "DRAFT",
          active: true,
          created_by: admin.userId,
          updated_by: admin.userId,
          updated_at: committedAt,
        },
      });
      newAreaIdByRaw.set(item.rawName, areaId);
      createdAreaIds.push(areaId);
      createdEntitiesSummary.push({ entityType: "AREA", id: areaId, name: cleanName });
      await writeAudit(tx, {
        adminUserId: admin.userId,
        action: "CREATE",
        entityType: "AREA",
        entityId: areaId,
        after: {
          name: cleanName,
          categoryId: catId,
          classification,
          publishStatus: "DRAFT",
          source: "import",
          importJobId: job.id,
        },
      });
    }

    // 1c. Create NEW job titles (DRAFT)
    for (const item of plan.items) {
      if (item.entityKind !== "JOB_TITLE" || item.selectedAction !== "CREATE") continue;
      const cleanName = normalizeCatalogName(item.rawName);
      let areaId = item.parentId;
      if (!areaId) {
        const obs = evaluated.observedTags.jobTitles.find((j) => j.rawName === item.rawName);
        const coAreaRaw = obs?.coAreas[0];
        if (coAreaRaw) {
          areaId = newAreaIdByRaw.get(coAreaRaw) ?? plan.items.find((p) => p.entityKind === "AREA" && p.rawName === coAreaRaw)?.targetId;
        }
      }
      if (!areaId) {
        throw new AdminApiError(`Missing parent role-based area for new job title "${cleanName}".`, 400);
      }
      const flow = item.assessmentFlow ?? "BASIC_SKILLS_MCQ";
      const { slug, id: jtId } = await resolveUniqueSlugAndId(
        tx,
        "jobTitle",
        cleanName,
        "job"
      );
      await tx.jobTitle.create({
        data: {
          id: jtId,
          name: cleanName,
          slug,
          areaOfInterestId: areaId,
          assessmentFlow: flow,
          supportsCodingMode: flow === "CODING",
          publish_status: "DRAFT",
          active: true,
          created_by: admin.userId,
          updated_by: admin.userId,
          updated_at: committedAt,
        },
      });
      newJobTitleIdByRaw.set(item.rawName, jtId);
      createdJobTitleIds.push(jtId);
      createdEntitiesSummary.push({ entityType: "JOB_TITLE", id: jtId, name: cleanName });
      await writeAudit(tx, {
        adminUserId: admin.userId,
        action: "CREATE",
        entityType: "JOB_TITLE",
        entityId: jtId,
        after: {
          name: cleanName,
          areaId,
          assessmentFlow: flow,
          publishStatus: "DRAFT",
          source: "import",
          importJobId: job.id,
        },
      });
    }

    // 1d. Create missing skills as DRAFT
    for (const item of plan.items) {
      if (item.entityKind !== "SKILL" || item.selectedAction !== "CREATE") continue;
      const cleanName = normalizeSkillDisplayName(item.rawName);
      const normName = normalizeSkillName(cleanName);
      const groupName = item.skillGroup ? normalizeSkillGroup(item.skillGroup) : null;
      const { slug, id: skillId } = await resolveUniqueSlugAndId(
        tx,
        "skill",
        cleanName,
        "skill"
      );
      await tx.skill.create({
        data: {
          id: skillId,
          name: cleanName,
          normalizedName: normName,
          groupName,
          slug,
          publish_status: "DRAFT",
          active: true,
          created_by: admin.userId,
          updated_by: admin.userId,
          updated_at: committedAt,
        },
      });
      newSkillIdByNorm.set(normName, skillId);
      newSkillIdByRaw.set(item.rawName, skillId);
      createdSkillIds.push(skillId);
      createdEntitiesSummary.push({ entityType: "SKILL", id: skillId, name: cleanName });
      await writeAudit(tx, {
        adminUserId: admin.userId,
        action: "CREATE",
        entityType: "SKILL",
        entityId: skillId,
        after: {
          name: cleanName,
          normalizedName: normName,
          groupName,
          publishStatus: "DRAFT",
          source: "import",
          importJobId: job.id,
        },
      });
    }

    // 1e. Link skills to job titles if enabled
    if (plan.linkSkillsToJobTitles) {
      const targetJobTitles: Array<{ id: string; isNew: boolean; rawName?: string }> = [];
      for (const item of plan.items) {
        if (item.entityKind !== "JOB_TITLE" || item.selectedAction === "IGNORE") continue;
        if (item.selectedAction === "CREATE") {
          const id = newJobTitleIdByRaw.get(item.rawName);
          if (id) targetJobTitles.push({ id, isNew: true, rawName: item.rawName });
        } else if (item.targetId) {
          targetJobTitles.push({ id: item.targetId, isNew: false, rawName: item.rawName });
        }
      }
      const allResolvedSkillIds: string[] = [];
      for (const item of plan.items) {
        if (item.entityKind !== "SKILL" || item.selectedAction === "IGNORE") continue;
        const sid =
          item.selectedAction === "CREATE"
            ? newSkillIdByRaw.get(item.rawName)
            : item.targetId;
        if (sid && !allResolvedSkillIds.includes(sid)) {
          allResolvedSkillIds.push(sid);
        }
      }
      if (targetJobTitles.length > 0 && allResolvedSkillIds.length > 0) {
        const jtsLinks: Prisma.JobTitleSkillCreateManyInput[] = [];
        for (const jt of targetJobTitles) {
          allResolvedSkillIds.forEach((sid, idx) => {
            jtsLinks.push({
              id: `jts-${randomUUID().slice(0, 12)}`,
              jobTitleId: jt.id,
              skillId: sid,
              weight: new Prisma.Decimal("1.0"),
              isCore: jt.isNew && idx === 0,
            });
          });
        }
        const res = await tx.jobTitleSkill.createMany({
          data: jtsLinks,
          skipDuplicates: true,
        });
        linksCreatedCount = res.count;
      }
    }

    const resolveAreaPlaceholder = (idOrPlaceholder: string): string | null => {
      if (!idOrPlaceholder.startsWith("__NEW_AREA__:")) return idOrPlaceholder;
      const raw = idOrPlaceholder.slice("__NEW_AREA__:".length);
      return newAreaIdByRaw.get(raw) ?? null;
    };
    const resolveJtPlaceholder = (idOrPlaceholder: string): string | null => {
      if (!idOrPlaceholder.startsWith("__NEW_JT__:")) return idOrPlaceholder;
      const raw = idOrPlaceholder.slice("__NEW_JT__:".length);
      return newJobTitleIdByRaw.get(raw) ?? null;
    };

    // 2. Write MCQs if any
    if (evaluated.preparedMcqs.length > 0) {
      const qRows: Prisma.QuestionCreateManyInput[] = [];
      const optRows: Prisma.QuestionOptionCreateManyInput[] = [];
      const qsRows: Prisma.QuestionSkillCreateManyInput[] = [];
      const qaRows: Prisma.question_areasCreateManyInput[] = [];
      const qjtRows: Prisma.question_job_titlesCreateManyInput[] = [];

      for (const item of evaluated.preparedMcqs) {
        const qId = `q-${randomUUID().slice(0, 12)}`;
        createdIds.push(qId);
        qRows.push({
          id: qId,
          questionText: item.questionText,
          difficulty: item.difficulty,
          source: "LIBRARY",
          explanation: item.explanation,
          active: true,
          publish_status: "DRAFT",
          origin: "CSV",
          created_by: admin.userId,
          updated_by: admin.userId,
          updated_at: committedAt,
          import_job_id: job.id,
        });

        const finalOptions = shouldShuffle
          ? shuffleMcqOptionsCrypto(item.options)
          : item.options;

        finalOptions.forEach((o, idx) => {
          optRows.push({
            id: `${qId}-opt-${o.optionKey.toLowerCase()}`,
            questionId: qId,
            optionKey: o.optionKey,
            text: o.text,
            isCorrect: o.isCorrect,
            displayOrder: idx,
          });
        });

        const allSkills = Array.from(
          new Set([
            ...item.skillIds,
            ...item.pendingSkillKeys
              .map((k) => newSkillIdByNorm.get(k))
              .filter((x): x is string => Boolean(x)),
          ])
        );
        for (const sid of allSkills) {
          qsRows.push({
            id: `qs-${randomUUID().slice(0, 12)}`,
            questionId: qId,
            skillId: sid,
          });
        }
        for (const rawAid of item.areaIds) {
          const aid = resolveAreaPlaceholder(rawAid);
          if (aid) qaRows.push({ question_id: qId, area_of_interest_id: aid });
        }
        for (const rawJid of item.jobTitleIds) {
          const jid = resolveJtPlaceholder(rawJid);
          if (jid) qjtRows.push({ question_id: qId, job_title_id: jid });
        }
      }

      for (let i = 0; i < qRows.length; i += CHUNK_SIZE) {
        await tx.question.createMany({ data: qRows.slice(i, i + CHUNK_SIZE) });
      }
      for (let i = 0; i < optRows.length; i += CHUNK_SIZE * 4) {
        await tx.questionOption.createMany({
          data: optRows.slice(i, i + CHUNK_SIZE * 4),
        });
      }
      for (let i = 0; i < qsRows.length; i += CHUNK_SIZE * 4) {
        await tx.questionSkill.createMany({
          data: qsRows.slice(i, i + CHUNK_SIZE * 4),
          skipDuplicates: true,
        });
      }
      for (let i = 0; i < qaRows.length; i += CHUNK_SIZE * 4) {
        await tx.question_areas.createMany({
          data: qaRows.slice(i, i + CHUNK_SIZE * 4),
          skipDuplicates: true,
        });
      }
      for (let i = 0; i < qjtRows.length; i += CHUNK_SIZE * 4) {
        await tx.question_job_titles.createMany({
          data: qjtRows.slice(i, i + CHUNK_SIZE * 4),
          skipDuplicates: true,
        });
      }
    }

    // 3. Write Codings if any
    if (evaluated.preparedCodings.length > 0) {
      const cqRows: Prisma.CodingQuestionCreateManyInput[] = [];
      const tcRows: Prisma.CodingTestCaseCreateManyInput[] = [];
      const cqsRows: Prisma.CodingQuestionSkillCreateManyInput[] = [];
      const cjtRows: Prisma.coding_question_job_titlesCreateManyInput[] = [];

      for (const item of evaluated.preparedCodings) {
        const cqId = `cq-${randomUUID().slice(0, 12)}`;
        createdIds.push(cqId);
        cqRows.push({
          id: cqId,
          title: item.title,
          problemStatement: item.problemStatement,
          difficulty: item.difficulty,
          language: item.language,
          functionName: item.functionName,
          starterCode: item.starterCode,
          constraints: item.constraints,
          source: "LIBRARY",
          active: true,
          publish_status: "DRAFT",
          origin: "CSV",
          reference_solution: item.referenceSolution,
          created_by: admin.userId,
          updated_by: admin.userId,
          updated_at: committedAt,
          import_job_id: job.id,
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
        const allSkills = Array.from(
          new Set([
            ...item.skillIds,
            ...item.pendingSkillKeys
              .map((k) => newSkillIdByNorm.get(k))
              .filter((x): x is string => Boolean(x)),
          ])
        );
        for (const sid of allSkills) {
          cqsRows.push({
            id: `cqs-${randomUUID().slice(0, 12)}`,
            codingQuestionId: cqId,
            skillId: sid,
          });
        }
        for (const rawJid of item.jobTitleIds) {
          const jid = resolveJtPlaceholder(rawJid);
          if (jid) cjtRows.push({ coding_question_id: cqId, job_title_id: jid });
        }
      }

      for (let i = 0; i < cqRows.length; i += CHUNK_SIZE) {
        await tx.codingQuestion.createMany({
          data: cqRows.slice(i, i + CHUNK_SIZE),
        });
      }
      for (let i = 0; i < tcRows.length; i += CHUNK_SIZE * 4) {
        await tx.codingTestCase.createMany({
          data: tcRows.slice(i, i + CHUNK_SIZE * 4),
        });
      }
      for (let i = 0; i < cqsRows.length; i += CHUNK_SIZE * 4) {
        await tx.codingQuestionSkill.createMany({
          data: cqsRows.slice(i, i + CHUNK_SIZE * 4),
          skipDuplicates: true,
        });
      }
      for (let i = 0; i < cjtRows.length; i += CHUNK_SIZE * 4) {
        await tx.coding_question_job_titles.createMany({
          data: cjtRows.slice(i, i + CHUNK_SIZE * 4),
          skipDuplicates: true,
        });
      }
    }

    // 4. Write JDs if any
    if (evaluated.preparedJds.length > 0) {
      const jdRows: Prisma.JobDescriptionCreateManyInput[] = [];
      const jdsRows: Prisma.JdSkillCreateManyInput[] = [];

      for (const item of evaluated.preparedJds) {
        const jdId = `jd-${randomUUID().slice(0, 12)}`;
        const resolvedJtId = resolveJtPlaceholder(item.jobTitleId);
        if (!resolvedJtId) continue;
        createdIds.push(jdId);
        jdRows.push({
          id: jdId,
          jobTitleId: resolvedJtId,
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
          updated_at: committedAt,
          import_job_id: job.id,
        });
        const allSkills = Array.from(
          new Set([
            ...item.skillIds,
            ...item.pendingSkillKeys
              .map((k) => newSkillIdByNorm.get(k))
              .filter((x): x is string => Boolean(x)),
          ])
        ).slice(0, 30);
        for (const sid of allSkills) {
          jdsRows.push({
            id: `jds-${randomUUID().slice(0, 12)}`,
            jobDescriptionId: jdId,
            skillId: sid,
          });
        }
      }

      for (let i = 0; i < jdRows.length; i += CHUNK_SIZE) {
        await tx.jobDescription.createMany({
          data: jdRows.slice(i, i + CHUNK_SIZE),
        });
      }
      for (let i = 0; i < jdsRows.length; i += CHUNK_SIZE * 4) {
        await tx.jdSkill.createMany({
          data: jdsRows.slice(i, i + CHUNK_SIZE * 4),
          skipDuplicates: true,
        });
      }
    }

    const appliedMappings = {
      ...(params.options.skillMappings
        ? { skills: params.options.skillMappings }
        : {}),
      ...(params.options.areaMappings
        ? { areas: params.options.areaMappings }
        : {}),
      ...(params.options.jobTitleMappings
        ? { jobTitles: params.options.jobTitleMappings }
        : {}),
    };

    const createdEntities = {
      categoryIds: createdCategoryIds.slice(0, 200),
      areaIds: createdAreaIds.slice(0, 200),
      jobTitleIds: createdJobTitleIds.slice(0, 200),
      skillIds: createdSkillIds.slice(0, 200),
    };
    const usedEntities = {
      categoryIds: Array.from(usedCategoryIds).slice(0, 200),
      areaIds: Array.from(usedAreaIds).slice(0, 200),
      jobTitleIds: Array.from(usedJobTitleIds).slice(0, 200),
      skillIds: Array.from(usedSkillIds).slice(0, 200),
    };

    await tx.admin_import_jobs.update({
      where: { id: job.id },
      data: {
        created_count: createdIds.length,
        options: params.options as unknown as Prisma.InputJsonValue,
        summary: {
          rows: evaluated.summary.rows,
          skillsToCreate: evaluated.summary.skillsToCreate,
          createdSkillIds,
          createdEntities,
          usedEntities,
          smartPlan: evaluated.smartPlan,
          skippedDuplicates: evaluated.summary.skippedDuplicates,
          nearDuplicateCapped: evaluated.summary.nearDuplicateCapped,
          unknownColumns: evaluated.summary.unknownColumns,
          appliedMappings,
          shuffledOptions: shouldShuffle,
        } as unknown as Prisma.InputJsonValue,
      },
    });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "IMPORT",
      entityType: "IMPORT_JOB",
      entityId: job.id,
      before: { status: "VALIDATED", totalRows: evaluated.summary.totalRows },
      after: {
        status: "COMMITTED",
        kind,
        createdCount: createdIds.length,
        createdSkillIdsCount: createdSkillIds.length,
        shuffledOptions: shouldShuffle,
        appliedMappingsCount:
          Object.keys(params.options.skillMappings ?? {}).length +
          Object.keys(params.options.areaMappings ?? {}).length +
          Object.keys(params.options.jobTitleMappings ?? {}).length,
        firstCreatedIds: createdIds.slice(0, 100),
      },
    });
  };

  let committed = false;
  try {
    if ("$transaction" in db && typeof db.$transaction === "function") {
      await db.$transaction(runWriteTx, {
        timeout: 60_000,
        maxWait: 10_000,
      });
      committed = true;
    } else {
      await runWriteTx(db as TxClient);
    }
  } catch (err) {
    try {
      const { rowOverrides: _stripped, ...restSummary } =
        (previousSummary as Record<string, unknown>) ?? {};
      void _stripped;
      await db.admin_import_jobs.update({
        where: { id: job.id },
        data: {
          status: "FAILED",
          summary: {
            ...restSummary,
            errorMessage:
              err instanceof AdminApiError
                ? err.message
                : "Import transaction failed and was rolled back.",
          } as unknown as Prisma.InputJsonValue,
        },
      });
    } catch {
      // ignore if inside outer test tx
    }
    if (err instanceof AdminApiError) throw err;
    throw new AdminApiError(
      "Import failed during save and was completely rolled back.",
      500
    );
  }

  if (committed) {
    revalidateCatalog();
  }

  const filterUrl =
    kind === "JOB_DESCRIPTION"
      ? `/admin/job-titles`
      : `/admin/questions?importJobId=${encodeURIComponent(job.id)}`;

  return {
    jobId: job.id,
    kind,
    createdCount: createdIds.length,
    skippedCount: evaluated.summary.skippedDuplicates,
    changedSincePreviewCount,
    skillsCreatedCount: createdSkillIds.length,
    categoriesCreatedCount: createdCategoryIds.length,
    areasCreatedCount: createdAreaIds.length,
    jobTitlesCreatedCount: createdJobTitleIds.length,
    linksCreatedCount,
    createdEntitiesSummary,
    statusLivePreselectsPublish: evaluated.smartPlan.statusLivePreselectsPublish,
    aiMatchedRowsCount,
    aiWarningCount,
    shuffledOptions: shouldShuffle,
    createdIds: createdIds.slice(0, 100),
    filterUrl,
  };
}

export async function undoImport(
  admin: AdminUser,
  jobId: string,
  db: AnyDb = prisma,
  opts?: { takeOfflineFirst?: boolean }
): Promise<ImportUndoResultDTO> {
  assertCanImport(admin);

  const job = await db.admin_import_jobs.findUnique({ where: { id: jobId } });
  if (!job) {
    throw new AdminApiError("Import job not found.", 404);
  }

  if (job.admin_user_id !== admin.userId && !can(admin.role, "edit_any")) {
    throw new AdminApiError(
      "You can only undo imports that you created.",
      403
    );
  }

  if (job.status !== "COMMITTED") {
    throw new AdminApiError(
      `Only committed imports can be undone (current status: ${job.status}).`,
      400
    );
  }

  const kind = job.kind as ImportKind;
  const summary = (job.summary ?? {}) as {
    liveCount?: number;
    createdSkillIds?: string[];
    createdEntities?: {
      categoryIds?: string[];
      areaIds?: string[];
      jobTitleIds?: string[];
      skillIds?: string[];
    };
    rowOverrides?: unknown;
  };
  const shouldTakeOfflineFirst =
    opts?.takeOfflineFirst ?? Boolean(summary.liveCount && summary.liveCount > 0);
  const candidateSkillIds = Array.from(
    new Set([
      ...(summary.createdSkillIds ?? []),
      ...(summary.createdEntities?.skillIds ?? []),
    ])
  );
  const candidateJobTitleIds = summary.createdEntities?.jobTitleIds ?? [];
  const candidateAreaIds = summary.createdEntities?.areaIds ?? [];
  const candidateCategoryIds = summary.createdEntities?.categoryIds ?? [];

  const keptRows: Array<{ id: string; reason: string }> = [];
  const keptSkills: Array<{ id: string; name: string; reason: string }> = [];
  const keptEntities: Array<{
    entityType: string;
    id: string;
    name: string;
    reason: string;
  }> = [];
  let deletedRowsCount = 0;
  let deletedSkillsCount = 0;
  let deletedJobTitlesCount = 0;
  let deletedAreasCount = 0;
  let deletedCategoriesCount = 0;

  const runUndoTx = async (tx: TxClient) => {
    const nowUndo = new Date();
    // Amendment 5: take LIVE items created by a one-click LIVE import offline first
    if (shouldTakeOfflineFirst) {
      if (kind === "MCQ" || kind === "QUESTIONS") {
        await tx.question.updateMany({
          where: { import_job_id: jobId, publish_status: "LIVE", active: true },
          data: { publish_status: "DRAFT", updated_at: nowUndo },
        });
        await tx.codingQuestion.updateMany({
          where: { import_job_id: jobId, publish_status: "LIVE", active: true },
          data: { publish_status: "DRAFT", updated_at: nowUndo },
        });
      }
      if (kind === "JOB_DESCRIPTION") {
        await tx.jobDescription.updateMany({
          where: { import_job_id: jobId, publish_status: "LIVE", active: true },
          data: { publish_status: "DRAFT", updated_at: nowUndo },
        });
      }
      if (candidateJobTitleIds.length > 0) {
        await tx.jobTitle.updateMany({
          where: { id: { in: candidateJobTitleIds }, publish_status: "LIVE", active: true, created_by: job.admin_user_id },
          data: { publish_status: "DRAFT", updated_at: nowUndo },
        });
      }
      if (candidateSkillIds.length > 0) {
        await tx.skill.updateMany({
          where: { id: { in: candidateSkillIds }, publish_status: "LIVE", active: true, created_by: job.admin_user_id },
          data: { publish_status: "DRAFT", updated_at: nowUndo },
        });
      }
      if (candidateAreaIds.length > 0) {
        await tx.areaOfInterest.updateMany({
          where: { id: { in: candidateAreaIds }, publish_status: "LIVE", active: true, created_by: job.admin_user_id },
          data: { publish_status: "DRAFT", updated_at: nowUndo },
        });
      }
      if (candidateCategoryIds.length > 0) {
        await tx.category.updateMany({
          where: { id: { in: candidateCategoryIds }, publish_status: "LIVE", active: true, created_by: job.admin_user_id },
          data: { publish_status: "DRAFT", updated_at: nowUndo },
        });
      }
    }

    if (kind === "MCQ" || kind === "QUESTIONS") {
      const qs = await tx.question.findMany({
        where: { import_job_id: jobId },
        select: {
          id: true,
          publish_status: true,
          active: true,
          updated_by: true,
          _count: {
            select: { assessmentQuestions: true },
          },
        },
      });
      const historyCounts =
        qs.length > 0
          ? await tx.userQuestionHistory.groupBy({
              by: ["questionId"],
              where: {
                questionId: { in: qs.map((q) => q.id) },
                questionKind: "MCQ",
              },
              _count: { questionId: true },
            })
          : [];
      const historyMap = new Map(
        historyCounts.map((h) => [h.questionId, h._count.questionId])
      );
      const toDelete: string[] = [];
      for (const q of qs) {
        if (q.publish_status !== "DRAFT" || !q.active) {
          keptRows.push({ id: q.id, reason: "Published or archived" });
        } else if (
          q.updated_by !== null &&
          q.updated_by !== job.admin_user_id
        ) {
          keptRows.push({ id: q.id, reason: "Edited by another admin" });
        } else if (
          q._count.assessmentQuestions > 0 ||
          (historyMap.get(q.id) ?? 0) > 0
        ) {
          keptRows.push({ id: q.id, reason: "Referenced by assessments or history" });
        } else {
          toDelete.push(q.id);
        }
      }
      if (toDelete.length > 0) {
        const res = await tx.question.deleteMany({
          where: { id: { in: toDelete } },
        });
        deletedRowsCount += res.count;
      }
    }

    if (kind === "CODING" || kind === "QUESTIONS") {
      const cqs = await tx.codingQuestion.findMany({
        where: { import_job_id: jobId },
        select: {
          id: true,
          publish_status: true,
          active: true,
          updated_by: true,
          _count: { select: { assessmentQuestions: true } },
        },
      });
      const toDelete: string[] = [];
      for (const cq of cqs) {
        if (cq.publish_status !== "DRAFT" || !cq.active) {
          keptRows.push({ id: cq.id, reason: "Published or archived" });
        } else if (
          cq.updated_by !== null &&
          cq.updated_by !== job.admin_user_id
        ) {
          keptRows.push({ id: cq.id, reason: "Edited by another admin" });
        } else if (cq._count.assessmentQuestions > 0) {
          keptRows.push({ id: cq.id, reason: "Referenced by assessments" });
        } else {
          toDelete.push(cq.id);
        }
      }
      if (toDelete.length > 0) {
        const res = await tx.codingQuestion.deleteMany({
          where: { id: { in: toDelete } },
        });
        deletedRowsCount += res.count;
      }
    }

    if (kind === "JOB_DESCRIPTION") {
      const jds = await tx.jobDescription.findMany({
        where: { import_job_id: jobId },
        select: {
          id: true,
          publish_status: true,
          active: true,
          updated_by: true,
          _count: { select: { assessments: true } },
        },
      });
      const toDelete: string[] = [];
      for (const jd of jds) {
        if (jd.publish_status !== "DRAFT" || !jd.active) {
          keptRows.push({ id: jd.id, reason: "Published or archived" });
        } else if (
          jd.updated_by !== null &&
          jd.updated_by !== job.admin_user_id
        ) {
          keptRows.push({ id: jd.id, reason: "Edited by another admin" });
        } else if (jd._count.assessments > 0) {
          keptRows.push({ id: jd.id, reason: "Referenced by assessments" });
        } else {
          toDelete.push(jd.id);
        }
      }
      if (toDelete.length > 0) {
        const res = await tx.jobDescription.deleteMany({
          where: { id: { in: toDelete } },
        });
        deletedRowsCount += res.count;
      }
    }

    // Reverse order for created catalog entities: JobTitles -> Skills -> Areas -> Categories
    if (candidateJobTitleIds.length > 0) {
      const jts = await tx.jobTitle.findMany({
        where: { id: { in: candidateJobTitleIds } },
        select: {
          id: true,
          name: true,
          publish_status: true,
          active: true,
          created_by: true,
          updated_by: true,
          _count: {
            select: {
              assessments: true,
              jobDescriptions: true,
              question_job_titles: true,
              coding_question_job_titles: true,
            },
          },
        },
      });
      const jtsToDelete: string[] = [];
      for (const jt of jts) {
        const refs =
          jt._count.assessments +
          jt._count.jobDescriptions +
          jt._count.question_job_titles +
          jt._count.coding_question_job_titles;
        if (jt.publish_status !== "DRAFT" || !jt.active) {
          keptEntities.push({ entityType: "JOB_TITLE", id: jt.id, name: jt.name, reason: "Published or archived" });
        } else if (jt.created_by !== job.admin_user_id) {
          keptEntities.push({ entityType: "JOB_TITLE", id: jt.id, name: jt.name, reason: "Different creator" });
        } else if (jt.updated_by !== null && jt.updated_by !== job.admin_user_id) {
          keptEntities.push({ entityType: "JOB_TITLE", id: jt.id, name: jt.name, reason: "Edited by another admin" });
        } else if (refs > 0) {
          keptEntities.push({ entityType: "JOB_TITLE", id: jt.id, name: jt.name, reason: "Still referenced" });
        } else {
          jtsToDelete.push(jt.id);
        }
      }
      if (jtsToDelete.length > 0) {
        await tx.jobTitleSkill.deleteMany({
          where: { jobTitleId: { in: jtsToDelete } },
        });
        const res = await tx.jobTitle.deleteMany({
          where: { id: { in: jtsToDelete } },
        });
        deletedJobTitlesCount = res.count;
      }
    }

    if (candidateSkillIds.length > 0) {
      const skills = await tx.skill.findMany({
        where: { id: { in: candidateSkillIds } },
        select: {
          id: true,
          name: true,
          publish_status: true,
          active: true,
          created_by: true,
          updated_by: true,
          _count: {
            select: {
              questionSkills: true,
              codingQuestionSkills: true,
              jdSkills: true,
              jobTitleSkills: true,
              assessmentSkills: true,
              assessmentQuestions: true,
            },
          },
        },
      });
      const skillsToDelete: string[] = [];
      for (const s of skills) {
        const refs =
          s._count.questionSkills +
          s._count.codingQuestionSkills +
          s._count.jdSkills +
          s._count.jobTitleSkills +
          s._count.assessmentSkills +
          s._count.assessmentQuestions;
        if (s.publish_status !== "DRAFT" || !s.active) {
          keptSkills.push({ id: s.id, name: s.name, reason: "Published or archived" });
        } else if (s.created_by !== job.admin_user_id) {
          keptSkills.push({ id: s.id, name: s.name, reason: "Different creator" });
        } else if (
          s.updated_by !== null &&
          s.updated_by !== job.admin_user_id
        ) {
          keptSkills.push({ id: s.id, name: s.name, reason: "Edited by another admin" });
        } else if (refs > 0) {
          keptSkills.push({ id: s.id, name: s.name, reason: "Still referenced" });
        } else {
          skillsToDelete.push(s.id);
        }
      }
      if (skillsToDelete.length > 0) {
        const res = await tx.skill.deleteMany({
          where: { id: { in: skillsToDelete } },
        });
        deletedSkillsCount = res.count;
      }
    }

    if (candidateAreaIds.length > 0) {
      const areas = await tx.areaOfInterest.findMany({
        where: { id: { in: candidateAreaIds } },
        select: {
          id: true,
          name: true,
          publish_status: true,
          active: true,
          created_by: true,
          updated_by: true,
          _count: {
            select: {
              jobTitles: true,
              skills: true,
              question_areas: true,
              questions: true,
              assessments: true,
            },
          },
        },
      });
      const areasToDelete: string[] = [];
      for (const a of areas) {
        const refs =
          a._count.jobTitles +
          a._count.skills +
          a._count.question_areas +
          a._count.questions +
          a._count.assessments;
        if (a.publish_status !== "DRAFT" || !a.active) {
          keptEntities.push({ entityType: "AREA", id: a.id, name: a.name, reason: "Published or archived" });
        } else if (a.created_by !== job.admin_user_id) {
          keptEntities.push({ entityType: "AREA", id: a.id, name: a.name, reason: "Different creator" });
        } else if (a.updated_by !== null && a.updated_by !== job.admin_user_id) {
          keptEntities.push({ entityType: "AREA", id: a.id, name: a.name, reason: "Edited by another admin" });
        } else if (refs > 0) {
          keptEntities.push({ entityType: "AREA", id: a.id, name: a.name, reason: "Still referenced" });
        } else {
          areasToDelete.push(a.id);
        }
      }
      if (areasToDelete.length > 0) {
        const res = await tx.areaOfInterest.deleteMany({
          where: { id: { in: areasToDelete } },
        });
        deletedAreasCount = res.count;
      }
    }

    if (candidateCategoryIds.length > 0) {
      const cats = await tx.category.findMany({
        where: { id: { in: candidateCategoryIds } },
        select: {
          id: true,
          name: true,
          publish_status: true,
          active: true,
          created_by: true,
          updated_by: true,
          _count: {
            select: {
              areasOfInterest: true,
            },
          },
        },
      });
      const catsToDelete: string[] = [];
      for (const c of cats) {
        if (c.publish_status !== "DRAFT" || !c.active) {
          keptEntities.push({ entityType: "CATEGORY", id: c.id, name: c.name, reason: "Published or archived" });
        } else if (c.created_by !== job.admin_user_id) {
          keptEntities.push({ entityType: "CATEGORY", id: c.id, name: c.name, reason: "Different creator" });
        } else if (c.updated_by !== null && c.updated_by !== job.admin_user_id) {
          keptEntities.push({ entityType: "CATEGORY", id: c.id, name: c.name, reason: "Edited by another admin" });
        } else if (c._count.areasOfInterest > 0) {
          keptEntities.push({ entityType: "CATEGORY", id: c.id, name: c.name, reason: "Still referenced" });
        } else {
          catsToDelete.push(c.id);
        }
      }
      if (catsToDelete.length > 0) {
        const res = await tx.category.deleteMany({
          where: { id: { in: catsToDelete } },
        });
        deletedCategoriesCount = res.count;
      }
    }

    const { rowOverrides: _stripped, ...restSummary } =
      (job.summary ?? {}) as Record<string, unknown>;
    void _stripped;

    await tx.admin_import_jobs.update({
      where: { id: jobId },
      data: {
        status: "UNDONE",
        summary: restSummary as unknown as Prisma.InputJsonValue,
      },
    });

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "UNDO",
      entityType: "IMPORT_JOB",
      entityId: jobId,
      before: { status: "COMMITTED" },
      after: {
        status: "UNDONE",
        deletedRowsCount,
        deletedSkillsCount,
        deletedJobTitlesCount,
        deletedAreasCount,
        deletedCategoriesCount,
        keptRowsCount: keptRows.length,
      },
    });
  };

  let committed = false;
  if ("$transaction" in db && typeof db.$transaction === "function") {
    await db.$transaction(runUndoTx, { timeout: 60_000, maxWait: 10_000 });
    committed = true;
  } else {
    await runUndoTx(db as TxClient);
  }

  if (committed) {
    revalidateCatalog();
  }

  return {
    jobId,
    deletedRowsCount,
    deletedSkillsCount,
    deletedCategoriesCount,
    deletedAreasCount,
    deletedJobTitlesCount,
    keptRows,
    keptSkills,
    keptEntities,
  };
}

export async function listImportJobs(
  admin: AdminUser,
  params: { page?: number; pageSize?: number } = {},
  db: AnyDb = prisma
): Promise<{
  items: ImportJobListItemDTO[];
  total: number;
  page: number;
  pageSize: number;
}> {
  if (!can(admin.role, "view")) {
    throw new AdminApiError("Forbidden", 403);
  }

  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(50, Math.max(1, params.pageSize ?? 20));
  const where: Prisma.admin_import_jobsWhereInput = can(admin.role, "edit_any")
    ? {}
    : { admin_user_id: admin.userId };

  const [total, rows] = await Promise.all([
    db.admin_import_jobs.count({ where }),
    db.admin_import_jobs.findMany({
      where,
      orderBy: { created_at: "desc" },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: { profiles: { select: { email: true } } },
    }),
  ]);

  return {
    total,
    page,
    pageSize,
    items: rows.map((r) => ({
      id: r.id,
      kind: r.kind as ImportKind,
      fileName: r.file_name,
      status: r.status as ImportJobStatus,
      totalRows: r.total_rows ?? 0,
      validRows: r.valid_rows ?? 0,
      errorRows: r.error_rows ?? 0,
      createdCount: r.created_count ?? 0,
      adminUserId: r.admin_user_id,
      adminLabel: r.profiles.email,
      createdAt: r.created_at.toISOString(),
      committedAt: r.committed_at ? r.committed_at.toISOString() : null,
    })),
  };
}

export async function getImportJobDetail(
  admin: AdminUser,
  jobId: string,
  db: AnyDb = prisma
): Promise<ImportJobDetailDTO> {
  if (!can(admin.role, "view")) {
    throw new AdminApiError("Forbidden", 403);
  }

  const row = await db.admin_import_jobs.findUnique({
    where: { id: jobId },
    include: { profiles: { select: { email: true } } },
  });
  if (!row) {
    throw new AdminApiError("Import job not found.", 404);
  }
  if (row.admin_user_id !== admin.userId && !can(admin.role, "edit_any")) {
    throw new AdminApiError("Forbidden", 403);
  }

  return {
    id: row.id,
    kind: row.kind as ImportKind,
    fileName: row.file_name,
    fileHash: row.file_hash,
    status: row.status as ImportJobStatus,
    totalRows: row.total_rows ?? 0,
    validRows: row.valid_rows ?? 0,
    errorRows: row.error_rows ?? 0,
    createdCount: row.created_count ?? 0,
    adminUserId: row.admin_user_id,
    adminLabel: row.profiles.email,
    createdAt: row.created_at.toISOString(),
    committedAt: row.committed_at ? row.committed_at.toISOString() : null,
    options: (row.options as unknown as ImportOptions) ?? {
      skipDuplicates: true,
      createMissingSkills: false,
    },
    summary: (row.summary as ImportJobDetailDTO["summary"]) ?? null,
  };
}

export async function buildImportErrorsCsv(
  admin: AdminUser,
  jobId: string,
  db: AnyDb = prisma
): Promise<{ fileName: string; csv: string }> {
  const detail = await getImportJobDetail(admin, jobId, db);
  const errorRows = (detail.summary?.rows ?? []).filter(
    (r) => r.status === "ERROR" || r.errors.length > 0 || r.warnings.length > 0
  );

  const headers = ["row", "status", "external_ref", "errors", "warnings", "preview"];
  const data = errorRows.map((r) => [
    String(r.rowNumber),
    r.status,
    r.externalRef ?? "",
    r.errors.join(" | "),
    r.warnings.join(" | "),
    Object.values(r.preview).join(" - "),
  ]);

  return {
    fileName: `import-errors-${jobId}.csv`,
    csv: buildInjectionSafeCsv(headers, data),
  };
}

export async function deleteImportJob(
  admin: AdminUser,
  jobId: string,
  db: AnyDb = prisma
): Promise<{ deleted: true; id: string }> {
  assertCanImport(admin);

  const job = await db.admin_import_jobs.findUnique({ where: { id: jobId } });
  if (!job) {
    throw new AdminApiError("Import job not found.", 404);
  }
  if (job.admin_user_id !== admin.userId && !can(admin.role, "edit_any")) {
    throw new AdminApiError(
      "You can only delete import jobs that you created.",
      403
    );
  }
  if (job.status === "COMMITTED") {
    throw new AdminApiError(
      "Committed imports cannot be deleted. Undo the import first.",
      400
    );
  }

  const runDeleteTx = async (tx: TxClient) => {
    await tx.admin_import_jobs.delete({ where: { id: jobId } });
    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "DELETE",
      entityType: "IMPORT_JOB",
      entityId: jobId,
      before: {
        id: job.id,
        kind: job.kind,
        fileName: job.file_name,
        status: job.status,
      },
      after: null,
    });
  };

  if ("$transaction" in db && typeof db.$transaction === "function") {
    await db.$transaction(runDeleteTx);
  } else {
    await runDeleteTx(db as TxClient);
  }

  return { deleted: true, id: jobId };
}

export const MAX_ROW_OVERRIDES_PER_IMPORT = 50;

export async function saveImportRowOverride(
  admin: AdminUser,
  params: {
    jobId: string;
    rowNumber: number;
    fileHash: string;
    override: Omit<ImportRowOverrideDTO, "rowNumber">;
  },
  db: AnyDb = prisma
): Promise<{
  row: ImportRowResultDTO;
  validRows: number;
  warningRows: number;
  errorRows: number;
  overrideCount: number;
}> {
  assertCanImport(admin);

  const job = await db.admin_import_jobs.findUnique({ where: { id: params.jobId } });
  if (!job) {
    throw new AdminApiError("Import job not found.", 404);
  }
  if (job.admin_user_id !== admin.userId && !can(admin.role, "edit_any")) {
    throw new AdminApiError("You do not have permission to edit rows on this import.", 403);
  }
  if (job.status !== "VALIDATED") {
    throw new AdminApiError(
      `Row edits are only allowed on VALIDATED imports (current status: ${job.status}).`,
      400
    );
  }
  if (job.file_hash !== params.fileHash) {
    throw new AdminApiError("File hash mismatch. Please re-validate the file.", 400);
  }

  // Validate using the exact manual MCQ Zod schema
  const zodRes = CreateMcqQuestionSchema.safeParse({
    kind: "MCQ",
    questionText: params.override.questionText,
    difficulty: params.override.difficulty,
    explanation: null,
    options: [
      { optionKey: "A", text: params.override.optionA, isCorrect: params.override.correctOption === "A" },
      { optionKey: "B", text: params.override.optionB, isCorrect: params.override.correctOption === "B" },
      { optionKey: "C", text: params.override.optionC, isCorrect: params.override.correctOption === "C" },
      { optionKey: "D", text: params.override.optionD, isCorrect: params.override.correctOption === "D" },
    ],
    skillIds: ["__override__"],
    areaIds: [],
    jobTitleIds: [],
    origin: "MANUAL",
  });

  if (!zodRes.success) {
    throw new AdminApiError(
      zodRes.error.errors[0]?.message || "Invalid question fields.",
      400
    );
  }

  const summary = (job.summary ?? {}) as {
    rows?: ImportRowResultDTO[];
    rowOverrides?: Record<string, ImportRowOverrideDTO>;
    [key: string]: unknown;
  };
  const existingOverrides = { ...(summary.rowOverrides ?? {}) };
  const rowKey = String(params.rowNumber);
  if (
    !(rowKey in existingOverrides) &&
    Object.keys(existingOverrides).length >= MAX_ROW_OVERRIDES_PER_IMPORT
  ) {
    throw new AdminApiError(
      `Maximum of ${MAX_ROW_OVERRIDES_PER_IMPORT} row overrides per import reached.`,
      400
    );
  }

  const rows = [...(summary.rows ?? [])];
  const idx = rows.findIndex((r) => r.rowNumber === params.rowNumber);
  if (idx === -1) {
    throw new AdminApiError(`Row ${params.rowNumber} not found in import preview.`, 404);
  }

  const storedOverride: ImportRowOverrideDTO = {
    rowNumber: params.rowNumber,
    questionText: zodRes.data.questionText,
    optionA: zodRes.data.options[0].text,
    optionB: zodRes.data.options[1].text,
    optionC: zodRes.data.options[2].text,
    optionD: zodRes.data.options[3].text,
    correctOption: params.override.correctOption,
    difficulty: zodRes.data.difficulty,
  };
  existingOverrides[rowKey] = storedOverride;

  const caseDupWarning = hasCaseOnlyOptionDuplicates(zodRes.data.options)
    ? ["Two or more options differ only by letter case."]
    : [];

  const prevRow = rows[idx];
  // Preserve tag/status warnings while replacing field-level errors
  const tagErrors = prevRow.errors.filter(
    (e) =>
      e.startsWith("Unknown ") ||
      e.startsWith("Skill ") ||
      e.startsWith("Area ") ||
      e.startsWith("Job title ") ||
      e.startsWith("Similar ") ||
      e.startsWith("Exceeds cap")
  );
  const nextWarnings = Array.from(
    new Set([
      ...prevRow.warnings.filter((w) => !w.includes("letter case")),
      ...caseDupWarning,
    ])
  );
  const nextStatus: ImportRowResultDTO["status"] =
    tagErrors.length > 0
      ? "ERROR"
      : nextWarnings.length > 0
      ? "WARNING"
      : "VALID";

  const updatedRow: ImportRowResultDTO = {
    ...prevRow,
    status: nextStatus,
    preview: {
      ...prevRow.preview,
      question: storedOverride.questionText.slice(0, 90),
      optionA: storedOverride.optionA,
      optionB: storedOverride.optionB,
      optionC: storedOverride.optionC,
      optionD: storedOverride.optionD,
      correctOption: storedOverride.correctOption,
      difficulty: storedOverride.difficulty,
    },
    errors: tagErrors,
    warnings: nextWarnings,
  };
  rows[idx] = updatedRow;

  let validRows = 0;
  let warningRows = 0;
  let errorRows = 0;
  for (const r of rows) {
    if (r.status === "ERROR") errorRows++;
    else if (r.status === "WARNING") {
      validRows++;
      warningRows++;
    } else if (r.status === "VALID") {
      validRows++;
    }
  }

  await db.admin_import_jobs.update({
    where: { id: params.jobId },
    data: {
      valid_rows: validRows,
      error_rows: errorRows,
      summary: {
        ...summary,
        rows,
        rowOverrides: existingOverrides,
      } as unknown as Prisma.InputJsonValue,
    },
  });

  return {
    row: updatedRow,
    validRows,
    warningRows,
    errorRows,
    overrideCount: Object.keys(existingOverrides).length,
  };
}

export async function updateImportPlan(
  admin: AdminUser,
  params: {
    jobId: string;
    options: ImportOptions;
  },
  db: AnyDb = prisma
): Promise<{ smartPlan: SmartImportPlanDTO; options: ImportOptions }> {
  assertCanImport(admin);
  const job = await db.admin_import_jobs.findUnique({ where: { id: params.jobId } });
  if (!job) {
    throw new AdminApiError("Import job not found.", 404);
  }
  if (job.admin_user_id !== admin.userId && !can(admin.role, "edit_any")) {
    throw new AdminApiError("You do not have permission to update this import plan.", 403);
  }
  if (job.status !== "VALIDATED") {
    throw new AdminApiError("Only VALIDATED imports can update their plan.", 400);
  }

  const kind = job.kind as ImportKind;
  const maps = await loadCatalogMaps(kind, db);
  const planErr = validatePlanDecisionsAgainstSnapshot(params.options, maps.snapshot);
  if (planErr) {
    throw new AdminApiError(planErr, 400);
  }

  const summary = (job.summary ?? {}) as {
    observedTags?: DryRunEvaluation["observedTags"];
    [key: string]: unknown;
  };

  const toMap = (arr: DryRunEvaluation["observedTags"]["skills"] = []) => {
    const m = new Map<string, ObservedTagUsage>();
    for (const o of arr) {
      m.set(o.rawName, {
        rawName: o.rawName,
        rowCount: o.rowCount,
        coJobTitles: new Set(o.coJobTitles),
        coAreas: new Set(o.coAreas),
        coCategories: new Set(o.coCategories),
        coSkills: new Set(o.coSkills),
        coAssessmentTypes: new Set(o.coAssessmentTypes),
        coSkillGroups: new Set(o.coSkillGroups),
      });
    }
    return m;
  };

  const smartPlan = buildSmartImportPlan({
    snapshot: maps.snapshot,
    observed: {
      skills: toMap(summary.observedTags?.skills),
      areas: toMap(summary.observedTags?.areas),
      jobTitles: toMap(summary.observedTags?.jobTitles),
      categories: toMap(summary.observedTags?.categories),
      hasStatusLive: Boolean(summary.observedTags?.hasStatusLive),
    },
    options: params.options,
    adminRole: admin.role,
    adminUserId: admin.userId,
  });

  if (
    params.options.linkSkillsToJobTitles &&
    !smartPlan.canLinkSkillsToSelectedJobTitles
  ) {
    throw new AdminApiError(
      "Add-only admins cannot link skills to existing Live job titles or another admin's draft.",
      403
    );
  }

  await db.admin_import_jobs.update({
    where: { id: params.jobId },
    data: {
      options: params.options as unknown as Prisma.InputJsonValue,
      summary: {
        ...summary,
        smartPlan,
      } as unknown as Prisma.InputJsonValue,
    },
  });

  return { smartPlan, options: params.options };
}

async function collectImportPublishPlan(
  jobId: string,
  db: AnyDb
): Promise<{
  job: { id: string; kind: string; status: string; admin_user_id: string };
  entitiesToPublish: ImportPublishEntityDTO[];
  alreadyLiveCount: number;
  newlyPublishedJobTitles: ImportPublishPreviewDTO["newlyPublishedJobTitles"];
  requiresForceConfirm: boolean;
  blockedReason?: string;
  filterUrl: string;
}> {
  const job = await db.admin_import_jobs.findUnique({ where: { id: jobId } });
  if (!job) {
    throw new AdminApiError("Import job not found.", 404);
  }
  if (job.status !== "COMMITTED") {
    throw new AdminApiError(
      `Only committed imports can be published (current status: ${job.status}).`,
      400
    );
  }

  const summary = (job.summary ?? {}) as {
    createdEntities?: {
      categoryIds?: string[];
      areaIds?: string[];
      jobTitleIds?: string[];
      skillIds?: string[];
    };
    usedEntities?: {
      categoryIds?: string[];
      areaIds?: string[];
      jobTitleIds?: string[];
      skillIds?: string[];
    };
    createdSkillIds?: string[];
  };

  const catIds = Array.from(
    new Set([
      ...(summary.createdEntities?.categoryIds ?? []),
      ...(summary.usedEntities?.categoryIds ?? []),
    ])
  );
  const areaIds = Array.from(
    new Set([
      ...(summary.createdEntities?.areaIds ?? []),
      ...(summary.usedEntities?.areaIds ?? []),
    ])
  );
  const jtIds = Array.from(
    new Set([
      ...(summary.createdEntities?.jobTitleIds ?? []),
      ...(summary.usedEntities?.jobTitleIds ?? []),
    ])
  );
  const skillIds = Array.from(
    new Set([
      ...(summary.createdEntities?.skillIds ?? []),
      ...(summary.usedEntities?.skillIds ?? []),
      ...(summary.createdSkillIds ?? []),
    ])
  );

  const [cats, areas, jts, skills, mcqs, codings, jds] = await Promise.all([
    catIds.length
      ? db.category.findMany({
          where: { id: { in: catIds } },
          select: { id: true, name: true, publish_status: true, active: true },
        })
      : [],
    areaIds.length
      ? db.areaOfInterest.findMany({
          where: { id: { in: areaIds } },
          select: {
            id: true,
            name: true,
            categoryId: true,
            publish_status: true,
            active: true,
            category: { select: { id: true, name: true, publish_status: true, active: true } },
          },
        })
      : [],
    jtIds.length
      ? db.jobTitle.findMany({
          where: { id: { in: jtIds } },
          select: {
            id: true,
            name: true,
            areaOfInterestId: true,
            assessmentFlow: true,
            publish_status: true,
            active: true,
            areaOfInterest: {
              select: {
                id: true,
                name: true,
                publish_status: true,
                active: true,
                category: { select: { id: true, name: true, publish_status: true, active: true } },
              },
            },
          },
        })
      : [],
    skillIds.length
      ? db.skill.findMany({
          where: { id: { in: skillIds } },
          select: { id: true, name: true, publish_status: true, active: true },
        })
      : [],
    db.question.findMany({
      where: { import_job_id: jobId },
      select: { id: true, questionText: true, publish_status: true, active: true, difficulty: true },
    }),
    db.codingQuestion.findMany({
      where: { import_job_id: jobId },
      select: { id: true, title: true, publish_status: true, active: true, difficulty: true, language: true },
    }),
    db.jobDescription.findMany({
      where: { import_job_id: jobId },
      select: { id: true, title: true, publish_status: true, active: true },
    }),
  ]);

  const catDraftSet = new Set(cats.filter((c) => c.publish_status === "DRAFT" && c.active).map((c) => c.id));
  const areaDraftSet = new Set(areas.filter((a) => a.publish_status === "DRAFT" && a.active).map((a) => a.id));

  let blockedReason: string | undefined;
  const archived = [
    ...cats.filter((c) => !c.active).map((c) => `Category "${c.name}"`),
    ...areas.filter((a) => !a.active).map((a) => `Area "${a.name}"`),
    ...jts.filter((j) => !j.active).map((j) => `Job title "${j.name}"`),
    ...skills.filter((s) => !s.active).map((s) => `Skill "${s.name}"`),
  ];
  if (archived.length > 0) {
    blockedReason = `Cannot publish because archived items are referenced: ${archived.join(", ")}.`;
  }

  if (!blockedReason) {
    for (const a of areas) {
      if (
        a.publish_status === "DRAFT" &&
        a.category.publish_status !== "LIVE" &&
        !catDraftSet.has(a.categoryId)
      ) {
        blockedReason = `Area "${a.name}" cannot go Live while parent category "${a.category.name}" is Draft.`;
        break;
      }
    }
  }
  if (!blockedReason) {
    for (const j of jts) {
      if (j.publish_status === "DRAFT") {
        if (
          j.areaOfInterest.publish_status !== "LIVE" &&
          !areaDraftSet.has(j.areaOfInterestId)
        ) {
          blockedReason = `Job title "${j.name}" cannot go Live while parent area "${j.areaOfInterest.name}" is Draft.`;
          break;
        }
        if (
          j.areaOfInterest.category.publish_status !== "LIVE" &&
          !catDraftSet.has(j.areaOfInterest.category.id)
        ) {
          blockedReason = `Job title "${j.name}" cannot go Live while parent category "${j.areaOfInterest.category.name}" is Draft.`;
          break;
        }
      }
    }
  }

  const entitiesToPublish: ImportPublishEntityDTO[] = [];
  let alreadyLiveCount = 0;

  for (const c of cats) {
    if (!c.active) continue;
    if (c.publish_status === "DRAFT") {
      entitiesToPublish.push({ entityType: "CATEGORY", id: c.id, name: c.name, currentStatus: c.publish_status });
    } else alreadyLiveCount++;
  }
  for (const a of areas) {
    if (!a.active) continue;
    if (a.publish_status === "DRAFT") {
      entitiesToPublish.push({ entityType: "AREA", id: a.id, name: a.name, currentStatus: a.publish_status });
    } else alreadyLiveCount++;
  }
  for (const j of jts) {
    if (!j.active) continue;
    if (j.publish_status === "DRAFT") {
      entitiesToPublish.push({ entityType: "JOB_TITLE", id: j.id, name: j.name, currentStatus: j.publish_status });
    } else alreadyLiveCount++;
  }
  for (const s of skills) {
    if (!s.active) continue;
    if (s.publish_status === "DRAFT") {
      entitiesToPublish.push({ entityType: "SKILL", id: s.id, name: s.name, currentStatus: s.publish_status });
    } else alreadyLiveCount++;
  }
  for (const q of mcqs) {
    if (!q.active) continue;
    if (q.publish_status === "DRAFT") {
      entitiesToPublish.push({
        entityType: "QUESTION",
        id: q.id,
        name: q.questionText.slice(0, 70),
        currentStatus: q.publish_status,
      });
    } else alreadyLiveCount++;
  }
  for (const c of codings) {
    if (!c.active) continue;
    if (c.publish_status === "DRAFT") {
      entitiesToPublish.push({
        entityType: "CODING_QUESTION",
        id: c.id,
        name: c.title,
        currentStatus: c.publish_status,
      });
    } else alreadyLiveCount++;
  }
  for (const jd of jds) {
    if (!jd.active) continue;
    if (jd.publish_status === "DRAFT") {
      entitiesToPublish.push({
        entityType: "JOB_DESCRIPTION",
        id: jd.id,
        name: jd.title,
        currentStatus: jd.publish_status,
      });
    } else alreadyLiveCount++;
  }

  // Amendment 5: readiness gate applies ONLY to job titles moved from DRAFT to LIVE by this import
  const draftJts = jts.filter((j) => j.active && j.publish_status === "DRAFT");
  const newlyPublishedJobTitles: ImportPublishPreviewDTO["newlyPublishedJobTitles"] = [];

  if (draftJts.length > 0) {
    const liveSkillIds = new Set(skills.filter((s) => s.active).map((s) => s.id));
    const draftJtIds = draftJts.map((j) => j.id);
    const jtLinks = await db.jobTitleSkill.findMany({
      where: { jobTitleId: { in: draftJtIds } },
      select: {
        jobTitleId: true,
        skillId: true,
        skill: { select: { publish_status: true, active: true } },
      },
    });
    const skillsByJt = new Map<string, Set<string>>();
    for (const l of jtLinks) {
      if (l.skill.active && (l.skill.publish_status === "LIVE" || liveSkillIds.has(l.skillId))) {
        const set = skillsByJt.get(l.jobTitleId) ?? new Set<string>();
        set.add(l.skillId);
        skillsByJt.set(l.jobTitleId, set);
      }
    }

    const allRelevantSkillIds = Array.from(
      new Set(Array.from(skillsByJt.values()).flatMap((s) => Array.from(s)))
    );

    const [eligibleMcqs, eligibleCodings] = await Promise.all([
      allRelevantSkillIds.length > 0
        ? db.question.findMany({
            where: {
              active: true,
              OR: [{ publish_status: "LIVE" }, { import_job_id: jobId }],
              questionSkills: { some: { skillId: { in: allRelevantSkillIds } } },
            },
            select: {
              id: true,
              difficulty: true,
              questionSkills: { select: { skillId: true } },
            },
          })
        : [],
      allRelevantSkillIds.length > 0
        ? db.codingQuestion.findMany({
            where: {
              active: true,
              language: { in: ["python", "javascript"] },
              OR: [{ publish_status: "LIVE" }, { import_job_id: jobId }],
              codingQuestionSkills: { some: { skillId: { in: allRelevantSkillIds } } },
            },
            select: {
              id: true,
              difficulty: true,
              codingQuestionSkills: { select: { skillId: true } },
            },
          })
        : [],
    ]);

    for (const jt of draftJts) {
      const jtSkillSet = skillsByJt.get(jt.id) ?? new Set<string>();
      const mcqCounts = { easy: 0, medium: 0, hard: 0, total: 0 };
      for (const q of eligibleMcqs) {
        if (!q.questionSkills.some((qs) => jtSkillSet.has(qs.skillId))) continue;
        if (q.difficulty === "EASY") mcqCounts.easy++;
        else if (q.difficulty === "MEDIUM") mcqCounts.medium++;
        else if (q.difficulty === "HARD") mcqCounts.hard++;
        mcqCounts.total++;
      }
      const mcqState = computeMcqCoverageState(mcqCounts);
      let finalState = mcqState.state;
      const reasons = [...mcqState.reasons];

      if (jt.assessmentFlow === "CODING") {
        const codingCounts = { easy: 0, medium: 0, hard: 0, total: 0 };
        for (const c of eligibleCodings) {
          if (!c.codingQuestionSkills.some((cs) => jtSkillSet.has(cs.skillId))) continue;
          if (c.difficulty === "EASY") codingCounts.easy++;
          else if (c.difficulty === "MEDIUM") codingCounts.medium++;
          else if (c.difficulty === "HARD") codingCounts.hard++;
          codingCounts.total++;
        }
        const codingState = computeCodingCoverageState(codingCounts);
        finalState = lowerCoverageState(mcqState.state, codingState.state);
        reasons.push(...codingState.reasons);
      }

      newlyPublishedJobTitles.push({
        id: jt.id,
        name: jt.name,
        readinessState: finalState,
        reasons,
      });
    }
  }

  const requiresForceConfirm = newlyPublishedJobTitles.some(
    (j) => j.readinessState === "NOT_READY"
  );
  const filterUrl =
    job.kind === "JOB_DESCRIPTION"
      ? `/admin/job-titles`
      : `/admin/questions?importJobId=${encodeURIComponent(job.id)}`;

  return {
    job,
    entitiesToPublish,
    alreadyLiveCount,
    newlyPublishedJobTitles,
    requiresForceConfirm,
    blockedReason,
    filterUrl,
  };
}

export async function previewImportPublish(
  admin: AdminUser,
  jobId: string,
  db: AnyDb = prisma
): Promise<ImportPublishPreviewDTO> {
  if (!can(admin.role, "publish")) {
    throw new AdminApiError("Only full admins can publish imports.", 403);
  }
  const plan = await collectImportPublishPlan(jobId, db);
  return {
    jobId: plan.job.id,
    canPublish: !plan.blockedReason && plan.entitiesToPublish.length > 0,
    blockedReason:
      plan.blockedReason ??
      (plan.entitiesToPublish.length === 0
        ? "All items from this import are already Live or archived."
        : undefined),
    entitiesToPublish: plan.entitiesToPublish,
    alreadyLiveCount: plan.alreadyLiveCount,
    newlyPublishedJobTitles: plan.newlyPublishedJobTitles,
    requiresForceConfirm: plan.requiresForceConfirm,
    filterUrl: plan.filterUrl,
  };
}

export async function publishImport(
  admin: AdminUser,
  params: { jobId: string; confirmForce?: boolean },
  db: AnyDb = prisma
): Promise<ImportPublishResultDTO> {
  if (!can(admin.role, "publish")) {
    throw new AdminApiError("Only full admins can publish imports.", 403);
  }

  const plan = await collectImportPublishPlan(params.jobId, db);
  if (plan.blockedReason) {
    throw new AdminApiError(plan.blockedReason, 400);
  }
  if (plan.entitiesToPublish.length === 0) {
    throw new AdminApiError("No draft items remain to publish from this import.", 400);
  }
  if (plan.requiresForceConfirm && !params.confirmForce) {
    throw new AdminApiError(
      'One or more newly published job titles are Not ready. Type "PUBLISH ANYWAY" to confirm.',
      400
    );
  }

  const now = new Date();
  let categoriesPublished = 0;
  let areasPublished = 0;
  let jobTitlesPublished = 0;
  let skillsPublished = 0;
  let questionsPublished = 0;
  let jdsPublished = 0;

  const runPublishTx = async (tx: TxClient) => {
    const byType = (t: ImportPublishEntityDTO["entityType"]) =>
      plan.entitiesToPublish.filter((e) => e.entityType === t).map((e) => e.id);

    const catIds = byType("CATEGORY");
    const areaIds = byType("AREA");
    const jtIds = byType("JOB_TITLE");
    const skillIds = byType("SKILL");
    const qIds = byType("QUESTION");
    const cqIds = byType("CODING_QUESTION");
    const jdIds = byType("JOB_DESCRIPTION");

    if (catIds.length > 0) {
      const res = await tx.category.updateMany({
        where: { id: { in: catIds }, publish_status: "DRAFT", active: true },
        data: { publish_status: "LIVE", published_at: now, published_by: admin.userId, updated_by: admin.userId, updated_at: now },
      });
      categoriesPublished = res.count;
      for (const id of catIds) {
        await writeAudit(tx, { adminUserId: admin.userId, action: "PUBLISH", entityType: "CATEGORY", entityId: id, after: { publishStatus: "LIVE", source: "import", importJobId: params.jobId } });
      }
    }
    if (areaIds.length > 0) {
      const res = await tx.areaOfInterest.updateMany({
        where: { id: { in: areaIds }, publish_status: "DRAFT", active: true },
        data: { publish_status: "LIVE", published_at: now, published_by: admin.userId, updated_by: admin.userId, updated_at: now },
      });
      areasPublished = res.count;
      for (const id of areaIds) {
        await writeAudit(tx, { adminUserId: admin.userId, action: "PUBLISH", entityType: "AREA", entityId: id, after: { publishStatus: "LIVE", source: "import", importJobId: params.jobId } });
      }
    }
    if (jtIds.length > 0) {
      const res = await tx.jobTitle.updateMany({
        where: { id: { in: jtIds }, publish_status: "DRAFT", active: true },
        data: { publish_status: "LIVE", published_at: now, published_by: admin.userId, updated_by: admin.userId, updated_at: now },
      });
      jobTitlesPublished = res.count;
      for (const id of jtIds) {
        await writeAudit(tx, { adminUserId: admin.userId, action: "PUBLISH", entityType: "JOB_TITLE", entityId: id, after: { publishStatus: "LIVE", source: "import", importJobId: params.jobId } });
      }
    }
    if (skillIds.length > 0) {
      const res = await tx.skill.updateMany({
        where: { id: { in: skillIds }, publish_status: "DRAFT", active: true },
        data: { publish_status: "LIVE", published_at: now, published_by: admin.userId, updated_by: admin.userId, updated_at: now },
      });
      skillsPublished = res.count;
      for (const id of skillIds) {
        await writeAudit(tx, { adminUserId: admin.userId, action: "PUBLISH", entityType: "SKILL", entityId: id, after: { publishStatus: "LIVE", source: "import", importJobId: params.jobId } });
      }
    }
    if (qIds.length > 0) {
      const res = await tx.question.updateMany({
        where: { id: { in: qIds }, publish_status: "DRAFT", active: true },
        data: { publish_status: "LIVE", published_at: now, published_by: admin.userId, updated_by: admin.userId, updated_at: now },
      });
      questionsPublished += res.count;
      for (const id of qIds) {
        await writeAudit(tx, { adminUserId: admin.userId, action: "PUBLISH", entityType: "QUESTION", entityId: id, after: { publishStatus: "LIVE", source: "import", importJobId: params.jobId } });
      }
    }
    if (cqIds.length > 0) {
      const res = await tx.codingQuestion.updateMany({
        where: { id: { in: cqIds }, publish_status: "DRAFT", active: true },
        data: { publish_status: "LIVE", published_at: now, published_by: admin.userId, updated_by: admin.userId, updated_at: now },
      });
      questionsPublished += res.count;
      for (const id of cqIds) {
        await writeAudit(tx, { adminUserId: admin.userId, action: "PUBLISH", entityType: "CODING_QUESTION", entityId: id, after: { publishStatus: "LIVE", source: "import", importJobId: params.jobId } });
      }
    }
    if (jdIds.length > 0) {
      const res = await tx.jobDescription.updateMany({
        where: { id: { in: jdIds }, publish_status: "DRAFT", active: true },
        data: { publish_status: "LIVE", published_at: now, published_by: admin.userId, updated_by: admin.userId, updated_at: now },
      });
      jdsPublished = res.count;
      for (const id of jdIds) {
        await writeAudit(tx, { adminUserId: admin.userId, action: "PUBLISH", entityType: "JOB_DESCRIPTION", entityId: id, after: { publishStatus: "LIVE", source: "import", importJobId: params.jobId } });
      }
    }

    const totalPublished =
      categoriesPublished +
      areasPublished +
      jobTitlesPublished +
      skillsPublished +
      questionsPublished +
      jdsPublished;

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "PUBLISH",
      entityType: "IMPORT_JOB",
      entityId: params.jobId,
      after: {
        publishedCount: totalPublished,
        categoriesPublished,
        areasPublished,
        jobTitlesPublished,
        skillsPublished,
        questionsPublished,
        jdsPublished,
      },
    });
  };

  let committed = false;
  if ("$transaction" in db && typeof db.$transaction === "function") {
    await db.$transaction(runPublishTx, { timeout: 60_000, maxWait: 10_000 });
    committed = true;
  } else {
    await runPublishTx(db as TxClient);
  }

  if (committed) {
    revalidateCatalog();
  }

  return {
    jobId: params.jobId,
    publishedCount:
      categoriesPublished +
      areasPublished +
      jobTitlesPublished +
      skillsPublished +
      questionsPublished +
      jdsPublished,
    categoriesPublished,
    areasPublished,
    jobTitlesPublished,
    skillsPublished,
    questionsPublished,
    jdsPublished,
    filterUrl: plan.filterUrl,
  };
}
