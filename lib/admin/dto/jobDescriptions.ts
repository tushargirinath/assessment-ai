export type ExperienceBand = "0-2" | "2-5" | "5+";
export type ExperienceLevel = "JUNIOR" | "MID" | "SENIOR";
export type AdminJdOrigin = "MANUAL" | "AI";
export type AdminPublishStatus = "DRAFT" | "LIVE";

export interface AdminJdSkillChipDTO {
  id: string;
  name: string;
  slug: string;
  groupName: string | null;
  publishStatus: AdminPublishStatus;
  active: boolean;
}

export interface AdminJobDescriptionDTO {
  id: string;
  jobTitleId: string;
  jobTitleName: string;
  jobTitleSlug: string;
  jobTitlePublishStatus: AdminPublishStatus;
  jobTitleActive: boolean;
  areaId: string;
  areaName: string;
  areaPublishStatus: AdminPublishStatus;
  areaActive: boolean;
  categoryId: string;
  categoryName: string;
  categoryPublishStatus: AdminPublishStatus;
  categoryActive: boolean;
  title: string;
  content: string;
  experienceBand: ExperienceBand;
  experienceBandLabel: string;
  experienceLevel: ExperienceLevel;
  origin: AdminJdOrigin;
  originLabel: string;
  isDefault: boolean;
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
  createdAt: string;
  skills: AdminJdSkillChipDTO[];
  assessmentsUsedCount: number;
}

export interface AdminJdReadinessIssueDTO {
  code: string;
  severity: "BLOCKER" | "WARNING";
  message: string;
}

export interface AdminJdReadinessDTO {
  canPublish: boolean;
  issues: AdminJdReadinessIssueDTO[];
}

export interface AdminJdAuditEntryDTO {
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

export interface AdminJobDescriptionDetailDTO {
  jd: AdminJobDescriptionDTO;
  readiness: AdminJdReadinessDTO;
  audit: AdminJdAuditEntryDTO[];
}

export interface AdminJobDescriptionListGroup {
  band: ExperienceBand;
  bandLabel: string;
  items: AdminJobDescriptionDTO[];
}

export interface AdminJdSuggestSkillsResult {
  matchedSkills: AdminJdSkillChipDTO[];
  aiMatchedSkills: AdminJdSkillChipDTO[];
  proposedSkills: Array<{
    name: string;
    reason: string;
  }>;
  budget: {
    usedToday: number;
    dailyLimit: number;
    remainingToday: number;
    rateLimitPer10Min: number;
    resetAt: string;
  };
}
