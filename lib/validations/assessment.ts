import { z } from "zod";
import {
  ASSESSMENT_MODES,
  AssessmentFlow,
  DIFFICULTIES,
  EXPERIENCE_LEVELS,
  QUESTION_LIMITS,
} from "../constants";

export const CreateAssessmentInputSchema = z.object({
  categoryId: z.string().min(1, "Category ID is required"),
  areaOfInterestId: z.string().min(1, "Area of Interest ID is required"),
  jobTitleId: z.string().min(1).nullish(),
  isCustom: z.boolean().optional(),
  difficulty: z.enum(DIFFICULTIES),
  experienceLevel: z.enum(EXPERIENCE_LEVELS).nullish(),
  requestedCount: z.number().int(),
  previewEnabled: z.boolean().default(true),
  mode: z.enum(ASSESSMENT_MODES).default("MCQ"),
  timeLimitSeconds: z.number().int().min(300).max(18000).nullable().optional(),
  skillIds: z.array(z.string()).default([]),
});

export type CreateAssessmentInput = z.infer<typeof CreateAssessmentInputSchema>;

export const UpdateAssessmentConfigSchema = z
  .object({
    difficulty: z.enum(DIFFICULTIES).optional(),
    experienceLevel: z.enum(EXPERIENCE_LEVELS).optional(),
    requestedCount: z.number().int().optional(),
    previewEnabled: z.boolean().optional(),
    mode: z.enum(ASSESSMENT_MODES).optional(),
    timeLimitSeconds: z.number().int().min(300).max(18000).nullable().optional(),
    skillIds: z.array(z.string()).optional(),
    // Forbidden fields
    flow: z.any().optional(),
    jobTitleId: z.any().optional(),
    areaOfInterestId: z.any().optional(),
    categoryId: z.any().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.flow !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Changing assessment flow is not permitted",
        path: ["flow"],
      });
    }
    if (data.jobTitleId !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Changing job title is not permitted",
        path: ["jobTitleId"],
      });
    }
    if (data.areaOfInterestId !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Changing area of interest is not permitted",
        path: ["areaOfInterestId"],
      });
    }
    if (data.categoryId !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Changing category is not permitted",
        path: ["categoryId"],
      });
    }
  });

export type UpdateAssessmentConfigInput = z.infer<
  typeof UpdateAssessmentConfigSchema
>;

export interface ValidatedAssessmentConfig {
  flow: AssessmentFlow;
  mode: "MCQ" | "CODING";
  difficulty: (typeof DIFFICULTIES)[number];
  experienceLevel: (typeof EXPERIENCE_LEVELS)[number] | null;
  requestedCount: number;
  previewEnabled: boolean;
  skillIds: string[];
}

/**
 * Validates the assessment configuration against the business rules
 * of the specific flow (determined server-side from database records).
 */
