import { Prisma, PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import type { AdminUser } from "@/lib/admin/auth";
import { can } from "@/lib/admin/permissions";
import { writeAudit } from "@/lib/admin/audit";
import { AdminApiError } from "@/lib/admin/api";
import { revalidateCatalog } from "@/lib/catalog/cache";
import {
  DIFFICULTY_LABELS,
  QUESTION_KIND_LABELS,
  QUESTION_ORIGIN_LABELS,
} from "@/lib/labels";
import {
  AdminAiCallError,
  adminExecuteCoding,
} from "@/lib/ai-client";
import {
  getAdminCodeRunBudgetStatus,
  reconcileAdminCodeRun,
  reserveAdminCodeRun,
} from "@/lib/admin/aiBudget";
import { checkAdminCodeRunRateLimits } from "@/lib/rate-limit";
import { computeCodingVerificationHash } from "@/lib/admin/questionHash";
import {
  CreateCodingQuestionSchema,
  CreateMcqQuestionSchema,
  ListQuestionsQuerySchema,
  UpdateCodingQuestionSchema,
  UpdateMcqQuestionSchema,
  hasCaseOnlyOptionDuplicates,
  isTrapOptionText,
  normalizeQuestionForDupCheck,
} from "@/lib/admin/validations/questions";
import type {
  AdminBulkStatusResult,
  AdminCodingTestCaseDTO,
  AdminCodingVerifyResultDTO,
  AdminJobTitleQuestionItemDTO,
  AdminJobTitleQuestionsResult,
  AdminMcqOptionDTO,
  AdminPublishStatus,
  AdminQuestionAuditEntryDTO,
  AdminQuestionDetailDTO,
  AdminQuestionImpactDTO,
  AdminQuestionLinkAreaDTO,
  AdminQuestionLinkJobTitleDTO,
  AdminQuestionLinkSkillDTO,
  AdminQuestionListItemDTO,
  AdminQuestionListResult,
  AdminQuestionReadinessDTO,
  AdminQuestionReadinessIssueDTO,
  CodingLanguage,
  QuestionDifficulty,
  QuestionKind,
  QuestionOrigin,
  VerificationState,
} from "@/lib/admin/dto/questions";

type TxClient = Prisma.TransactionClient;
type AnyDb = PrismaClient | TxClient;

function assertCan(
  allowed: boolean,
  message = "You do not have permission to perform this action"
) {
  if (!allowed) {
    throw new AdminApiError(message, 403);
  }
}

async function runInTx<T>(
  db: AnyDb,
  fn: (tx: TxClient) => Promise<T>
): Promise<{ result: T; committed: boolean }> {
  if ("$transaction" in db && typeof db.$transaction === "function") {
    const result = await db.$transaction(fn);
    return { result, committed: true };
  }
  const result = await fn(db as TxClient);
  return { result, committed: false };
}

function formatOriginLabel(origin: string | null | undefined): string {
  if (origin === "MANUAL" || origin === "AI" || origin === "CSV") {
    return QUESTION_ORIGIN_LABELS[origin];
  }
  return "Seed data";
}

function parseOrigin(origin: string | null | undefined): QuestionOrigin | null {
  if (origin === "MANUAL" || origin === "AI" || origin === "CSV") {
    return origin;
  }
  return null;
}

function parseStatus(status: string): AdminPublishStatus {
  return status === "LIVE" ? "LIVE" : "DRAFT";
}

function parseDifficulty(diff: string): QuestionDifficulty {
  if (diff === "EASY" || diff === "HARD") return diff;
  return "MEDIUM";
}

function parseLanguage(lang: string): CodingLanguage {
  return lang === "python" ? "python" : "javascript";
}

function assertExpectedUpdatedAt(
  currentUpdatedAt: Date | null | undefined,
  expectedUpdatedAt: string | null,
  latestPayload?: unknown
) {
  const currentIso = currentUpdatedAt ? currentUpdatedAt.toISOString() : null;
  if (currentIso !== expectedUpdatedAt) {
    throw new AdminApiError(
      "This question was modified by another admin. Please reload and try again.",
      409,
      { latest: latestPayload }
    );
  }
}

async function resolveAdminLabels(
  userIds: Array<string | null | undefined>,
  db: AnyDb
): Promise<Map<string, string>> {
  const unique = Array.from(
    new Set(userIds.filter((id): id is string => Boolean(id)))
  );
  const map = new Map<string, string>();
  if (unique.length === 0) return map;

  const [adminRows, profileRows] = await Promise.all([
    db.admins.findMany({
      where: { user_id: { in: unique } },
      select: { user_id: true, name: true, email: true },
    }),
    db.profile.findMany({
      where: { id: { in: unique } },
      select: { id: true, email: true },
    }),
  ]);

  for (const p of profileRows) {
    map.set(p.id, p.email);
  }
  for (const a of adminRows) {
    map.set(a.user_id, a.name ? `${a.name} (${a.email})` : a.email);
  }
  return map;
}

function labelForUser(
  userId: string | null | undefined,
  labels: Map<string, string>
): string {
  if (!userId) return "System (seed data)";
  return labels.get(userId) ?? userId;
}

function computeVerificationState(params: {
  language: CodingLanguage;
  functionName: string;
  referenceSolution: string | null | undefined;
  referenceVerifiedHash: string | null | undefined;
  testCases: Array<{
    name?: string | null;
    input: string;
    expectedOutput: string;
    visibility: "PUBLIC" | "HIDDEN";
    displayOrder: number;
  }>;
}): VerificationState {
  if (!params.referenceSolution || !params.referenceVerifiedHash) {
    return "NOT_VERIFIED";
  }
  const currentHash = computeCodingVerificationHash({
    language: params.language,
    functionName: params.functionName,
    referenceSolution: params.referenceSolution,
    testCases: params.testCases,
  });
  return currentHash === params.referenceVerifiedHash
    ? "VERIFIED"
    : "NEEDS_REVERIFICATION";
}

function tokenizeForSimilarity(text: string): Set<string> {
  const normalized = normalizeQuestionForDupCheck(text).replace(
    /[^a-z0-9\s+#]/g,
    " "
  );
  const tokens = normalized.split(/\s+/).filter((t) => t.length >= 2);
  return new Set(tokens);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const t of a) {
    if (b.has(t)) intersection++;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

const NEAR_DUPLICATE_CAP = 300;
const NEAR_DUPLICATE_THRESHOLD = 0.72;

async function findExactDuplicateMcq(
  normalizedText: string,
  excludeId: string | undefined,
  db: AnyDb
): Promise<{ id: string; publishStatus: string; active: boolean } | null> {
  const rows = await db.$queryRaw<
    Array<{ id: string; publish_status: string; active: boolean }>
  >(
    Prisma.sql`
      SELECT id, publish_status, active
      FROM questions
      WHERE LOWER(REGEXP_REPLACE(BTRIM(question_text), '\s+', ' ', 'g')) = ${normalizedText}
        ${excludeId ? Prisma.sql`AND id <> ${excludeId}` : Prisma.empty}
      LIMIT 1
    `
  );
  if (rows.length === 0) return null;
  return {
    id: rows[0].id,
    publishStatus: rows[0].publish_status,
    active: rows[0].active,
  };
}

async function findExactDuplicateCoding(
  normalizedTitle: string,
  excludeId: string | undefined,
  db: AnyDb
): Promise<{ id: string; publishStatus: string; active: boolean } | null> {
  const rows = await db.$queryRaw<
    Array<{ id: string; publish_status: string; active: boolean }>
  >(
    Prisma.sql`
      SELECT id, publish_status, active
      FROM coding_questions
      WHERE LOWER(REGEXP_REPLACE(BTRIM(title), '\s+', ' ', 'g')) = ${normalizedTitle}
        ${excludeId ? Prisma.sql`AND id <> ${excludeId}` : Prisma.empty}
      LIMIT 1
    `
  );
  if (rows.length === 0) return null;
  return {
    id: rows[0].id,
    publishStatus: rows[0].publish_status,
    active: rows[0].active,
  };
}

async function findNearDuplicatesBySkill(params: {
  kind: QuestionKind;
  text: string;
  skillIds: string[];
  excludeId?: string;
  db: AnyDb;
}): Promise<{
  matches: Array<{ id: string; text: string; similarity: number }>;
  capped: boolean;
}> {
  if (params.skillIds.length === 0) {
    return { matches: [], capped: false };
  }

  const targetTokens = tokenizeForSimilarity(params.text);
  if (targetTokens.size === 0) {
    return { matches: [], capped: false };
  }

  const candidates: Array<{ id: string; text: string }> =
    params.kind === "MCQ"
      ? await params.db.$queryRaw<Array<{ id: string; text: string }>>(
          Prisma.sql`
            SELECT DISTINCT q.id, q.question_text AS text, q.created_at
            FROM questions q
            JOIN question_skills qs ON qs.question_id = q.id
            WHERE qs.skill_id = ANY(${params.skillIds})
              ${params.excludeId ? Prisma.sql`AND q.id <> ${params.excludeId}` : Prisma.empty}
            ORDER BY q.created_at DESC NULLS LAST
            LIMIT ${NEAR_DUPLICATE_CAP + 1}
          `
        )
      : await params.db.$queryRaw<Array<{ id: string; text: string }>>(
          Prisma.sql`
            SELECT DISTINCT cq.id, cq.title AS text, cq.created_at
            FROM coding_questions cq
            JOIN coding_question_skills cqs ON cqs.coding_question_id = cq.id
            WHERE cqs.skill_id = ANY(${params.skillIds})
              ${params.excludeId ? Prisma.sql`AND cq.id <> ${params.excludeId}` : Prisma.empty}
            ORDER BY cq.created_at DESC NULLS LAST
            LIMIT ${NEAR_DUPLICATE_CAP + 1}
          `
        );

  const capped = candidates.length > NEAR_DUPLICATE_CAP;
  const slice = candidates.slice(0, NEAR_DUPLICATE_CAP);
  const matches: Array<{ id: string; text: string; similarity: number }> = [];

  for (const c of slice) {
    const sim = jaccardSimilarity(targetTokens, tokenizeForSimilarity(c.text));
    if (sim >= NEAR_DUPLICATE_THRESHOLD) {
      matches.push({
        id: c.id,
        text: c.text,
        similarity: Math.round(sim * 100) / 100,
      });
    }
  }

  matches.sort((a, b) => b.similarity - a.similarity);
  return { matches: matches.slice(0, 5), capped };
}

async function validateLinksForWrite(params: {
  skillIds: string[];
  areaIds?: string[];
  jobTitleIds: string[];
  existingSkillIds?: Set<string>;
  existingAreaIds?: Set<string>;
  existingJobTitleIds?: Set<string>;
  db: AnyDb;
}) {
  const [skills, areas, jobTitles] = await Promise.all([
    params.skillIds.length > 0
      ? params.db.skill.findMany({
          where: { id: { in: params.skillIds } },
          select: { id: true, active: true, name: true },
        })
      : Promise.resolve([]),
    params.areaIds && params.areaIds.length > 0
      ? params.db.areaOfInterest.findMany({
          where: { id: { in: params.areaIds } },
          select: { id: true, active: true, name: true },
        })
      : Promise.resolve([]),
    params.jobTitleIds.length > 0
      ? params.db.jobTitle.findMany({
          where: { id: { in: params.jobTitleIds } },
          select: { id: true, active: true, name: true },
        })
      : Promise.resolve([]),
  ]);

  const skillMap = new Map(skills.map((s) => [s.id, s]));
  for (const id of params.skillIds) {
    const found = skillMap.get(id);
    if (!found) {
      throw new AdminApiError("One or more selected skills do not exist", 400);
    }
    if (!found.active && !params.existingSkillIds?.has(id)) {
      throw new AdminApiError(
        `Archived skill "${found.name}" cannot be newly attached`,
        400
      );
    }
  }

  if (params.areaIds) {
    const areaMap = new Map(areas.map((a) => [a.id, a]));
    for (const id of params.areaIds) {
      const found = areaMap.get(id);
      if (!found) {
        throw new AdminApiError("One or more selected areas do not exist", 400);
      }
      if (!found.active && !params.existingAreaIds?.has(id)) {
        throw new AdminApiError(
          `Archived area "${found.name}" cannot be newly attached`,
          400
        );
      }
    }
  }

  const jtMap = new Map(jobTitles.map((j) => [j.id, j]));
  for (const id of params.jobTitleIds) {
    const found = jtMap.get(id);
    if (!found) {
      throw new AdminApiError("One or more selected job titles do not exist", 400);
    }
    if (!found.active && !params.existingJobTitleIds?.has(id)) {
      throw new AdminApiError(
        `Archived job title "${found.name}" cannot be newly attached`,
        400
      );
    }
  }
}

export async function listQuestions(
  admin: AdminUser,
  rawQuery: Record<string, unknown>,
  db: AnyDb = prisma
): Promise<AdminQuestionListResult> {
  assertCan(can(admin.role, "view"));

  const parsed = ListQuestionsQuerySchema.safeParse(rawQuery);
  if (!parsed.success) {
    throw new AdminApiError(
      parsed.error.errors[0]?.message || "Invalid question filters",
      400
    );
  }
  const f = parsed.data;

  const searchPattern = f.search ? `%${f.search}%` : null;

  function buildCommonWhere(
    kind: "MCQ" | "CODING",
    includeStatusAndArchivedFilter: boolean
  ): Prisma.Sql {
    const clauses: Prisma.Sql[] = [];

    if (includeStatusAndArchivedFilter) {
      if (!f.includeArchived) {
        clauses.push(Prisma.sql`t.active = true`);
      }
      if (f.status) {
        clauses.push(Prisma.sql`t.publish_status = ${f.status}`);
      }
    }

    if (f.difficulty) {
      clauses.push(Prisma.sql`t.difficulty = ${f.difficulty}`);
    }
    if (f.origin) {
      clauses.push(Prisma.sql`t.origin = ${f.origin}`);
    }
    if (f.mine) {
      clauses.push(Prisma.sql`t.created_by = ${admin.userId}`);
    }
    if (f.needsReview) {
      clauses.push(
        Prisma.sql`t.origin = 'AI' AND t.publish_status = 'DRAFT' AND t.active = true`
      );
    }
    if (f.importJobId) {
      clauses.push(Prisma.sql`t.import_job_id = ${f.importJobId}`);
    }

    if (kind === "MCQ") {
      if (searchPattern) {
        clauses.push(
          Prisma.sql`(t.question_text ILIKE ${searchPattern} OR t.id ILIKE ${searchPattern})`
        );
      }
      if (f.skillId) {
        clauses.push(
          Prisma.sql`EXISTS (SELECT 1 FROM question_skills qs WHERE qs.question_id = t.id AND qs.skill_id = ${f.skillId})`
        );
      }
      if (f.areaId) {
        clauses.push(
          Prisma.sql`EXISTS (SELECT 1 FROM question_areas qa WHERE qa.question_id = t.id AND qa.area_of_interest_id = ${f.areaId})`
        );
      }
      if (f.jobTitleId) {
        clauses.push(
          Prisma.sql`EXISTS (SELECT 1 FROM question_job_titles qjt WHERE qjt.question_id = t.id AND qjt.job_title_id = ${f.jobTitleId})`
        );
      }
      if (f.noSkills) {
        clauses.push(
          Prisma.sql`NOT EXISTS (SELECT 1 FROM question_skills qs WHERE qs.question_id = t.id)`
        );
      }
      if (f.assessmentType) {
        clauses.push(Prisma.sql`(
          EXISTS (
            SELECT 1 FROM question_job_titles qjt
            JOIN job_titles jt ON jt.id = qjt.job_title_id
            WHERE qjt.question_id = t.id AND jt.assessment_flow = ${f.assessmentType}
          )
          OR EXISTS (
            SELECT 1 FROM question_skills qs
            JOIN job_title_skills jts ON jts.skill_id = qs.skill_id
            JOIN job_titles jt ON jt.id = jts.job_title_id
            WHERE qs.question_id = t.id AND jt.assessment_flow = ${f.assessmentType}
          )
        )`);
      }
    } else {
      // CODING
      if (f.areaId) {
        clauses.push(Prisma.sql`FALSE`);
      }
      if (f.assessmentType && f.assessmentType !== "CODING") {
        clauses.push(Prisma.sql`FALSE`);
      } else if (f.assessmentType === "CODING") {
        clauses.push(Prisma.sql`(
          EXISTS (
            SELECT 1 FROM coding_question_job_titles cjt
            JOIN job_titles jt ON jt.id = cjt.job_title_id
            WHERE cjt.coding_question_id = t.id AND jt.assessment_flow = 'CODING'
          )
          OR EXISTS (
            SELECT 1 FROM coding_question_skills cqs
            JOIN job_title_skills jts ON jts.skill_id = cqs.skill_id
            JOIN job_titles jt ON jt.id = jts.job_title_id
            WHERE cqs.coding_question_id = t.id AND jt.assessment_flow = 'CODING'
          )
        )`);
      }
      if (searchPattern) {
        clauses.push(
          Prisma.sql`(t.title ILIKE ${searchPattern} OR t.problem_statement ILIKE ${searchPattern} OR t.id ILIKE ${searchPattern})`
        );
      }
      if (f.skillId) {
        clauses.push(
          Prisma.sql`EXISTS (SELECT 1 FROM coding_question_skills cqs WHERE cqs.coding_question_id = t.id AND cqs.skill_id = ${f.skillId})`
        );
      }
      if (f.jobTitleId) {
        clauses.push(
          Prisma.sql`EXISTS (SELECT 1 FROM coding_question_job_titles cjt WHERE cjt.coding_question_id = t.id AND cjt.job_title_id = ${f.jobTitleId})`
        );
      }
      if (f.noSkills) {
        clauses.push(
          Prisma.sql`NOT EXISTS (SELECT 1 FROM coding_question_skills cqs WHERE cqs.coding_question_id = t.id)`
        );
      }
    }

    if (clauses.length === 0) return Prisma.sql`TRUE`;
    return Prisma.join(clauses, " AND ");
  }

  function buildUnionSql(includeStatusFilter: boolean): Prisma.Sql {
    const includeMcq = !f.kind || f.kind === "MCQ";
    const includeCoding = !f.kind || f.kind === "CODING";

    const parts: Prisma.Sql[] = [];
    if (includeMcq) {
      parts.push(Prisma.sql`
        SELECT
          t.id,
          'MCQ'::text AS kind,
          t.question_text AS title_or_text,
          t.difficulty,
          t.publish_status,
          t.active,
          t.origin,
          t.created_by,
          t.updated_at,
          NULL::text AS language,
          NULL::text AS function_name,
          NULL::text AS reference_solution,
          NULL::text AS reference_verified_hash
        FROM questions t
        WHERE ${buildCommonWhere("MCQ", includeStatusFilter)}
      `);
    }
    if (includeCoding) {
      parts.push(Prisma.sql`
        SELECT
          t.id,
          'CODING'::text AS kind,
          t.title AS title_or_text,
          t.difficulty,
          t.publish_status,
          t.active,
          t.origin,
          t.created_by,
          t.updated_at,
          t.language,
          t.function_name,
          t.reference_solution,
          t.reference_verified_hash
        FROM coding_questions t
        WHERE ${buildCommonWhere("CODING", includeStatusFilter)}
      `);
    }

    return Prisma.join(parts, " UNION ALL ");
  }

  const unionForCounts = buildUnionSql(false);
  const unionForItems = buildUnionSql(true);

  const countRows = await db.$queryRaw<
    Array<{
      total_filtered: bigint;
      all_non_archived: bigint;
      live_count: bigint;
      draft_count: bigint;
      archived_count: bigint;
    }>
  >(Prisma.sql`
    WITH base AS (${unionForCounts})
    SELECT
      COUNT(*) FILTER (WHERE
        (${f.includeArchived ? Prisma.sql`TRUE` : Prisma.sql`active = true`})
        AND (${f.status ? Prisma.sql`publish_status = ${f.status}` : Prisma.sql`TRUE`})
      ) AS total_filtered,
      COUNT(*) FILTER (WHERE active = true) AS all_non_archived,
      COUNT(*) FILTER (WHERE active = true AND publish_status = 'LIVE') AS live_count,
      COUNT(*) FILTER (WHERE active = true AND publish_status = 'DRAFT') AS draft_count,
      COUNT(*) FILTER (WHERE active = false) AS archived_count
    FROM base
  `);

  const counts = countRows[0] ?? {
    total_filtered: BigInt(0),
    all_non_archived: BigInt(0),
    live_count: BigInt(0),
    draft_count: BigInt(0),
    archived_count: BigInt(0),
  };

  const total = Number(counts.total_filtered);
  const totalPages = Math.max(1, Math.ceil(total / f.pageSize));
  const offset = (f.page - 1) * f.pageSize;

  const orderBy =
    f.sort === "id"
      ? Prisma.sql`ORDER BY id ASC`
      : Prisma.sql`ORDER BY updated_at DESC NULLS LAST, id ASC`;

  const rows = await db.$queryRaw<
    Array<{
      id: string;
      kind: QuestionKind;
      title_or_text: string;
      difficulty: string;
      publish_status: string;
      active: boolean;
      origin: string | null;
      created_by: string | null;
      updated_at: Date | null;
      language: string | null;
      function_name: string | null;
      reference_solution: string | null;
      reference_verified_hash: string | null;
    }>
  >(Prisma.sql`
    SELECT * FROM (${unionForItems}) AS combined
    ${orderBy}
    LIMIT ${f.pageSize} OFFSET ${offset}
  `);

  const mcqIds = rows.filter((r) => r.kind === "MCQ").map((r) => r.id);
  const codingIds = rows.filter((r) => r.kind === "CODING").map((r) => r.id);

  // Unconditional grouped $queryRaw hydration so query count is strictly constant
  // regardless of page size (25, 50, 100) or MCQ/CODING mix.
  const [skillRows, linkCountRows, codingTestCases] = await Promise.all([
    db.$queryRaw<
      Array<{
        kind: QuestionKind;
        parent_id: string;
        skill_id: string;
        name: string;
        slug: string;
        publish_status: string;
        active: boolean;
      }>
    >(Prisma.sql`
      SELECT 'MCQ'::text AS kind, qs.question_id AS parent_id, s.id AS skill_id, s.name, s.slug, s.publish_status, s.active
      FROM question_skills qs
      JOIN skills s ON s.id = qs.skill_id
      WHERE qs.question_id = ANY(${mcqIds}::text[])
      UNION ALL
      SELECT 'CODING'::text AS kind, cqs.coding_question_id AS parent_id, s.id AS skill_id, s.name, s.slug, s.publish_status, s.active
      FROM coding_question_skills cqs
      JOIN skills s ON s.id = cqs.skill_id
      WHERE cqs.coding_question_id = ANY(${codingIds}::text[])
    `),
    db.$queryRaw<
      Array<{
        kind: QuestionKind;
        parent_id: string;
        cnt: bigint;
      }>
    >(Prisma.sql`
      SELECT 'MCQ'::text AS kind, question_id AS parent_id, COUNT(*) AS cnt
      FROM question_areas
      WHERE question_id = ANY(${mcqIds}::text[])
      GROUP BY question_id
      UNION ALL
      SELECT 'MCQ'::text AS kind, question_id AS parent_id, COUNT(*) AS cnt
      FROM question_job_titles
      WHERE question_id = ANY(${mcqIds}::text[])
      GROUP BY question_id
      UNION ALL
      SELECT 'CODING'::text AS kind, coding_question_id AS parent_id, COUNT(*) AS cnt
      FROM coding_question_job_titles
      WHERE coding_question_id = ANY(${codingIds}::text[])
      GROUP BY coding_question_id
    `),
    db.$queryRaw<
      Array<{
        coding_question_id: string;
        name: string | null;
        input: string;
        expected_output: string;
        visibility: string;
        display_order: number;
      }>
    >(Prisma.sql`
      SELECT coding_question_id, name, input, expected_output, visibility, display_order
      FROM coding_test_cases
      WHERE coding_question_id = ANY(${codingIds}::text[])
      ORDER BY display_order ASC
    `),
  ]);

  const mcqSkillMap = new Map<string, AdminQuestionLinkSkillDTO[]>();
  const codingSkillMap = new Map<string, AdminQuestionLinkSkillDTO[]>();
  for (const row of skillRows) {
    const dto: AdminQuestionLinkSkillDTO = {
      id: row.skill_id,
      name: row.name,
      slug: row.slug,
      publishStatus: parseStatus(row.publish_status),
      active: row.active,
    };
    const targetMap = row.kind === "MCQ" ? mcqSkillMap : codingSkillMap;
    const list = targetMap.get(row.parent_id) ?? [];
    list.push(dto);
    targetMap.set(row.parent_id, list);
  }

  const mcqLinkCountMap = new Map<string, number>();
  const codingJtCountMap = new Map<string, number>();
  for (const row of linkCountRows) {
    const c = Number(row.cnt);
    if (row.kind === "MCQ") {
      mcqLinkCountMap.set(
        row.parent_id,
        (mcqLinkCountMap.get(row.parent_id) ?? 0) + c
      );
    } else {
      codingJtCountMap.set(
        row.parent_id,
        (codingJtCountMap.get(row.parent_id) ?? 0) + c
      );
    }
  }

  const codingTcMap = new Map<
    string,
    Array<{
      name: string | null;
      input: string;
      expectedOutput: string;
      visibility: "PUBLIC" | "HIDDEN";
      displayOrder: number;
    }>
  >();
  for (const tc of codingTestCases) {
    const list = codingTcMap.get(tc.coding_question_id) ?? [];
    list.push({
      name: tc.name,
      input: tc.input,
      expectedOutput: tc.expected_output,
      visibility: tc.visibility === "HIDDEN" ? "HIDDEN" : "PUBLIC",
      displayOrder: tc.display_order,
    });
    codingTcMap.set(tc.coding_question_id, list);
  }

  const items: AdminQuestionListItemDTO[] = rows.map((r) => {
    const difficulty = parseDifficulty(r.difficulty);
    const origin = parseOrigin(r.origin);
    if (r.kind === "MCQ") {
      const skills = mcqSkillMap.get(r.id) ?? [];
      const linksCount = mcqLinkCountMap.get(r.id) ?? 0;
      return {
        id: r.id,
        kind: "MCQ",
        kindLabel: QUESTION_KIND_LABELS.MCQ,
        titleOrText: r.title_or_text,
        difficulty,
        difficultyLabel: DIFFICULTY_LABELS[difficulty],
        publishStatus: parseStatus(r.publish_status),
        active: r.active,
        origin,
        originLabel: formatOriginLabel(origin),
        createdBy: r.created_by,
        updatedAt: r.updated_at ? r.updated_at.toISOString() : null,
        skills,
        linksCount,
      };
    }

    const skills = codingSkillMap.get(r.id) ?? [];
    const linksCount = codingJtCountMap.get(r.id) ?? 0;
    const verificationState = computeVerificationState({
      language: parseLanguage(r.language ?? "javascript"),
      functionName: r.function_name ?? "",
      referenceSolution: r.reference_solution,
      referenceVerifiedHash: r.reference_verified_hash,
      testCases: codingTcMap.get(r.id) ?? [],
    });

    return {
      id: r.id,
      kind: "CODING",
      kindLabel: QUESTION_KIND_LABELS.CODING,
      titleOrText: r.title_or_text,
      difficulty,
      difficultyLabel: DIFFICULTY_LABELS[difficulty],
      publishStatus: parseStatus(r.publish_status),
      active: r.active,
      origin,
      originLabel: formatOriginLabel(origin),
      createdBy: r.created_by,
      updatedAt: r.updated_at ? r.updated_at.toISOString() : null,
      skills,
      linksCount,
      verificationState,
    };
  });

  return {
    items,
    total,
    page: f.page,
    pageSize: f.pageSize,
    totalPages,
    countsByStatus: {
      all: Number(counts.all_non_archived),
      live: Number(counts.live_count),
      draft: Number(counts.draft_count),
      archived: Number(counts.archived_count),
    },
  };
}

export async function getQuestionDetail(
  admin: AdminUser,
  id: string,
  kindHint?: QuestionKind,
  db: AnyDb = prisma
): Promise<{
  detail: AdminQuestionDetailDTO;
  auditEntries: AdminQuestionAuditEntryDTO[];
}> {
  assertCan(can(admin.role, "view"));

  let mcq =
    !kindHint || kindHint === "MCQ"
      ? await db.question.findUnique({
          where: { id },
          include: {
            questionOptions: { orderBy: { displayOrder: "asc" } },
            questionSkills: {
              include: {
                skill: {
                  select: {
                    id: true,
                    name: true,
                    slug: true,
                    publish_status: true,
                    active: true,
                  },
                },
              },
            },
            question_areas: {
              include: {
                areas_of_interest: {
                  select: {
                    id: true,
                    name: true,
                    slug: true,
                    publish_status: true,
                    active: true,
                  },
                },
              },
            },
            question_job_titles: {
              include: {
                job_titles: {
                  select: {
                    id: true,
                    name: true,
                    slug: true,
                    publish_status: true,
                    active: true,
                  },
                },
              },
            },
          },
        })
      : null;

  if (mcq) {
    const [assessmentsUsedCount, userHistoryCount, auditRows] =
      await Promise.all([
        db.assessmentQuestion.count({ where: { libraryQuestionId: id } }),
        db.userQuestionHistory.count({ where: { questionId: id } }),
        can(admin.role, "view_audit")
          ? db.admin_audit_log.findMany({
              where: { entity_type: "QUESTION", entity_id: id },
              orderBy: { created_at: "desc" },
              take: 20,
            })
          : Promise.resolve([]),
      ]);

    const labels = await resolveAdminLabels(
      [
        mcq.created_by,
        mcq.updated_by,
        ...auditRows.map((a) => a.admin_user_id),
      ],
      db
    );

    const origin = parseOrigin(mcq.origin);

    const detail: AdminQuestionDetailDTO = {
      id: mcq.id,
      kind: "MCQ",
      difficulty: parseDifficulty(mcq.difficulty),
      publishStatus: parseStatus(mcq.publish_status),
      active: mcq.active,
      origin,
      originLabel: formatOriginLabel(origin),
      createdBy: mcq.created_by,
      createdByLabel: labelForUser(mcq.created_by, labels),
      updatedBy: mcq.updated_by,
      updatedByLabel: labelForUser(mcq.updated_by, labels),
      updatedAt: mcq.updated_at ? mcq.updated_at.toISOString() : null,
      publishedAt: mcq.published_at ? mcq.published_at.toISOString() : null,
      archivedAt: mcq.archived_at ? mcq.archived_at.toISOString() : null,
      skills: mcq.questionSkills.map((qs) => ({
        id: qs.skill.id,
        name: qs.skill.name,
        slug: qs.skill.slug,
        publishStatus: parseStatus(qs.skill.publish_status),
        active: qs.skill.active,
      })),
      areas: mcq.question_areas.map((qa) => ({
        id: qa.areas_of_interest.id,
        name: qa.areas_of_interest.name,
        slug: qa.areas_of_interest.slug,
        publishStatus: parseStatus(qa.areas_of_interest.publish_status),
        active: qa.areas_of_interest.active,
      })),
      jobTitles: mcq.question_job_titles.map((qjt) => ({
        id: qjt.job_titles.id,
        name: qjt.job_titles.name,
        slug: qjt.job_titles.slug,
        publishStatus: parseStatus(qjt.job_titles.publish_status),
        active: qjt.job_titles.active,
      })),
      questionText: mcq.questionText,
      explanation: mcq.explanation,
      options: mcq.questionOptions.map((o) => ({
        id: o.id,
        optionKey: o.optionKey as AdminMcqOptionDTO["optionKey"],
        text: o.text,
        isCorrect: o.isCorrect,
        displayOrder: o.displayOrder,
      })),
      assessmentsUsedCount,
      userHistoryCount,
    };

    const auditEntries: AdminQuestionAuditEntryDTO[] = auditRows.map((a) => ({
      id: a.id,
      adminUserId: a.admin_user_id,
      adminLabel: labelForUser(a.admin_user_id, labels),
      action: a.action,
      entityType: a.entity_type,
      entityId: a.entity_id,
      before: a.before,
      after: a.after,
      createdAt: a.created_at.toISOString(),
    }));

    return { detail, auditEntries };
  }

  mcq = null;
  const cq =
    !kindHint || kindHint === "CODING"
      ? await db.codingQuestion.findUnique({
          where: { id },
          include: {
            testCases: { orderBy: { displayOrder: "asc" } },
            codingQuestionSkills: {
              include: {
                skill: {
                  select: {
                    id: true,
                    name: true,
                    slug: true,
                    publish_status: true,
                    active: true,
                  },
                },
              },
            },
            coding_question_job_titles: {
              include: {
                job_titles: {
                  select: {
                    id: true,
                    name: true,
                    slug: true,
                    publish_status: true,
                    active: true,
                  },
                },
              },
            },
          },
        })
      : null;

  if (!cq) {
    throw new AdminApiError("Question not found", 404);
  }

  const [assessmentsUsedCount, auditRows] = await Promise.all([
    db.assessmentQuestion.count({ where: { codingQuestionId: id } }),
    can(admin.role, "view_audit")
      ? db.admin_audit_log.findMany({
          where: { entity_type: "CODING_QUESTION", entity_id: id },
          orderBy: { created_at: "desc" },
          take: 20,
        })
      : Promise.resolve([]),
  ]);

  const labels = await resolveAdminLabels(
    [
      cq.created_by,
      cq.updated_by,
      cq.reference_verified_by,
      ...auditRows.map((a) => a.admin_user_id),
    ],
    db
  );

  const testCases: AdminCodingTestCaseDTO[] = cq.testCases.map((tc) => ({
    id: tc.id,
    name: tc.name,
    input: tc.input,
    expectedOutput: tc.expectedOutput,
    visibility: tc.visibility === "HIDDEN" ? "HIDDEN" : "PUBLIC",
    displayOrder: tc.displayOrder,
  }));

  const language = parseLanguage(cq.language);
  const verificationState = computeVerificationState({
    language,
    functionName: cq.functionName,
    referenceSolution: cq.reference_solution,
    referenceVerifiedHash: cq.reference_verified_hash,
    testCases,
  });

  const origin = parseOrigin(cq.origin);

  const detail: AdminQuestionDetailDTO = {
    id: cq.id,
    kind: "CODING",
    difficulty: parseDifficulty(cq.difficulty),
    publishStatus: parseStatus(cq.publish_status),
    active: cq.active,
    origin,
    originLabel: formatOriginLabel(origin),
    createdBy: cq.created_by,
    createdByLabel: labelForUser(cq.created_by, labels),
    updatedBy: cq.updated_by,
    updatedByLabel: labelForUser(cq.updated_by, labels),
    updatedAt: cq.updated_at ? cq.updated_at.toISOString() : null,
    publishedAt: cq.published_at ? cq.published_at.toISOString() : null,
    archivedAt: cq.archived_at ? cq.archived_at.toISOString() : null,
    skills: cq.codingQuestionSkills.map((cqs) => ({
      id: cqs.skill.id,
      name: cqs.skill.name,
      slug: cqs.skill.slug,
      publishStatus: parseStatus(cqs.skill.publish_status),
      active: cqs.skill.active,
    })),
    areas: [],
    jobTitles: cq.coding_question_job_titles.map((cjt) => ({
      id: cjt.job_titles.id,
      name: cjt.job_titles.name,
      slug: cjt.job_titles.slug,
      publishStatus: parseStatus(cjt.job_titles.publish_status),
      active: cjt.job_titles.active,
    })),
    title: cq.title,
    problemStatement: cq.problemStatement,
    language,
    functionName: cq.functionName,
    starterCode: cq.starterCode,
    constraints: cq.constraints,
    testCases,
    referenceSolution: cq.reference_solution,
    referenceVerifiedHash: cq.reference_verified_hash,
    referenceVerifiedAt: cq.reference_verified_at
      ? cq.reference_verified_at.toISOString()
      : null,
    referenceVerifiedByLabel: cq.reference_verified_by
      ? labelForUser(cq.reference_verified_by, labels)
      : null,
    verificationState,
    assessmentsUsedCount,
    userHistoryCount: 0,
  };

  const auditEntries: AdminQuestionAuditEntryDTO[] = auditRows.map((a) => ({
    id: a.id,
    adminUserId: a.admin_user_id,
    adminLabel: labelForUser(a.admin_user_id, labels),
    action: a.action,
    entityType: a.entity_type,
    entityId: a.entity_id,
    before: a.before,
    after: a.after,
    createdAt: a.created_at.toISOString(),
  }));

  return { detail, auditEntries };
}

export async function getQuestionReadiness(
  admin: AdminUser,
  id: string,
  kindHint?: QuestionKind,
  db: AnyDb = prisma
): Promise<AdminQuestionReadinessDTO> {
  assertCan(can(admin.role, "view"));

  const { detail } = await getQuestionDetail(admin, id, kindHint, db);
  const issues: AdminQuestionReadinessIssueDTO[] = [];

  if (!detail.active) {
    issues.push({
      code: "ARCHIVED",
      severity: "BLOCKER",
      message: "Archived questions must be restored to Draft before going Live.",
    });
  }

  const skillIds = detail.skills.map((s) => s.id);
  const liveSkills = detail.skills.filter(
    (s) => s.publishStatus === "LIVE" && s.active
  );

  if (detail.skills.length === 0) {
    issues.push({
      code: "NO_SKILLS",
      severity: "BLOCKER",
      message: "Attach at least one skill before going Live.",
    });
  } else if (liveSkills.length === 0) {
    issues.push({
      code: "NO_LIVE_SKILL",
      severity: "WARNING",
      message:
        "All attached skills are Draft or archived. Candidates will not receive this question until at least one attached skill is Live.",
    });
  }

  if (detail.kind === "MCQ") {
    const options = detail.options ?? [];
    const correctCount = options.filter((o) => o.isCorrect).length;
    if (options.length !== 4 || correctCount !== 1) {
      issues.push({
        code: "INVALID_OPTIONS",
        severity: "BLOCKER",
        message: "MCQ must have exactly 4 options and exactly 1 correct option.",
      });
    }

    if (options.some((o) => isTrapOptionText(o.text))) {
      issues.push({
        code: "TRAP_OPTION",
        severity: "WARNING",
        message:
          'One or more options use "All of the above" or "None of the above". Candidates see options shuffled, so positional phrasing can confuse them.',
      });
    }

    if (hasCaseOnlyOptionDuplicates(options)) {
      issues.push({
        code: "CASE_ONLY_OPTION_DUPLICATE",
        severity: "WARNING",
        message:
          "Two or more options differ only by letter case. Make sure that distinction is intentional.",
      });
    }

    const norm = normalizeQuestionForDupCheck(detail.questionText ?? "");
    const exactDup = await findExactDuplicateMcq(norm, detail.id, db);
    if (exactDup && exactDup.publishStatus === "LIVE" && exactDup.active) {
      issues.push({
        code: "EXACT_LIVE_DUPLICATE",
        severity: "BLOCKER",
        message: `Exact duplicate of Live question ${exactDup.id}.`,
      });
    }

    if (detail.areas.length === 0 && detail.jobTitles.length === 0) {
      issues.push({
        code: "NO_AREA_OR_JOB_TITLE",
        severity: "WARNING",
        message:
          "No area or job title link. It can still be selected via skills, but will not appear in area-specific general pools.",
      });
    }

    if (!detail.explanation?.trim()) {
      issues.push({
        code: "MISSING_EXPLANATION",
        severity: "WARNING",
        message: "No explanation provided for post-assessment review.",
      });
    }

    if (detail.origin === "AI" && detail.publishStatus === "DRAFT") {
      issues.push({
        code: "AI_REVIEW_REQUIRED",
        severity: "WARNING",
        message:
          "AI-assisted question: confirm you have reviewed the wording and answer key before publishing.",
      });
    }

    const near = await findNearDuplicatesBySkill({
      kind: "MCQ",
      text: detail.questionText ?? "",
      skillIds,
      excludeId: detail.id,
      db,
    });
    if (near.matches.length > 0) {
      issues.push({
        code: "NEAR_DUPLICATE",
        severity: "WARNING",
        message: `Found ${near.matches.length} similar question(s) sharing a skill (up to ${Math.round(
          near.matches[0].similarity * 100
        )}% match).`,
      });
    }

    return {
      canPublish: !issues.some((i) => i.severity === "BLOCKER"),
      issues,
      nearDuplicateMatches: near.matches,
      nearDuplicateCapped: near.capped,
    };
  }

  // CODING
  const testCases = detail.testCases ?? [];
  const pubCount = testCases.filter((t) => t.visibility === "PUBLIC").length;
  const hidCount = testCases.filter((t) => t.visibility === "HIDDEN").length;
  if (pubCount < 2 || hidCount < 2) {
    issues.push({
      code: "INSUFFICIENT_TEST_CASES",
      severity: "BLOCKER",
      message: "Coding questions require at least 2 PUBLIC and 2 HIDDEN test cases.",
    });
  }

  if (detail.verificationState !== "VERIFIED") {
    issues.push({
      code: "NOT_VERIFIED",
      severity: "BLOCKER",
      message:
        detail.verificationState === "NEEDS_REVERIFICATION"
          ? "Language, function name, solution, or test cases changed since last verification. Verify the reference solution before going Live."
          : "Reference solution must be verified against all test cases before going Live.",
    });
  }

  if (detail.jobTitles.length === 0) {
    issues.push({
      code: "NO_JOB_TITLE_LINK",
      severity: "WARNING",
      message:
        "No job title link. It can still be selected through coding skills.",
    });
  }

  const near = await findNearDuplicatesBySkill({
    kind: "CODING",
    text: detail.title ?? "",
    skillIds,
    excludeId: detail.id,
    db,
  });

  if (near.matches.length > 0) {
    issues.push({
      code: "NEAR_DUPLICATE",
      severity: "WARNING",
      message: `Found ${near.matches.length} similar coding problem(s) sharing a skill.`,
    });
  }

  return {
    canPublish: !issues.some((i) => i.severity === "BLOCKER"),
    issues,
    nearDuplicateMatches: near.matches,
    nearDuplicateCapped: near.capped,
  };
}

export async function getQuestionImpact(
  admin: AdminUser,
  id: string,
  kindHint?: QuestionKind,
  db: AnyDb = prisma
): Promise<AdminQuestionImpactDTO> {
  assertCan(can(admin.role, "view"));

  const { detail } = await getQuestionDetail(admin, id, kindHint, db);
  const isCurrentlyEligible =
    detail.publishStatus === "LIVE" &&
    detail.active &&
    detail.skills.some((s) => s.publishStatus === "LIVE" && s.active);

  const areaIds = detail.areas.map((a) => a.id);
  const skillIds = detail.skills.map((s) => s.id);

  // Constant-query-count grouped pool queries
  const [areaPoolRows, skillPoolRows] = await Promise.all([
    detail.kind === "MCQ" && areaIds.length > 0
      ? db.$queryRaw<
          Array<{
            area_id: string;
            area_name: string;
            difficulty: string;
            eligible_count: bigint;
          }>
        >(Prisma.sql`
          SELECT
            qa.area_of_interest_id AS area_id,
            a.name AS area_name,
            q.difficulty,
            COUNT(DISTINCT q.id) AS eligible_count
          FROM question_areas qa
          JOIN areas_of_interest a ON a.id = qa.area_of_interest_id
          JOIN questions q ON q.id = qa.question_id
          WHERE qa.area_of_interest_id = ANY(${areaIds})
            AND q.publish_status = 'LIVE'
            AND q.active = true
            AND EXISTS (
              SELECT 1 FROM question_skills qs
              JOIN skills s ON s.id = qs.skill_id
              WHERE qs.question_id = q.id
                AND s.publish_status = 'LIVE'
                AND s.active = true
            )
          GROUP BY qa.area_of_interest_id, a.name, q.difficulty
        `)
      : Promise.resolve([]),
    skillIds.length > 0
      ? detail.kind === "MCQ"
        ? db.$queryRaw<
            Array<{ skill_id: string; skill_name: string; live_count: bigint }>
          >(Prisma.sql`
            SELECT
              qs.skill_id,
              s.name AS skill_name,
              COUNT(DISTINCT q.id) AS live_count
            FROM question_skills qs
            JOIN skills s ON s.id = qs.skill_id
            JOIN questions q ON q.id = qs.question_id
            WHERE qs.skill_id = ANY(${skillIds})
              AND q.publish_status = 'LIVE'
              AND q.active = true
            GROUP BY qs.skill_id, s.name
          `)
        : db.$queryRaw<
            Array<{ skill_id: string; skill_name: string; live_count: bigint }>
          >(Prisma.sql`
            SELECT
              cqs.skill_id,
              s.name AS skill_name,
              COUNT(DISTINCT cq.id) AS live_count
            FROM coding_question_skills cqs
            JOIN skills s ON s.id = cqs.skill_id
            JOIN coding_questions cq ON cq.id = cqs.coding_question_id
            WHERE cqs.skill_id = ANY(${skillIds})
              AND cq.publish_status = 'LIVE'
              AND cq.active = true
            GROUP BY cqs.skill_id, s.name
          `)
      : Promise.resolve([]),
  ]);

  const areaCountMap = new Map<string, number>();
  for (const row of areaPoolRows) {
    areaCountMap.set(
      `${row.area_id}:${row.difficulty}`,
      Number(row.eligible_count)
    );
  }

  const areaPoolImpact = detail.areas.map((area) => {
    const before = areaCountMap.get(`${area.id}:${detail.difficulty}`) ?? 0;
    const after = isCurrentlyEligible ? Math.max(0, before - 1) : before;
    return {
      areaId: area.id,
      areaName: area.name,
      difficulty: detail.difficulty,
      before,
      after,
    };
  });

  const skillCountMap = new Map(
    skillPoolRows.map((r) => [r.skill_id, Number(r.live_count)])
  );

  const isLiveQuestion = detail.publishStatus === "LIVE" && detail.active;
  const skillPoolImpact = detail.skills.map((skill) => {
    const before = skillCountMap.get(skill.id) ?? 0;
    const after = isLiveQuestion ? Math.max(0, before - 1) : before;
    return {
      skillId: skill.id,
      skillName: skill.name,
      before,
      after,
    };
  });

  return {
    assessmentsCount: detail.assessmentsUsedCount,
    userHistoryCount: detail.userHistoryCount,
    areaPoolImpact,
    skillPoolImpact,
    itemLabel:
      detail.kind === "MCQ"
        ? (detail.questionText ?? detail.id).slice(0, 80)
        : (detail.title ?? detail.id),
  };
}

export async function createMcqQuestion(
  admin: AdminUser,
  rawInput: unknown,
  origin: "MANUAL" | "AI" = "MANUAL",
  db: AnyDb = prisma
): Promise<AdminQuestionDetailDTO> {
  assertCan(can(admin.role, "create"));

  const parsed = CreateMcqQuestionSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AdminApiError(
      parsed.error.errors[0]?.message || "Invalid MCQ question input",
      400
    );
  }
  const input = parsed.data;
  const normText = normalizeQuestionForDupCheck(input.questionText);

  const exactDup = await findExactDuplicateMcq(normText, undefined, db);
  if (exactDup) {
    throw new AdminApiError(
      !exactDup.active
        ? `An archived question with this exact text already exists (${exactDup.id}). Consider restoring it instead.`
        : `A question with this exact text already exists (${exactDup.id}).`,
      409
    );
  }

  await validateLinksForWrite({
    skillIds: input.skillIds,
    areaIds: input.areaIds,
    jobTitleIds: input.jobTitleIds,
    db,
  });

  const questionId = `q-${randomUUID().slice(0, 12)}`;
  const now = new Date();

  const { committed } = await runInTx(db, async (tx) => {
    await tx.question.create({
      data: {
        id: questionId,
        questionText: input.questionText,
        difficulty: input.difficulty,
        source: "LIBRARY",
        explanation: input.explanation ?? null,
        active: true,
        publish_status: "DRAFT",
        origin,
        created_by: admin.userId,
        updated_by: admin.userId,
        updated_at: now,
        // Never write legacy columns areaOfInterestId or jobTitleId
      },
    });

    await tx.questionOption.createMany({
      data: input.options.map((opt, idx) => ({
        id: `${questionId}-opt-${opt.optionKey.toLowerCase()}`,
        questionId,
        optionKey: opt.optionKey,
        text: opt.text,
        isCorrect: opt.isCorrect,
        displayOrder: idx,
      })),
    });

    await tx.questionSkill.createMany({
      data: input.skillIds.map((skillId) => ({
        id: `qs-${randomUUID().slice(0, 12)}`,
        questionId,
        skillId,
      })),
      skipDuplicates: true,
    });

    if (input.areaIds.length > 0) {
      await tx.question_areas.createMany({
        data: input.areaIds.map((areaId) => ({
          question_id: questionId,
          area_of_interest_id: areaId,
        })),
        skipDuplicates: true,
      });
    }

    if (input.jobTitleIds.length > 0) {
      await tx.question_job_titles.createMany({
        data: input.jobTitleIds.map((jobTitleId) => ({
          question_id: questionId,
          job_title_id: jobTitleId,
        })),
        skipDuplicates: true,
      });
    }

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "CREATE",
      entityType: "QUESTION",
      entityId: questionId,
      before: null,
      after: {
        id: questionId,
        questionText: input.questionText,
        difficulty: input.difficulty,
        origin,
        publishStatus: "DRAFT",
        skillIds: input.skillIds,
        areaIds: input.areaIds,
        jobTitleIds: input.jobTitleIds,
      },
    });
  });

  if (committed) {
    revalidateCatalog();
  }

  const { detail } = await getQuestionDetail(admin, questionId, "MCQ", db);
  return detail;
}

