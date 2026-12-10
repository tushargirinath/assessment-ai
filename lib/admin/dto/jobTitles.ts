export type JobTitleAssessmentFlow =
  | "BASIC_MCQ"
  | "BASIC_SKILLS_MCQ"
  | "CODING";

export type AdminPublishStatus = "DRAFT" | "LIVE";

export interface AdminJobTitleDTO {
  id: string;
  areaOfInterestId: string;
  areaName: string;
  areaSlug: string;
  areaPublishStatus: AdminPublishStatus;
  areaActive: boolean;
  categoryId: string;
  categoryName: string;
  categorySlug: string;
  categoryPublishStatus: AdminPublishStatus;
  categoryActive: boolean;
  name: string;
  slug: string;
  assessmentFlow: JobTitleAssessmentFlow;
  assessmentFlowLabel: string;
  description: string | null;
  supportsCodingMode: boolean;
  publishStatus: AdminPublishStatus;
  active: boolean;
  createdBy: string | null;
  createdByLabel: string;
  updatedBy: string | null;
  updatedByLabel: string;
  updatedAt: string | null;
  publishedAt: string | null;
  publishedBy: string | null;
  archivedAt: string | null;
  skillsCount: number;
  libraryJdsCount: number;
  questionCoverageCount: number;
}

export interface AdminJobTitleReadinessIssueDTO {
  code: string;
  severity: "BLOCKER" | "WARNING";
  message: string;
}

export interface AdminJobTitleReadinessDTO {
  flow: JobTitleAssessmentFlow;
  canPublish: boolean;
  issues: AdminJobTitleReadinessIssueDTO[];
  mcqByDifficulty: {
    EASY: number;
    MEDIUM: number;
    HARD: number;
    total: number;
  };
  codingCount: number;
  activeAssessmentsCount: number;
}

export interface AdminJobTitleImpactDTO {
  libraryJdsCount: number;
  candidateJdsCount: number;
  skillsCount: number;
  questionLinksCount: number;
  codingQuestionLinksCount: number;
  activeAssessmentsCount: number;
  completedAssessmentsCount: number;
  requiresConfirmName: boolean;
  itemName: string;
}

export interface AdminJobTitleAuditEntryDTO {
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

export interface AdminJobTitleDetailDTO {
  jobTitle: AdminJobTitleDTO;
  readiness: AdminJobTitleReadinessDTO;
  impact: AdminJobTitleImpactDTO;
  audit: AdminJobTitleAuditEntryDTO[];
}

export interface AdminJobTitleListResult {
  items: AdminJobTitleDTO[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}
