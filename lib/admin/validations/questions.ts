import { z } from "zod";
import type { CodingLanguage } from "@/lib/admin/dto/questions";

const CONTROL_CHARS_SINGLE_LINE = /[\u0000-\u001F\u007F]/;
const CONTROL_CHARS_MULTILINE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

export const QuestionDifficultySchema = z.enum(["EASY", "MEDIUM", "HARD"]);
export const CodingLanguageSchema = z.enum(["javascript", "python"]);
export const QuestionKindSchema = z.enum(["MCQ", "CODING"]);

/**
 * Plain-text check allowing angle brackets (e.g., `<div>`), rejecting control chars and null bytes.
 */
export function normalizePlainText(
  raw: string,
  opts: { min: number; max: number; multiline?: boolean; label: string }
): string {
  const normalized = opts.multiline
    ? raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim()
    : raw.trim().replace(/\s+/g, " ");

  const badRegex = opts.multiline
    ? CONTROL_CHARS_MULTILINE
    : CONTROL_CHARS_SINGLE_LINE;

  if (badRegex.test(normalized)) {
    throw new Error(`${opts.label} cannot contain control characters or null bytes`);
  }
  if (normalized.length < opts.min || normalized.length > opts.max) {
    throw new Error(
      `${opts.label} must be between ${opts.min} and ${opts.max} characters`
    );
  }
  return normalized;
}

export function normalizeQuestionForDupCheck(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

export function isTrapOptionText(text: string): boolean {
  const norm = text.trim().toLowerCase().replace(/\s+/g, " ");
  return (
    norm === "all of the above" ||
    norm === "none of the above" ||
    norm === "both a and b" ||
    norm === "all of these" ||
    norm === "none of these"
  );
}

/**
 * Returns true when two or more options differ only by letter case
 * (after trimming and collapsing repeated whitespace).
 */
export function hasCaseOnlyOptionDuplicates(
  options: Array<{ text: string }>
): boolean {
  const exactSeen = new Set<string>();
  const lowerSeen = new Set<string>();
  for (const o of options) {
    const exact = o.text.trim().replace(/\s+/g, " ");
    if (!exact) continue;
    const lower = exact.toLowerCase();
    if (lowerSeen.has(lower) && !exactSeen.has(exact)) {
      return true;
    }
    exactSeen.add(exact);
    lowerSeen.add(lower);
  }
  return false;
}

export function isValidFunctionName(
  name: string,
  language: CodingLanguage
): boolean {
  if (!name || name.length > 60) return false;
  if (language === "python") {
    return /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name);
  }
  return /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(name);
}

export function canonicalizeJsonInput(raw: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Test case input must be valid JSON");
  }
  if (!Array.isArray(parsed)) {
    throw new Error("Test case input must be a JSON array of arguments (e.g., [1, 2])");
  }
  const compact = JSON.stringify(parsed);
  if (compact.length > 2000) {
    throw new Error("Test case input JSON must be at most 2000 characters");
  }
  return compact;
}

export function canonicalizeJsonExpected(raw: string): string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("Test case expected output must be valid JSON");
  }
  const compact = JSON.stringify(parsed);
  if (compact.length > 2000) {
    throw new Error(
      "Test case expected output JSON must be at most 2000 characters"
    );
  }
  return compact;
}

const mcqOptionSchema = z.object({
  optionKey: z.enum(["A", "B", "C", "D"]),
  text: z.string().transform((val, ctx) => {
    try {
      return normalizePlainText(val, { min: 1, max: 300, label: "Option text" });
    } catch (err: unknown) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err instanceof Error ? err.message : "Invalid option text",
      });
      return z.NEVER;
    }
  }),
  isCorrect: z.boolean(),
});

const mcqOptionsArraySchema = z
  .array(mcqOptionSchema)
  .length(4, "Exactly 4 options (A to D) are required")
  .superRefine((opts, ctx) => {
    const keys = new Set(opts.map((o) => o.optionKey));
    if (keys.size !== 4) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Options must have distinct keys A, B, C, D",
      });
    }
    const correctCount = opts.filter((o) => o.isCorrect).length;
    if (correctCount !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Exactly one option must be marked correct",
      });
    }
    const distinctTexts = new Set(
      opts.map((o) => o.text.trim().replace(/\s+/g, " "))
    );
    if (distinctTexts.size !== 4) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "All 4 options must be distinct",
      });
    }
  });