export async function updateMcqQuestion(
  admin: AdminUser,
  id: string,
  rawInput: unknown,
  db: AnyDb = prisma
): Promise<AdminQuestionDetailDTO> {
  const existing = await db.question.findUnique({
    where: { id },
    include: {
      questionOptions: { orderBy: { displayOrder: "asc" } },
      questionSkills: { select: { skillId: true } },
      question_areas: { select: { area_of_interest_id: true } },
      question_job_titles: { select: { job_title_id: true } },
    },
  });
  if (!existing) {
    throw new AdminApiError("Question not found", 404);
  }

  if (existing.publish_status === "LIVE" || !existing.active) {
    assertCan(can(admin.role, "edit_any"));
  } else if (existing.created_by === admin.userId) {
    assertCan(can(admin.role, "edit_own_draft"));
  } else {
    assertCan(can(admin.role, "edit_any"));
  }

  const parsed = UpdateMcqQuestionSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AdminApiError(
      parsed.error.errors[0]?.message || "Invalid MCQ update input",
      400
    );
  }
  const input = parsed.data;

  assertExpectedUpdatedAt(existing.updated_at, input.expectedUpdatedAt, {
    id: existing.id,
    updatedAt: existing.updated_at?.toISOString() ?? null,
  });

  if (input.questionText !== undefined) {
    const norm = normalizeQuestionForDupCheck(input.questionText);
    const exactDup = await findExactDuplicateMcq(norm, id, db);
    if (exactDup) {
      throw new AdminApiError(
        !exactDup.active
          ? `An archived question with this exact text already exists (${exactDup.id}). Consider restoring it instead.`
          : `A question with this exact text already exists (${exactDup.id}).`,
        409
      );
    }
  }

  await validateLinksForWrite({
    skillIds:
      input.skillIds ?? existing.questionSkills.map((s) => s.skillId),
    areaIds:
      input.areaIds ?? existing.question_areas.map((a) => a.area_of_interest_id),
    jobTitleIds:
      input.jobTitleIds ??
      existing.question_job_titles.map((j) => j.job_title_id),
    existingSkillIds: new Set(existing.questionSkills.map((s) => s.skillId)),
    existingAreaIds: new Set(
      existing.question_areas.map((a) => a.area_of_interest_id)
    ),
    existingJobTitleIds: new Set(
      existing.question_job_titles.map((j) => j.job_title_id)
    ),
    db,
  });

  const now = new Date();

  const { committed } = await runInTx(db, async (tx) => {
    await tx.question.update({
      where: { id },
      data: {
        ...(input.questionText !== undefined
          ? { questionText: input.questionText }
          : {}),
        ...(input.difficulty !== undefined
          ? { difficulty: input.difficulty }
          : {}),
        ...(input.explanation !== undefined
          ? { explanation: input.explanation }
          : {}),
        updated_by: admin.userId,
        updated_at: now,
      },
    });

    if (input.options !== undefined) {
      await tx.questionOption.deleteMany({ where: { questionId: id } });
      await tx.questionOption.createMany({
        data: input.options.map((opt, idx) => ({
          id: `${id}-opt-${opt.optionKey.toLowerCase()}`,
          questionId: id,
          optionKey: opt.optionKey,
          text: opt.text,
          isCorrect: opt.isCorrect,
          displayOrder: idx,
        })),
      });
    }

    if (input.skillIds !== undefined) {
      await tx.questionSkill.deleteMany({ where: { questionId: id } });
      await tx.questionSkill.createMany({
        data: input.skillIds.map((skillId) => ({
          id: `qs-${randomUUID().slice(0, 12)}`,
          questionId: id,
          skillId,
        })),
        skipDuplicates: true,
      });
    }

    if (input.areaIds !== undefined) {
      await tx.question_areas.deleteMany({ where: { question_id: id } });
      if (input.areaIds.length > 0) {
        await tx.question_areas.createMany({
          data: input.areaIds.map((areaId) => ({
            question_id: id,
            area_of_interest_id: areaId,
          })),
          skipDuplicates: true,
        });
      }
    }

    if (input.jobTitleIds !== undefined) {
      await tx.question_job_titles.deleteMany({ where: { question_id: id } });
      if (input.jobTitleIds.length > 0) {
        await tx.question_job_titles.createMany({
          data: input.jobTitleIds.map((jobTitleId) => ({
            question_id: id,
            job_title_id: jobTitleId,
          })),
          skipDuplicates: true,
        });
      }
    }

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "UPDATE",
      entityType: "QUESTION",
      entityId: id,
      before: {
        questionText: existing.questionText,
        difficulty: existing.difficulty,
        explanation: existing.explanation,
        skillIds: existing.questionSkills.map((s) => s.skillId),
        areaIds: existing.question_areas.map((a) => a.area_of_interest_id),
        jobTitleIds: existing.question_job_titles.map((j) => j.job_title_id),
      },
      after: {
        questionText: input.questionText ?? existing.questionText,
        difficulty: input.difficulty ?? existing.difficulty,
        explanation:
          input.explanation !== undefined
            ? input.explanation
            : existing.explanation,
        skillIds:
          input.skillIds ?? existing.questionSkills.map((s) => s.skillId),
        areaIds:
          input.areaIds ??
          existing.question_areas.map((a) => a.area_of_interest_id),
        jobTitleIds:
          input.jobTitleIds ??
          existing.question_job_titles.map((j) => j.job_title_id),
      },
    });
  });

  if (committed && existing.publish_status === "LIVE") {
    revalidateCatalog();
  }

  const { detail } = await getQuestionDetail(admin, id, "MCQ", db);
  return detail;
}

