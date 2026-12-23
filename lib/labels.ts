import {
  DIFFICULTIES,
  Difficulty,
  EXPERIENCE_LEVELS,
  ExperienceLevel,
  ASSESSMENT_FLOWS,
  AssessmentFlow,
  ASSESSMENT_STATUSES,
  AssessmentStatus,
  ASSESSMENT_MODES,
  AssessmentMode,
} from "./constants";

export const FLOW_LABELS: Record<AssessmentFlow, string> = {
  GENERAL: "General aptitude",
  BASIC_MCQ: "Role-based MCQ",
  BASIC_SKILLS_MCQ: "Skills-focused MCQ",
  CODING: "Coding",
};

export const JOB_TITLE_FLOW_DESCRIPTIONS: Record<
  "BASIC_MCQ" | "BASIC_SKILLS_MCQ" | "CODING",
  string
> = {
  BASIC_MCQ: "Role-based multiple-choice questions with optional custom skill focus.",
  BASIC_SKILLS_MCQ: "Multiple-choice questions matched to specific job description skills.",
  CODING: "Supports both multiple-choice and hands-on live coding assessments.",
};

export const STATUS_LABELS: Record<AssessmentStatus, string> = {
  CONFIGURING: "Draft",
  PREVIEW: "Ready to review",
  GENERATED: "Ready to start",
  IN_PROGRESS: "In progress",
  COMPLETED: "Completed",
  ABANDONED: "Abandoned",
};

export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  EASY: "Easy",
  MEDIUM: "Medium",
  HARD: "Hard",
};

export const EXPERIENCE_LEVEL_LABELS: Record<ExperienceLevel | "MID_LEVEL", string> = {
  JUNIOR: "Junior",
  MID: "Mid-level",
  MID_LEVEL: "Mid-level",
  SENIOR: "Senior",
};

export const JD_SOURCE_LABELS: Record<string, string> = {
  LIBRARY: "Library",
  AI_GENERATED: "AI-generated",
  CUSTOM: "Pasted by you",
  PASTED: "Pasted by you",
};

export const EXPERIENCE_BAND_LABELS: Record<"0-2" | "2-5" | "5+", string> = {
  "0-2": "0 to 2 years",
  "2-5": "2 to 5 years",
  "5+": "5+ years",
};

export const ADMIN_JD_ORIGIN_LABELS: Record<"MANUAL" | "AI", string> = {
  MANUAL: "Written by hand",
  AI: "AI-assisted",
};

export const QUESTION_ORIGIN_LABELS: Record<"MANUAL" | "AI" | "CSV", string> = {
  MANUAL: "Written by hand",
  AI: "AI-assisted",
  CSV: "Imported",
};

export const QUESTION_KIND_LABELS: Record<"MCQ" | "CODING", string> = {
  MCQ: "Multiple choice",
  CODING: "Coding",
};

export const MODE_LABELS: Record<AssessmentMode, string> = {
  MCQ: "Multiple choice",
  CODING: "Coding",
};

export function getFlowLabel(flow?: string | null): string {
  if (!flow) return "";
  return FLOW_LABELS[flow as AssessmentFlow] || flow;
}

export function getStatusLabel(status?: string | null): string {
  if (!status) return "";
  return STATUS_LABELS[status as AssessmentStatus] || status;
}

export function getDifficultyLabel(diff?: string | null): string {
  if (!diff) return "";
  const key = diff.toUpperCase() as Difficulty;
  return DIFFICULTY_LABELS[key] || diff;
}

export function getExperienceLabel(exp?: string | null): string {
  if (!exp) return "";
  const key = exp.toUpperCase() as ExperienceLevel | "MID_LEVEL";
  return EXPERIENCE_LEVEL_LABELS[key] || exp;
}

export function getJdSourceLabel(source?: string | null): string {
  if (!source) return "";
  const key = source.toUpperCase();
  return JD_SOURCE_LABELS[key] || source;
}

export function getModeLabel(mode?: string | null): string {
  if (!mode) return "";
  return MODE_LABELS[mode as AssessmentMode] || mode;
}

export function formatQuestionCount(count: number): string {
  return `${count} ${count === 1 ? "question" : "questions"}`;
}

export function formatTimeLimit(seconds?: number | null): string {
  if (!seconds) return "No limit";
  const mins = Math.round(seconds / 60);
  return `${mins} minutes`;
}

export function formatDate(date: string | Date | null | undefined): string {
  if (!date) return "";
  const d = typeof date === "string" ? new Date(date) : date;
  if (isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(d);
}

/**
 * Canonical Admin UI Glossary.
 * Always use "Job title" (never "Role") in admin screens.
 */
export const ADMIN_TERMS = {
  jobTitle: "Job title",
  jobTitles: "Job titles",
  skill: "Skill",
  skills: "Skills",
  area: "Area",
  areas: "Areas",
  category: "Category",
  categories: "Categories",
  question: "Question",
  questions: "Questions",
  draft: "Draft",
  live: "Live",
  archived: "Archived",
  ready: "Ready",
  usable: "Usable",
  notReady: "Not ready",
  imported: "Imported",
  aiAssisted: "AI-assisted",
} as const;

export const ADMIN_PUBLISH_STATUS_LABELS: Record<string, string> = {
  DRAFT: ADMIN_TERMS.draft,
  LIVE: ADMIN_TERMS.live,
};

export const ADMIN_COVERAGE_LABELS: Record<string, string> = {
  READY: ADMIN_TERMS.ready,
  USABLE: ADMIN_TERMS.usable,
  NOT_READY: ADMIN_TERMS.notReady,
};