export const CreateMcqQuestionSchema = z.object({
  kind: z.literal("MCQ"),
  questionText: z.string().transform((val, ctx) => {
    try {
      return normalizePlainText(val, {
        min: 10,
        max: 1000,
        multiline: true,
        label: "Question text",
      });
    } catch (err: unknown) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err instanceof Error ? err.message : "Invalid question text",
      });
      return z.NEVER;
    }
  }),
  explanation: z
    .string()
    .nullable()
    .optional()
    .transform((val, ctx) => {
      if (!val || !val.trim()) return null;
      try {
        return normalizePlainText(val, {
          min: 1,
          max: 1000,
          multiline: true,
          label: "Explanation",
        });
      } catch (err: unknown) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: err instanceof Error ? err.message : "Invalid explanation",
        });
        return z.NEVER;
      }
    }),
  difficulty: QuestionDifficultySchema,
  options: mcqOptionsArraySchema,
  skillIds: z.array(z.string().min(1)).min(1, "Select 1 to 10 skills").max(10),
  areaIds: z.array(z.string().min(1)).max(5).default([]),
  jobTitleIds: z.array(z.string().min(1)).max(10).default([]),
  origin: z.enum(["MANUAL", "AI"]).default("MANUAL"),
});

export const UpdateMcqQuestionSchema = CreateMcqQuestionSchema.partial().extend({
  kind: z.literal("MCQ").optional(),
  expectedUpdatedAt: z.string().nullable(),
});

const codingTestCaseInputSchema = z.object({
  name: z
    .string()
    .nullable()
    .optional()
    .transform((val, ctx) => {
      if (!val || !val.trim()) return null;
      try {
        return normalizePlainText(val, {
          min: 1,
          max: 80,
          label: "Test case name",
        });
      } catch (err: unknown) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: err instanceof Error ? err.message : "Invalid test case name",
        });
        return z.NEVER;
      }
    }),
  input: z.string().transform((val, ctx) => {
    try {
      return canonicalizeJsonInput(val);
    } catch (err: unknown) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err instanceof Error ? err.message : "Invalid JSON input",
      });
      return z.NEVER;
    }
  }),
  expectedOutput: z.string().transform((val, ctx) => {
    try {
      return canonicalizeJsonExpected(val);
    } catch (err: unknown) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: err instanceof Error ? err.message : "Invalid JSON output",
      });
      return z.NEVER;
    }
  }),
  visibility: z.enum(["PUBLIC", "HIDDEN"]),
});

const codingTestCasesArraySchema = z
  .array(codingTestCaseInputSchema)
  .min(4, "At least 2 PUBLIC and 2 HIDDEN test cases are required")
  .max(30, "At most 30 test cases are allowed")
  .superRefine((tcs, ctx) => {
    const pub = tcs.filter((t) => t.visibility === "PUBLIC").length;
    const hid = tcs.filter((t) => t.visibility === "HIDDEN").length;
    if (pub < 2 || hid < 2) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "At least 2 PUBLIC and 2 HIDDEN test cases are required",
      });
    }
  });