export async function createCodingQuestion(
  admin: AdminUser,
  rawInput: unknown,
  db: AnyDb = prisma
): Promise<AdminQuestionDetailDTO> {
  assertCan(can(admin.role, "create"));

  const parsed = CreateCodingQuestionSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AdminApiError(
      parsed.error.errors[0]?.message || "Invalid coding question input",
      400
    );
  }
  const input = parsed.data;
  const normTitle = normalizeQuestionForDupCheck(input.title);

  const exactDup = await findExactDuplicateCoding(normTitle, undefined, db);
  if (exactDup) {
    throw new AdminApiError(
      !exactDup.active
        ? `An archived coding question with this exact title already exists (${exactDup.id}). Consider restoring it instead.`
        : `A coding question with this exact title already exists (${exactDup.id}).`,
      409
    );
  }

  await validateLinksForWrite({
    skillIds: input.skillIds,
    jobTitleIds: input.jobTitleIds,
    db,
  });

  const cqId = `cq-${randomUUID().slice(0, 12)}`;
  const now = new Date();

  const { committed } = await runInTx(db, async (tx) => {
    await tx.codingQuestion.create({
      data: {
        id: cqId,
        title: input.title,
        problemStatement: input.problemStatement,
        difficulty: input.difficulty,
        language: input.language,
        functionName: input.functionName,
        starterCode: input.starterCode ?? null,
        constraints: input.constraints ?? null,
        source: "LIBRARY",
        active: true,
        publish_status: "DRAFT",
        origin: "MANUAL",
        reference_solution: input.referenceSolution ?? null,
        created_by: admin.userId,
        updated_by: admin.userId,
        updated_at: now,
      },
    });

    await tx.codingTestCase.createMany({
      data: input.testCases.map((tc, idx) => ({
        id: `${cqId}-tc-${idx + 1}`,
        codingQuestionId: cqId,
        name: tc.name ?? null,
        input: tc.input,
        expectedOutput: tc.expectedOutput,
        visibility: tc.visibility,
        displayOrder: idx,
      })),
    });

    await tx.codingQuestionSkill.createMany({
      data: input.skillIds.map((skillId) => ({
        id: `cqs-${randomUUID().slice(0, 12)}`,
        codingQuestionId: cqId,
        skillId,
      })),
      skipDuplicates: true,
    });

    if (input.jobTitleIds.length > 0) {
      await tx.coding_question_job_titles.createMany({
        data: input.jobTitleIds.map((jobTitleId) => ({
          coding_question_id: cqId,
          job_title_id: jobTitleId,
        })),
        skipDuplicates: true,
      });
    }

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "CREATE",
      entityType: "CODING_QUESTION",
      entityId: cqId,
      before: null,
      after: {
        id: cqId,
        title: input.title,
        difficulty: input.difficulty,
        language: input.language,
        functionName: input.functionName,
        publishStatus: "DRAFT",
        skillIds: input.skillIds,
        jobTitleIds: input.jobTitleIds,
      },
    });
  });

  if (committed) {
    revalidateCatalog();
  }

  const { detail } = await getQuestionDetail(admin, cqId, "CODING", db);
  return detail;
}

