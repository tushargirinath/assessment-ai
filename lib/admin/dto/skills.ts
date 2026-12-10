export type AdminPublishStatus = "DRAFT" | "LIVE";

export interface AdminSkillDTO {
  id: string;
  name: string;
  normalizedName: string;
  slug: string;
  groupName: string | null;
  areaOfInterestId: string | null;
  areaName: string | null;
  description: string | null;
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
  jobTitlesCount: number;
  questionsCount: number;
  libraryJdsCount: number;
}

export interface AdminSkillImpactDTO {
  jobTitlesCount: number;
  jobTitlesSample: Array<{ id: string; name: string }>;
  libraryJdsCount: number;
  candidateJdsCount: number;
  mcqQuestionsCount: number;
  codingQuestionsCount: number;
  ineligibleMcqQuestionsCount: number;
  ineligibleCodingQuestionsCount: number;
  activeAssessmentsCount: number;
  completedAssessmentsCount: number;
  requiresConfirmName: boolean;
  itemName: string;
}

export interface AdminSkillAuditEntryDTO {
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

export interface AdminSkillDetailDTO {
  skill: AdminSkillDTO;
  impact: AdminSkillImpactDTO;
  audit: AdminSkillAuditEntryDTO[];
}

export interface AdminSkillListResult {
  items: AdminSkillDTO[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface SimilarSkillMatchDTO {
  id: string;
  name: string;
  normalizedName: string;
  publishStatus: AdminPublishStatus;
  active: boolean;
  reason: "EDIT_DISTANCE" | "SUBSTRING";
}

export interface SimilarSkillsCheckResult {
  duplicateError: string | null;
  similar: SimilarSkillMatchDTO[];
}

export interface AdminJobTitleSkillDTO {
  id: string;
  jobTitleId: string;
  skillId: string;
  skillName: string;
  skillSlug: string;
  skillGroupName: string | null;
  skillPublishStatus: AdminPublishStatus;
  skillActive: boolean;
  isCore: boolean;
  weight: string;
}

export interface AdminJobTitleSkillsResult {
  jobTitleId: string;
  jobTitleUpdatedAt: string | null;
  items: AdminJobTitleSkillDTO[];
  warnings: string[];
}