export const CreateCodingQuestionSchema = z
  .object({
    kind: z.literal("CODING"),
    title: z.string().transform((val, ctx) => {
      try {
        return normalizePlainText(val, { min: 3, max: 120, label: "Title" });
      } catch (err: unknown) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: err instanceof Error ? err.message : "Invalid title",
        });
        return z.NEVER;
      }
    }),
    problemStatement: z.string().transform((val, ctx) => {
      try {
        return normalizePlainText(val, {
          min: 20,
          max: 4000,
          multiline: true,
          label: "Problem statement",
        });
      } catch (err: unknown) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: err instanceof Error ? err.message : "Invalid problem statement",
        });
        return z.NEVER;
      }
    }),
    difficulty: QuestionDifficultySchema,
    language: CodingLanguageSchema,
    functionName: z.string().trim().min(1).max(60),
    starterCode: z
      .string()
      .nullable()
      .optional()
      .transform((val, ctx) => {
        if (!val || !val.trim()) return null;
        try {
          return normalizePlainText(val, {
            min: 1,
            max: 4000,
            multiline: true,
            label: "Starter code",
          });
        } catch (err: unknown) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: err instanceof Error ? err.message : "Invalid starter code",
          });
          return z.NEVER;
        }
      }),
    constraints: z
      .string()
      .nullable()
      .optional()
      .transform((val, ctx) => {
        if (!val || !val.trim()) return null;
        try {
          return normalizePlainText(val, {
            min: 1,
            max: 500,
            multiline: true,
            label: "Constraints",
          });
        } catch (err: unknown) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: err instanceof Error ? err.message : "Invalid constraints",
          });
          return z.NEVER;
        }
      }),
    referenceSolution: z
      .string()
      .nullable()
      .optional()
      .transform((val, ctx) => {
        if (!val || !val.trim()) return null;
        try {
          return normalizePlainText(val, {
            min: 1,
            max: 6000,
            multiline: true,
            label: "Reference solution",
          });
        } catch (err: unknown) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: err instanceof Error ? err.message : "Invalid reference solution",
          });
          return z.NEVER;
        }
      }),
    testCases: codingTestCasesArraySchema,
    skillIds: z.array(z.string().min(1)).min(1, "Select 1 to 10 skills").max(10),
    jobTitleIds: z.array(z.string().min(1)).max(10).default([]),
    origin: z.enum(["MANUAL"]).default("MANUAL"),
  })
  .superRefine((data, ctx) => {
    if (!isValidFunctionName(data.functionName, data.language)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Function name "${data.functionName}" is not a valid ${data.language} identifier`,
        path: ["functionName"],
      });
    }
  });

export const UpdateCodingQuestionSchema = z.object({
  kind: z.literal("CODING").optional(),
  title: z
    .string()
    .transform((val, ctx) => {
      try {
        return normalizePlainText(val, { min: 3, max: 120, label: "Title" });
      } catch (err: unknown) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: err instanceof Error ? err.message : "Invalid title",
        });
        return z.NEVER;
      }
    })
    .optional(),
  problemStatement: z
    .string()
    .transform((val, ctx) => {
      try {
        return normalizePlainText(val, {
          min: 20,
          max: 4000,
          multiline: true,
          label: "Problem statement",
        });
      } catch (err: unknown) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: err instanceof Error ? err.message : "Invalid problem statement",
        });
        return z.NEVER;
      }
    })
    .optional(),
  difficulty: QuestionDifficultySchema.optional(),
  language: CodingLanguageSchema.optional(),
  functionName: z.string().trim().min(1).max(60).optional(),
  starterCode: z
    .string()
    .nullable()
    .optional()
    .transform((val, ctx) => {
      if (val === undefined) return undefined;
      if (!val || !val.trim()) return null;
      try {
        return normalizePlainText(val, {
          min: 1,
          max: 4000,
          multiline: true,
          label: "Starter code",
        });
      } catch (err: unknown) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: err instanceof Error ? err.message : "Invalid starter code",
        });
        return z.NEVER;
      }
    }),
  constraints: z
    .string()
    .nullable()
    .optional()
    .transform((val, ctx) => {
      if (val === undefined) return undefined;
      if (!val || !val.trim()) return null;
      try {
        return normalizePlainText(val, {
          min: 1,
          max: 500,
          multiline: true,
          label: "Constraints",
        });
      } catch (err: unknown) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: err instanceof Error ? err.message : "Invalid constraints",
        });
        return z.NEVER;
      }
    }),
  referenceSolution: z
    .string()
    .nullable()
    .optional()
    .transform((val, ctx) => {
      if (val === undefined) return undefined;
      if (!val || !val.trim()) return null;
      try {
        return normalizePlainText(val, {
          min: 1,
          max: 6000,
          multiline: true,
          label: "Reference solution",
        });
      } catch (err: unknown) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: err instanceof Error ? err.message : "Invalid reference solution",
        });
        return z.NEVER;
      }
    }),
  testCases: codingTestCasesArraySchema.optional(),
  skillIds: z.array(z.string().min(1)).min(1).max(10).optional(),
  jobTitleIds: z.array(z.string().min(1)).max(10).optional(),
  expectedUpdatedAt: z.string().nullable(),
});

export const QuestionStatusChangeSchema = z.object({
  kind: QuestionKindSchema.optional(),
  action: z.enum(["PUBLISH", "UNPUBLISH", "ARCHIVE", "RESTORE"]),
  expectedUpdatedAt: z.string().nullable(),
  confirmReviewed: z.boolean().optional(),
});

export const BulkQuestionStatusSchema = z.object({
  items: z
    .array(
      z.object({
        id: z.string().min(1),
        kind: QuestionKindSchema,
      })
    )
    .min(1)
    .max(100, "At most 100 items per bulk action"),
  action: z.enum(["PUBLISH", "UNPUBLISH", "ARCHIVE"]),
});

export const ListQuestionsQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  kind: QuestionKindSchema.optional(),
  difficulty: QuestionDifficultySchema.optional(),
  status: z.enum(["LIVE", "DRAFT"]).optional(),
  skillId: z.string().trim().optional(),
  jobTitleId: z.string().trim().optional(),
  areaId: z.string().trim().optional(),
  assessmentType: z
    .enum(["BASIC_MCQ", "BASIC_SKILLS_MCQ", "CODING"])
    .optional(),
  origin: z.enum(["MANUAL", "AI", "CSV"]).optional(),
  mine: z.boolean().optional(),
  needsReview: z.boolean().optional(),
  noSkills: z.boolean().optional(),
  includeArchived: z.boolean().optional(),
  importJobId: z.string().trim().optional(),
  sort: z.enum(["updated", "id"]).default("updated"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const GenerateMcqDraftsSchema = z.object({
  count: z.coerce.number().int().min(1).max(10),
  difficulty: QuestionDifficultySchema,
  skillIds: z.array(z.string().min(1)).min(1).max(5),
  jobTitleId: z.string().trim().optional(),
  areaId: z.string().trim().optional(),
  focusNote: z
    .string()
    .trim()
    .max(200)
    .optional(),
});

export const SaveGeneratedMcqsSchema = z.object({
  drafts: z
    .array(CreateMcqQuestionSchema.extend({ origin: z.literal("AI").default("AI") }))
    .min(1)
    .max(10),
});