async function runCodingVerificationWithRunner(params: {
  adminUserId: string;
  language: CodingLanguage;
  functionName: string;
  referenceSolution: string;
  testCases: Array<{
    name?: string | null;
    input: string;
    expectedOutput: string;
    visibility: "PUBLIC" | "HIDDEN";
    displayOrder: number;
  }>;
  db: AnyDb;
}): Promise<AdminCodingVerifyResultDTO & { newHash: string | null }> {
  const rl = await checkAdminCodeRunRateLimits(params.adminUserId);
  if (!rl.allowed) {
    throw new AdminApiError(rl.reason || "Code runner rate limit exceeded.", 429);
  }

  const reservation = await reserveAdminCodeRun(1, params.db);

  const ordered = [...params.testCases].sort(
    (a, b) => a.displayOrder - b.displayOrder
  );

  try {
    const execResult = await adminExecuteCoding({
      language: params.language,
      code: params.referenceSolution,
      functionName: params.functionName,
      tests: ordered.map((tc) => ({
        name: tc.name ?? undefined,
        input: JSON.parse(tc.input),
        expectedOutput: JSON.parse(tc.expectedOutput),
      })),
    });

    await reconcileAdminCodeRun(reservation.dateUtc, 1, 1, params.db);
    const budget = await getAdminCodeRunBudgetStatus(params.db);

    const total = execResult.results.length;
    const passed = execResult.results.filter((r) => r.passed).length;
    const failed = total - passed;

    const allPassed = !execResult.timedOut && total > 0 && passed === total;

    const newHash = allPassed
      ? computeCodingVerificationHash({
          language: params.language,
          functionName: params.functionName,
          referenceSolution: params.referenceSolution,
          testCases: ordered,
        })
      : null;

    return {
      verified: allPassed,
      passed,
      total,
      failed,
      timedOut: execResult.timedOut,
      runnerUnavailable: false,
      message: allPassed
        ? `All ${total} test cases passed.`
        : execResult.timedOut
          ? "Execution timed out."
          : `${passed} of ${total} test cases passed.`,
      results: execResult.results.map((r, i) => ({
        name: ordered[i]?.name ?? `Test ${i + 1}`,
        passed: r.passed,
        actual: r.actual,
        expected: r.expected,
        error: r.error ?? null,
      })),
      verificationState: allPassed ? "VERIFIED" : "NOT_VERIFIED",
      referenceVerifiedHash: newHash,
      referenceVerifiedAt: allPassed ? new Date().toISOString() : null,
      codeRunBudget: budget,
      newHash,
    };
  } catch (err) {
    const actualMade =
      err instanceof AdminAiCallError ? (err.llmRequestsMade ?? 0) : 0;
    await reconcileAdminCodeRun(reservation.dateUtc, 1, actualMade, params.db);
    const budget = await getAdminCodeRunBudgetStatus(params.db);

    return {
      verified: false,
      passed: 0,
      total: ordered.length,
      failed: ordered.length,
      timedOut: false,
      runnerUnavailable: true,
      message:
        "Code runner is currently unavailable. No changes were marked verified.",
      results: [],
      verificationState: "NOT_VERIFIED",
      referenceVerifiedHash: null,
      referenceVerifiedAt: null,
      codeRunBudget: budget,
      newHash: null,
    };
  }
}

