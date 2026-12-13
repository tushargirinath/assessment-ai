export type QuestionKind = "MCQ" | "CODING";
export type QuestionDifficulty = "EASY" | "MEDIUM" | "HARD";
export type QuestionOrigin = "MANUAL" | "AI" | "CSV";
export type AdminPublishStatus = "DRAFT" | "LIVE";
export type CodingLanguage = "javascript" | "python";
export type VerificationState = "VERIFIED" | "NEEDS_REVERIFICATION" | "NOT_VERIFIED";

export interface AdminQuestionLinkSkillDTO {
  id: string;
  name: string;
  slug: string;
  publishStatus: AdminPublishStatus;
  active: boolean;
}

export interface AdminQuestionLinkAreaDTO {
  id: string;
  name: string;
  slug: string;
  publishStatus: AdminPublishStatus;
  active: boolean;
}

export interface AdminQuestionLinkJobTitleDTO {
  id: string;
  name: string;
  slug: string;
  publishStatus: AdminPublishStatus;
  active: boolean;
}

export interface AdminMcqOptionDTO {
  id: string;
  optionKey: "A" | "B" | "C" | "D";
  text: string;
  isCorrect: boolean;
  displayOrder: number;
}

export interface AdminCodingTestCaseDTO {
  id: string;
  name: string | null;
  input: string;
  expectedOutput: string;
  visibility: "PUBLIC" | "HIDDEN";
  displayOrder: number;
}

export interface AdminQuestionListItemDTO {
  id: string;
  kind: QuestionKind;
  kindLabel: string;
  titleOrText: string;
  difficulty: QuestionDifficulty;
  difficultyLabel: string;
  publishStatus: AdminPublishStatus;
  active: boolean;
  origin: QuestionOrigin | null;
  originLabel: string;
  createdBy: string | null;
  updatedAt: string | null;
  skills: AdminQuestionLinkSkillDTO[];
  linksCount: number;
  verificationState?: VerificationState;
}

export interface AdminQuestionListResult {
  items: AdminQuestionListItemDTO[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  countsByStatus: {
    all: number;
    live: number;
    draft: number;
    archived: number;
  };
}

export interface AdminQuestionDetailDTO {
  id: string;
  kind: QuestionKind;
  difficulty: QuestionDifficulty;
  publishStatus: AdminPublishStatus;
  active: boolean;
  origin: QuestionOrigin | null;
  originLabel: string;
  createdBy: string | null;
  createdByLabel: string;
  updatedBy: string | null;
  updatedByLabel: string;
  updatedAt: string | null;
  publishedAt: string | null;
  archivedAt: string | null;
  skills: AdminQuestionLinkSkillDTO[];
  areas: AdminQuestionLinkAreaDTO[];
  jobTitles: AdminQuestionLinkJobTitleDTO[];
  // MCQ-only fields
  questionText?: string;
  explanation?: string | null;
  options?: AdminMcqOptionDTO[];
  // Coding-only fields
  title?: string;
  problemStatement?: string;
  language?: CodingLanguage;
  functionName?: string;
  starterCode?: string | null;
  constraints?: string | null;
  testCases?: AdminCodingTestCaseDTO[];
  referenceSolution?: string | null;
  referenceVerifiedHash?: string | null;
  referenceVerifiedAt?: string | null;
  referenceVerifiedByLabel?: string | null;
  verificationState?: VerificationState;
  assessmentsUsedCount: number;
  userHistoryCount: number;
}

export interface AdminQuestionReadinessIssueDTO {
  code: string;
  severity: "BLOCKER" | "WARNING";
  message: string;
}

export interface AdminQuestionReadinessDTO {
  canPublish: boolean;
  issues: AdminQuestionReadinessIssueDTO[];
  nearDuplicateMatches: Array<{ id: string; text: string; similarity: number }>;
  nearDuplicateCapped: boolean;
}

export interface AdminQuestionImpactDTO {
  assessmentsCount: number;
  userHistoryCount: number;
  areaPoolImpact: Array<{
    areaId: string;
    areaName: string;
    difficulty: QuestionDifficulty;
    before: number;
    after: number;
  }>;
  skillPoolImpact: Array<{
    skillId: string;
    skillName: string;
    before: number;
    after: number;
  }>;
  itemLabel: string;
}

export interface AdminQuestionAuditEntryDTO {
  id: string;
  adminUserId: string;
  adminLabel: string;
  action: string;
  entityType: string;
  entityId: string | null;
  before: unknown;
  after: unknown;
  createdAt: string;
}

export interface AdminCodingVerifyResultDTO {
  verified: boolean;
  passed: number;
  total: number;
  failed: number;
  timedOut: boolean;
  runnerUnavailable: boolean;
  message: string;
  results: Array<{
    name?: string | null;
    passed: boolean;
    actual?: unknown;
    expected?: unknown;
    error?: string | null;
  }>;
  verificationState: VerificationState;
  referenceVerifiedHash: string | null;
  referenceVerifiedAt: string | null;
  codeRunBudget: {
    usedToday: number;
    dailyLimit: number;
    remainingToday: number;
    resetAt: string;
  };
}

export interface AdminBulkStatusResult {
  results: Array<{
    id: string;
    kind: QuestionKind;
    ok: boolean;
    message: string;
  }>;
  changedCount: number;
}

export interface AdminJobTitleQuestionItemDTO {
  id: string;
  kind: QuestionKind;
  titleOrText: string;
  difficulty: QuestionDifficulty;
  publishStatus: AdminPublishStatus;
  active: boolean;
  linkSource: "DIRECT" | "VIA_SKILL";
  skills: AdminQuestionLinkSkillDTO[];
}

export interface AdminJobTitleQuestionsResult {
  items: AdminJobTitleQuestionItemDTO[];
  countsByDifficulty: {
    EASY: number;
    MEDIUM: number;
    HARD: number;
  };
  countsByKind: {
    MCQ: number;
    CODING: number;
  };
}
