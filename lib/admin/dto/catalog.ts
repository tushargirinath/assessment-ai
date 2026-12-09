export type AdminCategoryKind = "JOB_TRACK" | "TOPIC_TRACK";
export type AdminPublishStatus = "DRAFT" | "LIVE";

export interface AdminCategoryDTO {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  displayOrder: number;
  kind: AdminCategoryKind;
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
  areasCount: number;
  liveAreasCount: number;
  draftAreasCount: number;
  areas?: AdminAreaDTO[];
}

export interface AdminAreaDTO {
  id: string;
  categoryId: string;
  categoryName?: string;
  categoryKind?: AdminCategoryKind;
  categoryPublishStatus?: AdminPublishStatus;
  categoryActive?: boolean;
  name: string;
  slug: string;
  assessmentClassification: "GENERAL" | "ROLE_BASED";
  description: string | null;
  displayOrder: number;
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
  liveJobTitlesCount: number;
  questionsCount: number;
  liveQuestionsCount: number;
  skillsCount: number;
}

export interface AdminCatalogImpactDTO {
  childAreasCount: number;
  liveChildAreasCount: number;
  jobTitlesCount: number;
  liveJobTitlesCount: number;
  liveQuestionsCount: number;
  libraryJdsCount: number;
  activeAssessmentsCount: number;
  requiresConfirmName: boolean;
  itemName: string;
}

export interface AdminAuditEntryDTO {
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