export async function updateCodingQuestion(
  admin: AdminUser,
  id: string,
  rawInput: unknown,
  db: AnyDb = prisma
): Promise<AdminQuestionDetailDTO> {
  const existing = await db.codingQuestion.findUnique({
    where: { id },
    include: {
      testCases: { orderBy: { displayOrder: "asc" } },
      codingQuestionSkills: { select: { skillId: true } },
      coding_question_job_titles: { select: { job_title_id: true } },
    },
  });
  if (!existing) {
    throw new AdminApiError("Coding question not found", 404);
  }

  if (existing.publish_status === "LIVE" || !existing.active) {
    assertCan(can(admin.role, "edit_any"));
  } else if (existing.created_by === admin.userId) {
    assertCan(can(admin.role, "edit_own_draft"));
  } else {
    assertCan(can(admin.role, "edit_any"));
  }

  const parsed = UpdateCodingQuestionSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AdminApiError(
      parsed.error.errors[0]?.message || "Invalid coding question update input",
      400
    );
  }
  const input = parsed.data;

  assertExpectedUpdatedAt(existing.updated_at, input.expectedUpdatedAt, {
    id: existing.id,
    updatedAt: existing.updated_at?.toISOString() ?? null,
  });

  if (input.title !== undefined) {
    const normTitle = normalizeQuestionForDupCheck(input.title);
    const exactDup = await findExactDuplicateCoding(normTitle, id, db);
    if (exactDup) {
      throw new AdminApiError(
        !exactDup.active
          ? `An archived coding question with this exact title already exists (${exactDup.id}). Consider restoring it instead.`
          : `A coding question with this exact title already exists (${exactDup.id}).`,
        409
      );
    }
  }

  await validateLinksForWrite({
    skillIds:
      input.skillIds ?? existing.codingQuestionSkills.map((s) => s.skillId),
    jobTitleIds:
      input.jobTitleIds ??
      existing.coding_question_job_titles.map((j) => j.job_title_id),
    existingSkillIds: new Set(
      existing.codingQuestionSkills.map((s) => s.skillId)
    ),
    existingJobTitleIds: new Set(
      existing.coding_question_job_titles.map((j) => j.job_title_id)
    ),
    db,
  });

  const nextLanguage = parseLanguage(input.language ?? existing.language);
  const nextFunctionName = input.functionName ?? existing.functionName;
  const nextSolution =
    input.referenceSolution !== undefined
      ? input.referenceSolution
      : existing.reference_solution;
  const nextTestCases = input.testCases
    ? input.testCases.map((tc, idx) => ({
        name: tc.name ?? null,
        input: tc.input,
        expectedOutput: tc.expectedOutput,
        visibility: tc.visibility,
        displayOrder: idx,
      }))
    : existing.testCases.map((tc) => ({
        name: tc.name,
        input: tc.input,
        expectedOutput: tc.expectedOutput,
        visibility: (tc.visibility === "HIDDEN" ? "HIDDEN" : "PUBLIC") as
          | "PUBLIC"
          | "HIDDEN",
        displayOrder: tc.displayOrder,
      }));

  const prevHashInput = {
    language: parseLanguage(existing.language),
    functionName: existing.functionName,
    referenceSolution: existing.reference_solution ?? "",
    testCases: existing.testCases.map((tc) => ({
      name: tc.name,
      input: tc.input,
      expectedOutput: tc.expectedOutput,
      visibility: (tc.visibility === "HIDDEN" ? "HIDDEN" : "PUBLIC") as
        | "PUBLIC"
        | "HIDDEN",
      displayOrder: tc.displayOrder,
    })),
  };

  const codeOrTestsChanged =
    nextLanguage !== prevHashInput.language ||
    nextFunctionName !== prevHashInput.functionName ||
    (nextSolution ?? "") !== prevHashInput.referenceSolution ||
    JSON.stringify(nextTestCases) !== JSON.stringify(prevHashInput.testCases);

  let verifiedHashToWrite: string | null | undefined = undefined;
  let verifiedAtToWrite: Date | null | undefined = undefined;
  let verifiedByToWrite: string | null | undefined = undefined;

  if (existing.publish_status === "LIVE" && codeOrTestsChanged) {
    if (!nextSolution) {
      throw new AdminApiError(
        "Changing language, function name, test cases, or solution on a Live coding question requires a verified reference solution.",
        400
      );
    }
    const verification = await runCodingVerificationWithRunner({
      adminUserId: admin.userId,
      language: nextLanguage,
      functionName: nextFunctionName,
      referenceSolution: nextSolution,
      testCases: nextTestCases,
      db,
    });
    if (!verification.verified || !verification.newHash) {
      throw new AdminApiError(
        verification.runnerUnavailable
          ? verification.message
          : `Cannot save changes to Live coding question: ${verification.message}`,
        verification.runnerUnavailable ? 503 : 400
      );
    }
    verifiedHashToWrite = verification.newHash;
    verifiedAtToWrite = new Date();
    verifiedByToWrite = admin.userId;
  }

  const now = new Date();

  const { committed } = await runInTx(db, async (tx) => {
    await tx.codingQuestion.update({
      where: { id },
      data: {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.problemStatement !== undefined
          ? { problemStatement: input.problemStatement }
          : {}),
        ...(input.difficulty !== undefined
          ? { difficulty: input.difficulty }
          : {}),
        ...(input.language !== undefined ? { language: input.language } : {}),
        ...(input.functionName !== undefined
          ? { functionName: input.functionName }
          : {}),
        ...(input.starterCode !== undefined
          ? { starterCode: input.starterCode }
          : {}),
        ...(input.constraints !== undefined
          ? { constraints: input.constraints }
          : {}),
        ...(input.referenceSolution !== undefined
          ? { reference_solution: input.referenceSolution }
          : {}),
        ...(verifiedHashToWrite !== undefined
          ? {
              reference_verified_hash: verifiedHashToWrite,
              reference_verified_at: verifiedAtToWrite,
              reference_verified_by: verifiedByToWrite,
            }
          : {}),
        updated_by: admin.userId,
        updated_at: now,
      },
    });

    if (input.testCases !== undefined) {
      await tx.codingTestCase.deleteMany({ where: { codingQuestionId: id } });
      await tx.codingTestCase.createMany({
        data: input.testCases.map((tc, idx) => ({
          id: `${id}-tc-${idx + 1}`,
          codingQuestionId: id,
          name: tc.name ?? null,
          input: tc.input,
          expectedOutput: tc.expectedOutput,
          visibility: tc.visibility,
          displayOrder: idx,
        })),
      });
    }

    if (input.skillIds !== undefined) {
      await tx.codingQuestionSkill.deleteMany({
        where: { codingQuestionId: id },
      });
      await tx.codingQuestionSkill.createMany({
        data: input.skillIds.map((skillId) => ({
          id: `cqs-${randomUUID().slice(0, 12)}`,
          codingQuestionId: id,
          skillId,
        })),
        skipDuplicates: true,
      });
    }

    if (input.jobTitleIds !== undefined) {
      await tx.coding_question_job_titles.deleteMany({
        where: { coding_question_id: id },
      });
      if (input.jobTitleIds.length > 0) {
        await tx.coding_question_job_titles.createMany({
          data: input.jobTitleIds.map((jobTitleId) => ({
            coding_question_id: id,
            job_title_id: jobTitleId,
          })),
          skipDuplicates: true,
        });
      }
    }

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "UPDATE",
      entityType: "CODING_QUESTION",
      entityId: id,
      before: {
        title: existing.title,
        difficulty: existing.difficulty,
        language: existing.language,
        functionName: existing.functionName,
        skillIds: existing.codingQuestionSkills.map((s) => s.skillId),
        jobTitleIds: existing.coding_question_job_titles.map(
          (j) => j.job_title_id
        ),
      },
      after: {
        title: input.title ?? existing.title,
        difficulty: input.difficulty ?? existing.difficulty,
        language: nextLanguage,
        functionName: nextFunctionName,
        skillIds:
          input.skillIds ??
          existing.codingQuestionSkills.map((s) => s.skillId),
        jobTitleIds:
          input.jobTitleIds ??
          existing.coding_question_job_titles.map((j) => j.job_title_id),
      },
    });
  });

  if (committed && existing.publish_status === "LIVE") {
    revalidateCatalog();
  }

  const { detail } = await getQuestionDetail(admin, id, "CODING", db);
  return detail;
}

