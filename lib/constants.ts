export const QUESTION_LIMITS = {
  MCQ: {
    min: 5,
    max: 50,
    default: 10,
  },
  CODING: {
    min: 1,
    max: 10,
    default: 5,
  },
} as const;

export const DIFFICULTIES = ["EASY", "MEDIUM", "HARD"] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];

export const EXPERIENCE_LEVELS = ["JUNIOR", "MID", "SENIOR"] as const;
export type ExperienceLevel = (typeof EXPERIENCE_LEVELS)[number];

export const ASSESSMENT_FLOWS = [
  "GENERAL",
  "BASIC_MCQ",
  "BASIC_SKILLS_MCQ",
  "CODING",
] as const;
export type AssessmentFlow = (typeof ASSESSMENT_FLOWS)[number];

export const ASSESSMENT_MODES = ["MCQ", "CODING"] as const;
export type AssessmentMode = (typeof ASSESSMENT_MODES)[number];

export const ASSESSMENT_STATUSES = [
  "CONFIGURING",
  "GENERATED",
  "PREVIEW",
  "IN_PROGRESS",
  "COMPLETED",
  "ABANDONED",
] as const;
export type AssessmentStatus = (typeof ASSESSMENT_STATUSES)[number];

export const ASSESSMENT_CLASSIFICATIONS = ["GENERAL", "ROLE_BASED"] as const;
export type AssessmentClassification =
  (typeof ASSESSMENT_CLASSIFICATIONS)[number];

export const MAX_SHORTFALL_RETRY_ROUNDS = 3;
export const MAX_AI_TIME_BUDGET_MS = 50000; // 50 seconds (under route maxDuration of 60s)

