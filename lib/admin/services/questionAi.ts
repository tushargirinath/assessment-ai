import { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";
import type { AdminUser } from "@/lib/admin/auth";
import { can } from "@/lib/admin/permissions";
import { AdminApiError } from "@/lib/admin/api";
import { AdminAiCallError, adminGenerateQuestions } from "@/lib/ai-client";
import {
  enforceAdminAiBudgetAndRateLimit,
  getAdminAiBudgetStatus,
  reconcileAdminAiUsage,
} from "@/lib/admin/aiBudget";
import {
  CreateMcqQuestionSchema,
  GenerateMcqDraftsSchema,
  SaveGeneratedMcqsSchema,
  isTrapOptionText,
  normalizePlainText,
  normalizeQuestionForDupCheck,
} from "@/lib/admin/validations/questions";
import { createMcqQuestion } from "@/lib/admin/services/questions";
import type { AdminQuestionDetailDTO } from "@/lib/admin/dto/questions";

type AnyDb = PrismaClient | Prisma.TransactionClient;

export interface GeneratedMcqDraftCandidate {
  tempId: string;
  questionText: string;
  difficulty: "EASY" | "MEDIUM" | "HARD";
  explanation: string | null;
  options: Array<{
    optionKey: "A" | "B" | "C" | "D";
    text: string;
    isCorrect: boolean;
  }>;
  skillIds: string[];
  areaIds: string[];
  jobTitleIds: string[];
  hasTrapOption: boolean;
}

export async function generateMcqDrafts(
  admin: AdminUser,
  rawInput: unknown,
  db: AnyDb = prisma
): Promise<{
  drafts: GeneratedMcqDraftCandidate[];
  droppedCount: number;
  budget: Awaited<ReturnType<typeof getAdminAiBudgetStatus>>;
}> {
  if (!can(admin.role, "create")) {
    throw new AdminApiError(
      "You do not have permission to perform this action",
      403
    );
  }

  const parsed = GenerateMcqDraftsSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AdminApiError(
      parsed.error.errors[0]?.message || "Invalid AI generation input",
      400
    );
  }
  const input = parsed.data;

  let cleanFocusNote: string | undefined;
  if (input.focusNote) {
    try {
      cleanFocusNote = normalizePlainText(input.focusNote, {
        min: 1,
        max: 200,
        label: "Focus note",
      });
    } catch (err) {
      throw new AdminApiError(
        err instanceof Error ? err.message : "Invalid focus note",
        400
      );
    }
  }

  const [skills, jobTitle, area, existingRows] = await Promise.all([
    db.skill.findMany({
      where: { id: { in: input.skillIds }, active: true },
      select: { id: true, name: true },
    }),
    input.jobTitleId
      ? db.jobTitle.findUnique({
          where: { id: input.jobTitleId },
          select: { id: true, name: true, active: true },
        })
      : Promise.resolve(null),
    input.areaId
      ? db.areaOfInterest.findUnique({
          where: { id: input.areaId },
          select: { id: true, name: true, active: true },
        })
      : Promise.resolve(null),
    db.question.findMany({
      where: {
        questionSkills: { some: { skillId: { in: input.skillIds } } },
      },
      orderBy: { createdAt: "desc" },
      take: 40,
      select: { questionText: true },
    }),
  ]);

  if (skills.length !== input.skillIds.length) {
    throw new AdminApiError(
      "One or more selected skills do not exist or are archived",
      400
    );
  }
  if (input.jobTitleId && (!jobTitle || !jobTitle.active)) {
    throw new AdminApiError(
      "Selected job title does not exist or is archived",
      400
    );
  }
  if (input.areaId && (!area || !area.active)) {
    throw new AdminApiError(
      "Selected area does not exist or is archived",
      400
    );
  }

  const batches: number[] = [];
  let remaining = input.count;
  while (remaining > 0) {
    const batchSize = Math.min(5, remaining);
    batches.push(batchSize);
    remaining -= batchSize;
  }

  const reservation = await enforceAdminAiBudgetAndRateLimit(
    admin.userId,
    batches.length,
    db as PrismaClient
  );

  const existingNormalizedSet = new Set(
    existingRows.map((r) => normalizeQuestionForDupCheck(r.questionText))
  );
  const existingTexts = existingRows.map((r) => r.questionText);

  const drafts: GeneratedMcqDraftCandidate[] = [];
  let droppedCount = 0;
  let actualLlmRequestsMade = 0;

  try {
    const focusContext = [
      jobTitle ? `Role context: ${jobTitle.name}` : null,
      area ? `Area context: ${area.name}` : null,
      cleanFocusNote ? `Focus: ${cleanFocusNote}` : null,
    ]
      .filter(Boolean)
      .join(". ");

    const requestedSkillIdsSet = new Set(input.skillIds);

    for (const batchCount of batches) {
      const resp = await adminGenerateQuestions({
        skills: skills.map((s) => ({ id: s.id, name: s.name })),
        difficulty: input.difficulty,
        count: batchCount,
        jobTitle: focusContext || jobTitle?.name,
        existingQuestionTexts: existingTexts.slice(0, 40),
      });
      actualLlmRequestsMade += resp.llmRequestsMade;

      for (const rawQ of resp.questions ?? []) {
        const opts = Array.isArray(rawQ.options) ? rawQ.options : [];
        const keys: Array<"A" | "B" | "C" | "D"> = ["A", "B", "C", "D"];

        // Map AI option keys/labels cleanly
        const mappedOptions = opts.slice(0, 4).map((o, idx) => ({
          optionKey: keys[idx] ?? "A",
          text: typeof o.text === "string" ? o.text : "",
          isCorrect: Boolean(o.isCorrect),
        }));

        // Resolve skillIds to requested subset
        const resolvedSkillIds: string[] = [];
        if (rawQ.skillId && requestedSkillIdsSet.has(rawQ.skillId)) {
          resolvedSkillIds.push(rawQ.skillId);
        } else {
          resolvedSkillIds.push(input.skillIds[0]);
        }

        const candidateInput = {
          kind: "MCQ" as const,
          questionText: typeof rawQ.question === "string" ? rawQ.question : "",
          difficulty: input.difficulty,
          explanation:
            typeof rawQ.explanation === "string" ? rawQ.explanation : null,
          options: mappedOptions,
          skillIds: resolvedSkillIds,
          areaIds: input.areaId ? [input.areaId] : [],
          jobTitleIds: input.jobTitleId ? [input.jobTitleId] : [],
        };

        const validated = CreateMcqQuestionSchema.safeParse(candidateInput);
        if (!validated.success) {
          droppedCount++;
          continue;
        }

        const norm = normalizeQuestionForDupCheck(validated.data.questionText);
        if (existingNormalizedSet.has(norm)) {
          droppedCount++;
          continue;
        }

        // Also check DB for exact normalized duplicate outside the 40-row window
        const dbDup = await db.$queryRaw<Array<{ id: string }>>`
          SELECT id FROM questions
          WHERE LOWER(REGEXP_REPLACE(BTRIM(question_text), '\s+', ' ', 'g')) = ${norm}
          LIMIT 1
        `;
        if (dbDup.length > 0) {
          droppedCount++;
          continue;
        }

        existingNormalizedSet.add(norm);
        existingTexts.unshift(validated.data.questionText);

        drafts.push({
          tempId: `draft-${drafts.length + 1}-${Date.now()}`,
          questionText: validated.data.questionText,
          difficulty: validated.data.difficulty,
          explanation: validated.data.explanation ?? null,
          options: validated.data.options,
          skillIds: validated.data.skillIds,
          areaIds: validated.data.areaIds,
          jobTitleIds: validated.data.jobTitleIds,
          hasTrapOption: validated.data.options.some((o) =>
            isTrapOptionText(o.text)
          ),
        });
      }
    }

    await reconcileAdminAiUsage(
      admin.userId,
      reservation.dateUtc,
      batches.length,
      actualLlmRequestsMade,
      db as PrismaClient
    );
  } catch (err) {
    const failedCallRequests =
      err instanceof AdminAiCallError ? (err.llmRequestsMade ?? 0) : 0;
    await reconcileAdminAiUsage(
      admin.userId,
      reservation.dateUtc,
      batches.length,
      actualLlmRequestsMade + failedCallRequests,
      db as PrismaClient
    );
    if (err instanceof AdminAiCallError) {
      throw new AdminApiError(
        "AI question generation is temporarily unavailable. Please try again later.",
        502
      );
    }
    throw err;
  }

  const budget = await getAdminAiBudgetStatus(admin.userId, db as PrismaClient);
  return { drafts, droppedCount, budget };
}

export async function saveGeneratedDrafts(
  admin: AdminUser,
  rawInput: unknown,
  db: AnyDb = prisma
): Promise<{
  saved: AdminQuestionDetailDTO[];
  failed: Array<{ index: number; message: string }>;
}> {
  if (!can(admin.role, "create")) {
    throw new AdminApiError(
      "You do not have permission to perform this action",
      403
    );
  }

  const parsed = SaveGeneratedMcqsSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new AdminApiError(
      parsed.error.errors[0]?.message || "Invalid drafts payload",
      400
    );
  }

  const saved: AdminQuestionDetailDTO[] = [];
  const failed: Array<{ index: number; message: string }> = [];

  for (let i = 0; i < parsed.data.drafts.length; i++) {
    try {
      const created = await createMcqQuestion(
        admin,
        parsed.data.drafts[i],
        "AI",
        db
      );
      saved.push(created);
    } catch (err) {
      failed.push({
        index: i,
        message: err instanceof Error ? err.message : "Failed to save draft",
      });
    }
  }

  return { saved, failed };
}