export async function verifyCodingQuestion(
  admin: AdminUser,
  id: string,
  db: AnyDb = prisma
): Promise<AdminCodingVerifyResultDTO> {
  const cq = await db.codingQuestion.findUnique({
    where: { id },
    include: { testCases: { orderBy: { displayOrder: "asc" } } },
  });
  if (!cq) {
    throw new AdminApiError("Coding question not found", 404);
  }

  if (cq.publish_status === "LIVE" || !cq.active) {
    assertCan(can(admin.role, "edit_any"));
  } else if (cq.created_by === admin.userId) {
    assertCan(can(admin.role, "edit_own_draft"));
  } else {
    assertCan(can(admin.role, "edit_any"));
  }

  if (!cq.reference_solution?.trim()) {
    throw new AdminApiError(
      "Add a reference solution and save before verifying.",
      400
    );
  }
  if (cq.testCases.length === 0) {
    throw new AdminApiError("Add test cases before verifying.", 400);
  }

  const verification = await runCodingVerificationWithRunner({
    adminUserId: admin.userId,
    language: parseLanguage(cq.language),
    functionName: cq.functionName,
    referenceSolution: cq.reference_solution,
    testCases: cq.testCases.map((tc) => ({
      name: tc.name,
      input: tc.input,
      expectedOutput: tc.expectedOutput,
      visibility: tc.visibility === "HIDDEN" ? "HIDDEN" : "PUBLIC",
      displayOrder: tc.displayOrder,
    })),
    db,
  });

  if (verification.verified && verification.newHash) {
    const now = new Date();
    await runInTx(db, async (tx) => {
      await tx.codingQuestion.update({
        where: { id },
        data: {
          reference_verified_hash: verification.newHash,
          reference_verified_at: now,
          reference_verified_by: admin.userId,
          updated_by: admin.userId,
          updated_at: now,
        },
      });
      await writeAudit(tx, {
        adminUserId: admin.userId,
        action: "VERIFY",
        entityType: "CODING_QUESTION",
        entityId: id,
        before: { referenceVerifiedHash: cq.reference_verified_hash },
        after: {
          referenceVerifiedHash: verification.newHash,
          passed: verification.passed,
          total: verification.total,
        },
      });
    });
  }

  return verification;
}