export function validateFlowRules(params: {
  classification: "GENERAL" | "ROLE_BASED";
  jobTitleFlow?: AssessmentFlow | null;
  isCustom?: boolean;
  input: {
    difficulty: (typeof DIFFICULTIES)[number];
    experienceLevel?: (typeof EXPERIENCE_LEVELS)[number] | null;
    requestedCount: number;
    previewEnabled: boolean;
    mode?: "MCQ" | "CODING";
    skillIds?: string[];
    jobTitleId?: string | null;
  };
}): { success: true; data: ValidatedAssessmentConfig } | { success: false; error: string } {
  const { classification, jobTitleFlow, isCustom, input } = params;

  if (classification === "GENERAL") {
    if (input.jobTitleId) {
      return { success: false, error: "General assessments must not specify a job title" };
    }
    if (input.experienceLevel) {
      return { success: false, error: "General assessments do not use experience level" };
    }
    if (input.skillIds && input.skillIds.length > 0) {
      return { success: false, error: "General assessments do not use focus skills" };
    }
    if (
      input.requestedCount < QUESTION_LIMITS.MCQ.min ||
      input.requestedCount > QUESTION_LIMITS.MCQ.max
    ) {
      return {
        success: false,
        error: `Question count must be between ${QUESTION_LIMITS.MCQ.min} and ${QUESTION_LIMITS.MCQ.max} for General assessments`,
      };
    }
    return {
      success: true,
      data: {
        flow: "GENERAL",
        mode: "MCQ",
        difficulty: input.difficulty,
        experienceLevel: null,
        requestedCount: input.requestedCount,
        previewEnabled: input.previewEnabled,
        skillIds: [],
      },
    };
  }

  // ROLE_BASED flows
  if (!input.jobTitleId) {
    return { success: false, error: "Role-based assessments require a job title" };
  }
  if (!input.experienceLevel) {
    return { success: false, error: "Experience level is required for role-based assessments" };
  }
  if (!jobTitleFlow) {
    return { success: false, error: "Invalid job title flow" };
  }

  // Handle Flow 2 (BASIC_MCQ)
  if (jobTitleFlow === "BASIC_MCQ") {
    if (isCustom) {
      // Create Your Own Assessment redirects into BASIC_SKILLS_MCQ
      if (
        input.requestedCount < QUESTION_LIMITS.MCQ.min ||
        input.requestedCount > QUESTION_LIMITS.MCQ.max
      ) {
        return {
          success: false,
          error: `Question count must be between ${QUESTION_LIMITS.MCQ.min} and ${QUESTION_LIMITS.MCQ.max}`,
        };
      }
      return {
        success: true,
        data: {
          flow: "BASIC_SKILLS_MCQ",
          mode: "MCQ",
          difficulty: input.difficulty,
          experienceLevel: input.experienceLevel,
          requestedCount: input.requestedCount,
          previewEnabled: input.previewEnabled,
          skillIds: input.skillIds || [],
        },
      };
    }

    // Normal BASIC_MCQ
    if (input.skillIds && input.skillIds.length > 0) {
      return {
        success: false,
        error: "Basic MCQ assessments do not accept custom focus skills unless custom mode is selected",
      };
    }
    if (
      input.requestedCount < QUESTION_LIMITS.MCQ.min ||
      input.requestedCount > QUESTION_LIMITS.MCQ.max
    ) {
      return {
        success: false,
        error: `Question count must be between ${QUESTION_LIMITS.MCQ.min} and ${QUESTION_LIMITS.MCQ.max}`,
      };
    }
    return {
      success: true,
      data: {
        flow: "BASIC_MCQ",
        mode: "MCQ",
        difficulty: input.difficulty,
        experienceLevel: input.experienceLevel,
        requestedCount: input.requestedCount,
        previewEnabled: input.previewEnabled,
        skillIds: [],
      },
    };
  }

  // Handle Flow 3 (BASIC_SKILLS_MCQ)
  if (jobTitleFlow === "BASIC_SKILLS_MCQ") {
    if (
      input.requestedCount < QUESTION_LIMITS.MCQ.min ||
      input.requestedCount > QUESTION_LIMITS.MCQ.max
    ) {
      return {
        success: false,
        error: `Question count must be between ${QUESTION_LIMITS.MCQ.min} and ${QUESTION_LIMITS.MCQ.max}`,
      };
    }
    return {
      success: true,
      data: {
        flow: "BASIC_SKILLS_MCQ",
        mode: "MCQ",
        difficulty: input.difficulty,
        experienceLevel: input.experienceLevel,
        requestedCount: input.requestedCount,
        previewEnabled: input.previewEnabled,
        skillIds: input.skillIds || [],
      },
    };
  }

  // Handle Flow 4 (CODING)
  if (jobTitleFlow === "CODING") {
    const mode = input.mode || "MCQ";
    if (mode === "CODING") {
      if (
        input.requestedCount < QUESTION_LIMITS.CODING.min ||
        input.requestedCount > QUESTION_LIMITS.CODING.max
      ) {
        return {
          success: false,
          error: `Question count must be between ${QUESTION_LIMITS.CODING.min} and ${QUESTION_LIMITS.CODING.max} for Coding mode`,
        };
      }
    } else {
      if (
        input.requestedCount < QUESTION_LIMITS.MCQ.min ||
        input.requestedCount > QUESTION_LIMITS.MCQ.max
      ) {
        return {
          success: false,
          error: `Question count must be between ${QUESTION_LIMITS.MCQ.min} and ${QUESTION_LIMITS.MCQ.max} for MCQ mode`,
        };
      }
    }

    return {
      success: true,
      data: {
        flow: "CODING",
        mode,
        difficulty: input.difficulty,
        experienceLevel: input.experienceLevel,
        requestedCount: input.requestedCount,
        previewEnabled: input.previewEnabled,
        skillIds: input.skillIds || [],
      },
    };
  }

  return { success: false, error: "Unsupported assessment flow" };
}