export async function changeQuestionStatus(
  admin: AdminUser,
  id: string,
  params: {
    kind?: QuestionKind;
    action: "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE";
    expectedUpdatedAt: string | null;
    confirmReviewed?: boolean;
  },
  db: AnyDb = prisma
): Promise<AdminQuestionDetailDTO> {
  if (params.action === "PUBLISH") assertCan(can(admin.role, "publish"));
  if (params.action === "UNPUBLISH") assertCan(can(admin.role, "unpublish"));
  if (params.action === "ARCHIVE") assertCan(can(admin.role, "archive"));
  if (params.action === "RESTORE") assertCan(can(admin.role, "archive"));

  const { detail } = await getQuestionDetail(admin, id, params.kind, db);
  assertExpectedUpdatedAt(
    detail.updatedAt ? new Date(detail.updatedAt) : null,
    params.expectedUpdatedAt,
    { id: detail.id, updatedAt: detail.updatedAt }
  );

  if (params.action === "PUBLISH") {
    if (
      detail.kind === "MCQ" &&
      detail.origin === "AI" &&
      !params.confirmReviewed
    ) {
      throw new AdminApiError(
        "AI-assisted questions require explicit review confirmation before publishing.",
        400
      );
    }

    const readiness = await getQuestionReadiness(admin, id, detail.kind, db);
    if (!readiness.canPublish) {
      const firstBlocker = readiness.issues.find(
        (i) => i.severity === "BLOCKER"
      );
      throw new AdminApiError(
        firstBlocker?.message || "Question is not ready to go Live.",
        400
      );
    }
  }

  const now = new Date();
  const entityType = detail.kind === "MCQ" ? "QUESTION" : "CODING_QUESTION";

  const { committed } = await runInTx(db, async (tx) => {
    const updateData: Record<string, unknown> = {
      updated_by: admin.userId,
      updated_at: now,
    };

    if (params.action === "PUBLISH") {
      updateData.publish_status = "LIVE";
      updateData.active = true;
      updateData.archived_at = null;
      updateData.published_at = detail.publishedAt
        ? new Date(detail.publishedAt)
        : now;
      updateData.published_by = admin.userId;
    } else if (params.action === "UNPUBLISH") {
      updateData.publish_status = "DRAFT";
    } else if (params.action === "ARCHIVE") {
      updateData.active = false;
      updateData.archived_at = now;
    } else if (params.action === "RESTORE") {
      updateData.publish_status = "DRAFT";
      updateData.active = true;
      updateData.archived_at = null;
    }

    if (detail.kind === "MCQ") {
      await tx.question.update({ where: { id }, data: updateData });
    } else {
      await tx.codingQuestion.update({ where: { id }, data: updateData });
    }

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: params.action,
      entityType,
      entityId: id,
      before: {
        publishStatus: detail.publishStatus,
        active: detail.active,
      },
      after: {
        publishStatus:
          params.action === "PUBLISH"
            ? "LIVE"
            : params.action === "ARCHIVE"
              ? detail.publishStatus
              : "DRAFT",
        active: params.action !== "ARCHIVE",
        ...(params.action === "PUBLISH" && detail.origin === "AI"
          ? { confirmReviewed: true }
          : {}),
      },
    });
  });

  if (committed) {
    revalidateCatalog();
  }

  const updated = await getQuestionDetail(admin, id, detail.kind, db);
  return updated.detail;
}

export async function bulkChangeQuestionStatus(
  admin: AdminUser,
  params: {
    items: Array<{ id: string; kind: QuestionKind }>;
    action: "PUBLISH" | "UNPUBLISH" | "ARCHIVE";
  },
  db: AnyDb = prisma
): Promise<AdminBulkStatusResult> {
  if (params.action === "PUBLISH") assertCan(can(admin.role, "publish"));
  if (params.action === "UNPUBLISH") assertCan(can(admin.role, "unpublish"));
  if (params.action === "ARCHIVE") assertCan(can(admin.role, "archive"));

  if (params.items.length > 100) {
    throw new AdminApiError("At most 100 items per bulk action", 400);
  }

  const results: AdminBulkStatusResult["results"] = [];
  let changedCount = 0;

  for (const item of params.items) {
    try {
      const { detail } = await getQuestionDetail(admin, item.id, item.kind, db);

      if (params.action === "PUBLISH") {
        if (detail.origin === "AI") {
          results.push({
            id: item.id,
            kind: item.kind,
            ok: false,
            message: "AI-assisted question: review and publish it individually",
          });
          continue;
        }
        const readiness = await getQuestionReadiness(admin, item.id, item.kind, db);
        if (!readiness.canPublish) {
          const blocker = readiness.issues.find(
            (i) => i.severity === "BLOCKER"
          );
          results.push({
            id: item.id,
            kind: item.kind,
            ok: false,
            message: blocker?.message || "Question failed readiness checks",
          });
          continue;
        }
      }

      const now = new Date();
      const entityType = item.kind === "MCQ" ? "QUESTION" : "CODING_QUESTION";

      await runInTx(db, async (tx) => {
        const updateData: Record<string, unknown> = {
          updated_by: admin.userId,
          updated_at: now,
        };
        if (params.action === "PUBLISH") {
          updateData.publish_status = "LIVE";
          updateData.active = true;
          updateData.archived_at = null;
          updateData.published_at = detail.publishedAt
            ? new Date(detail.publishedAt)
            : now;
          updateData.published_by = admin.userId;
        } else if (params.action === "UNPUBLISH") {
          updateData.publish_status = "DRAFT";
        } else if (params.action === "ARCHIVE") {
          updateData.active = false;
          updateData.archived_at = now;
        }

        if (item.kind === "MCQ") {
          await tx.question.update({ where: { id: item.id }, data: updateData });
        } else {
          await tx.codingQuestion.update({
            where: { id: item.id },
            data: updateData,
          });
        }

        await writeAudit(tx, {
          adminUserId: admin.userId,
          action: params.action,
          entityType,
          entityId: item.id,
          before: { publishStatus: detail.publishStatus, active: detail.active },
          after: {
            publishStatus:
              params.action === "PUBLISH"
                ? "LIVE"
                : params.action === "ARCHIVE"
                  ? detail.publishStatus
                  : "DRAFT",
            active: params.action !== "ARCHIVE",
            bulk: true,
          },
        });
      });

      changedCount++;
      results.push({
        id: item.id,
        kind: item.kind,
        ok: true,
        message: "Updated",
      });
    } catch (err) {
      results.push({
        id: item.id,
        kind: item.kind,
        ok: false,
        message: err instanceof Error ? err.message : "Failed to update",
      });
    }
  }

  if (changedCount > 0 && "$transaction" in db) {
    revalidateCatalog();
  }

  return { results, changedCount };
}

export async function duplicateQuestion(
  admin: AdminUser,
  id: string,
  kindHint?: QuestionKind,
  db: AnyDb = prisma
): Promise<AdminQuestionDetailDTO> {
  assertCan(can(admin.role, "create"));

  const { detail } = await getQuestionDetail(admin, id, kindHint, db);
  const now = new Date();

  if (detail.kind === "MCQ") {
    const newId = `q-${randomUUID().slice(0, 12)}`;
    const copyText = `${detail.questionText ?? ""} (Copy)`.slice(0, 1000);
    await runInTx(db, async (tx) => {
      await tx.question.create({
        data: {
          id: newId,
          questionText: copyText,
          difficulty: detail.difficulty,
          source: "LIBRARY",
          explanation: detail.explanation ?? null,
          active: true,
          publish_status: "DRAFT",
          origin: "MANUAL",
          created_by: admin.userId,
          updated_by: admin.userId,
          updated_at: now,
        },
      });
      if (detail.options && detail.options.length > 0) {
        await tx.questionOption.createMany({
          data: detail.options.map((o, idx) => ({
            id: `${newId}-opt-${o.optionKey.toLowerCase()}`,
            questionId: newId,
            optionKey: o.optionKey,
            text: o.text,
            isCorrect: o.isCorrect,
            displayOrder: idx,
          })),
        });
      }
      if (detail.skills.length > 0) {
        await tx.questionSkill.createMany({
          data: detail.skills
            .filter((s) => s.active)
            .map((s) => ({
              id: `qs-${randomUUID().slice(0, 12)}`,
              questionId: newId,
              skillId: s.id,
            })),
          skipDuplicates: true,
        });
      }
      if (detail.areas.length > 0) {
        await tx.question_areas.createMany({
          data: detail.areas
            .filter((a) => a.active)
            .map((a) => ({
              question_id: newId,
              area_of_interest_id: a.id,
            })),
          skipDuplicates: true,
        });
      }
      if (detail.jobTitles.length > 0) {
        await tx.question_job_titles.createMany({
          data: detail.jobTitles
            .filter((j) => j.active)
            .map((j) => ({
              question_id: newId,
              job_title_id: j.id,
            })),
          skipDuplicates: true,
        });
      }
      await writeAudit(tx, {
        adminUserId: admin.userId,
        action: "CREATE",
        entityType: "QUESTION",
        entityId: newId,
        before: { duplicatedFrom: id },
        after: { id: newId, publishStatus: "DRAFT", origin: "MANUAL" },
      });
    });

    const { detail: created } = await getQuestionDetail(admin, newId, "MCQ", db);
    return created;
  }

  const newId = `cq-${randomUUID().slice(0, 12)}`;
  const copyTitle = `${detail.title ?? "Coding problem"} (Copy)`.slice(0, 120);
  await runInTx(db, async (tx) => {
    await tx.codingQuestion.create({
      data: {
        id: newId,
        title: copyTitle,
        problemStatement: detail.problemStatement ?? "",
        difficulty: detail.difficulty,
        language: detail.language ?? "javascript",
        functionName: detail.functionName ?? "solve",
        starterCode: detail.starterCode ?? null,
        constraints: detail.constraints ?? null,
        source: "LIBRARY",
        active: true,
        publish_status: "DRAFT",
        origin: "MANUAL",
        reference_solution: detail.referenceSolution ?? null,
        created_by: admin.userId,
        updated_by: admin.userId,
        updated_at: now,
      },
    });
    if (detail.testCases && detail.testCases.length > 0) {
      await tx.codingTestCase.createMany({
        data: detail.testCases.map((tc, idx) => ({
          id: `${newId}-tc-${idx + 1}`,
          codingQuestionId: newId,
          name: tc.name ?? null,
          input: tc.input,
          expectedOutput: tc.expectedOutput,
          visibility: tc.visibility,
          displayOrder: idx,
        })),
      });
    }
    if (detail.skills.length > 0) {
      await tx.codingQuestionSkill.createMany({
        data: detail.skills
          .filter((s) => s.active)
          .map((s) => ({
            id: `cqs-${randomUUID().slice(0, 12)}`,
            codingQuestionId: newId,
            skillId: s.id,
          })),
        skipDuplicates: true,
      });
    }
    if (detail.jobTitles.length > 0) {
      await tx.coding_question_job_titles.createMany({
        data: detail.jobTitles
          .filter((j) => j.active)
          .map((j) => ({
            coding_question_id: newId,
            job_title_id: j.id,
          })),
        skipDuplicates: true,
      });
    }
    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "CREATE",
      entityType: "CODING_QUESTION",
      entityId: newId,
      before: { duplicatedFrom: id },
      after: { id: newId, publishStatus: "DRAFT", origin: "MANUAL" },
    });
  });

  const { detail: created } = await getQuestionDetail(admin, newId, "CODING", db);
  return created;
}

export async function deleteQuestion(
  admin: AdminUser,
  id: string,
  kindHint?: QuestionKind,
  db: AnyDb = prisma
): Promise<{ deleted: true; id: string; kind: QuestionKind }> {
  const { detail } = await getQuestionDetail(admin, id, kindHint, db);

  if (detail.createdBy === admin.userId && detail.publishStatus === "DRAFT" && !detail.publishedAt) {
    assertCan(
      can(admin.role, "edit_own_draft", {
        createdBy: detail.createdBy,
        publishStatus: detail.publishStatus,
        adminUserId: admin.userId,
      }) || can(admin.role, "archive")
    );
  } else {
    assertCan(can(admin.role, "archive"));
  }

  if (detail.publishedAt || detail.publishStatus === "LIVE") {
    throw new AdminApiError(
      "Questions that have ever been Live cannot be deleted. Archive instead.",
      400
    );
  }
  if (detail.assessmentsUsedCount > 0 || detail.userHistoryCount > 0) {
    throw new AdminApiError(
      "This question is referenced by existing assessments or user history and cannot be deleted. Archive instead.",
      400
    );
  }

  const entityType = detail.kind === "MCQ" ? "QUESTION" : "CODING_QUESTION";

  await runInTx(db, async (tx) => {
    if (detail.kind === "MCQ") {
      await tx.question.delete({ where: { id } });
    } else {
      await tx.codingQuestion.delete({ where: { id } });
    }

    await writeAudit(tx, {
      adminUserId: admin.userId,
      action: "DELETE",
      entityType,
      entityId: id,
      before: { id, kind: detail.kind, publishStatus: detail.publishStatus },
      after: null,
    });
  });

  return { deleted: true, id, kind: detail.kind };
}

export async function listJobTitleQuestions(
  admin: AdminUser,
  jobTitleId: string,
  db: AnyDb = prisma
): Promise<AdminJobTitleQuestionsResult> {
  assertCan(can(admin.role, "view"));

  const jt = await db.jobTitle.findUnique({
    where: { id: jobTitleId },
    select: {
      id: true,
      jobTitleSkills: { select: { skillId: true } },
    },
  });
  if (!jt) {
    throw new AdminApiError("Job title not found", 404);
  }

  const skillIds = jt.jobTitleSkills.map((s) => s.skillId);

  const [directMcqs, skillMcqs, directCodings, skillCodings] = await Promise.all([
    db.question.findMany({
      where: {
        question_job_titles: { some: { job_title_id: jobTitleId } },
      },
      select: {
        id: true,
        questionText: true,
        difficulty: true,
        publish_status: true,
        active: true,
        questionSkills: {
          select: {
            skill: {
              select: {
                id: true,
                name: true,
                slug: true,
                publish_status: true,
                active: true,
              },
            },
          },
        },
      },
    }),
    skillIds.length > 0
      ? db.question.findMany({
          where: {
            questionSkills: { some: { skillId: { in: skillIds } } },
          },
          select: {
            id: true,
            questionText: true,
            difficulty: true,
            publish_status: true,
            active: true,
            questionSkills: {
              select: {
                skill: {
                  select: {
                    id: true,
                    name: true,
                    slug: true,
                    publish_status: true,
                    active: true,
                  },
                },
              },
            },
          },
        })
      : Promise.resolve([]),
    db.codingQuestion.findMany({
      where: {
        coding_question_job_titles: { some: { job_title_id: jobTitleId } },
      },
      select: {
        id: true,
        title: true,
        difficulty: true,
        publish_status: true,
        active: true,
        codingQuestionSkills: {
          select: {
            skill: {
              select: {
                id: true,
                name: true,
                slug: true,
                publish_status: true,
                active: true,
              },
            },
          },
        },
      },
    }),
    skillIds.length > 0
      ? db.codingQuestion.findMany({
          where: {
            codingQuestionSkills: { some: { skillId: { in: skillIds } } },
          },
          select: {
            id: true,
            title: true,
            difficulty: true,
            publish_status: true,
            active: true,
            codingQuestionSkills: {
              select: {
                skill: {
                  select: {
                    id: true,
                    name: true,
                    slug: true,
                    publish_status: true,
                    active: true,
                  },
                },
              },
            },
          },
        })
      : Promise.resolve([]),
  ]);

  const seen = new Map<string, AdminJobTitleQuestionItemDTO>();

  for (const q of directMcqs) {
    seen.set(`MCQ:${q.id}`, {
      id: q.id,
      kind: "MCQ",
      titleOrText: q.questionText,
      difficulty: parseDifficulty(q.difficulty),
      publishStatus: parseStatus(q.publish_status),
      active: q.active,
      linkSource: "DIRECT",
      skills: q.questionSkills.map((qs) => ({
        id: qs.skill.id,
        name: qs.skill.name,
        slug: qs.skill.slug,
        publishStatus: parseStatus(qs.skill.publish_status),
        active: qs.skill.active,
      })),
    });
  }
  for (const q of skillMcqs) {
    if (!seen.has(`MCQ:${q.id}`)) {
      seen.set(`MCQ:${q.id}`, {
        id: q.id,
        kind: "MCQ",
        titleOrText: q.questionText,
        difficulty: parseDifficulty(q.difficulty),
        publishStatus: parseStatus(q.publish_status),
        active: q.active,
        linkSource: "VIA_SKILL",
        skills: q.questionSkills.map((qs) => ({
          id: qs.skill.id,
          name: qs.skill.name,
          slug: qs.skill.slug,
          publishStatus: parseStatus(qs.skill.publish_status),
          active: qs.skill.active,
        })),
      });
    }
  }
  for (const cq of directCodings) {
    seen.set(`CODING:${cq.id}`, {
      id: cq.id,
      kind: "CODING",
      titleOrText: cq.title,
      difficulty: parseDifficulty(cq.difficulty),
      publishStatus: parseStatus(cq.publish_status),
      active: cq.active,
      linkSource: "DIRECT",
      skills: cq.codingQuestionSkills.map((cqs) => ({
        id: cqs.skill.id,
        name: cqs.skill.name,
        slug: cqs.skill.slug,
        publishStatus: parseStatus(cqs.skill.publish_status),
        active: cqs.skill.active,
      })),
    });
  }
  for (const cq of skillCodings) {
    if (!seen.has(`CODING:${cq.id}`)) {
      seen.set(`CODING:${cq.id}`, {
        id: cq.id,
        kind: "CODING",
        titleOrText: cq.title,
        difficulty: parseDifficulty(cq.difficulty),
        publishStatus: parseStatus(cq.publish_status),
        active: cq.active,
        linkSource: "VIA_SKILL",
        skills: cq.codingQuestionSkills.map((cqs) => ({
          id: cqs.skill.id,
          name: cqs.skill.name,
          slug: cqs.skill.slug,
          publishStatus: parseStatus(cqs.skill.publish_status),
          active: cqs.skill.active,
        })),
      });
    }
  }

  const items = Array.from(seen.values());
  const countsByDifficulty = { EASY: 0, MEDIUM: 0, HARD: 0 };
  const countsByKind = { MCQ: 0, CODING: 0 };

  for (const item of items) {
    countsByDifficulty[item.difficulty]++;
    countsByKind[item.kind]++;
  }

  return { items, countsByDifficulty, countsByKind };
}

export async function listQuestionFilterOptions(
  admin: AdminUser,
  db: AnyDb = prisma
): Promise<{
  skills: AdminQuestionLinkSkillDTO[];
  areas: AdminQuestionLinkAreaDTO[];
  jobTitles: AdminQuestionLinkJobTitleDTO[];
}> {
  assertCan(can(admin.role, "view"));

  const [skills, areas, jobTitles] = await Promise.all([
    db.skill.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        slug: true,
        publish_status: true,
        active: true,
      },
    }),
    db.areaOfInterest.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        slug: true,
        publish_status: true,
        active: true,
      },
    }),
    db.jobTitle.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        slug: true,
        publish_status: true,
        active: true,
      },
    }),
  ]);

  return {
    skills: skills.map((s) => ({
      id: s.id,
      name: s.name,
      slug: s.slug,
      publishStatus: parseStatus(s.publish_status),
      active: s.active,
    })),
    areas: areas.map((a) => ({
      id: a.id,
      name: a.name,
      slug: a.slug,
      publishStatus: parseStatus(a.publish_status),
      active: a.active,
    })),
    jobTitles: jobTitles.map((j) => ({
      id: j.id,
      name: j.name,
      slug: j.slug,
      publishStatus: parseStatus(j.publish_status),
      active: j.active,
    })),
  };
}
