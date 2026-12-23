export type ImportKind = "MCQ" | "CODING" | "JOB_DESCRIPTION" | "QUESTIONS";

export type ImportJobStatus = "VALIDATED" | "COMMITTED" | "FAILED" | "UNDONE";

export type ImportRowStatus = "VALID" | "WARNING" | "ERROR" | "SKIPPED";

export type SkillMappingChoice =
  | { action: "MAP"; targetId: string }
  | { action: "CREATE" }
  | { action: "IGNORE" };

export type CatalogMappingChoice =
  | { action: "MAP"; targetId: string }
  | { action: "IGNORE" };

export type SmartEntityKind = "CATEGORY" | "AREA" | "JOB_TITLE" | "SKILL";

export type ResolutionStatus =
  | "EXISTING"
  | "ALIAS"
  | "SAME_WORDS"
  | "SIMILAR"
  | "ARCHIVED_MATCH"
  | "NEW";

export type SmartPlanAction =
  | "USE_EXISTING"
  | "MAP"
  | "CREATE"
  | "RESTORE"
  | "IGNORE"
  | "USE_JOB_TITLE_AREA";

export interface SmartPlanEntityOverride {
  action: SmartPlanAction;
  targetId?: string;
  createAnyway?: boolean;
  parentId?: string;
  parentNewName?: string;
  assessmentFlow?: "BASIC_MCQ" | "BASIC_SKILLS_MCQ" | "CODING";
  categoryKind?: "JOB_TRACK" | "TOPIC_TRACK";
  skillGroup?: string;
}

export interface ImportRowOverrideDTO {
  rowNumber: number;
  questionText: string;
  optionA: string;
  optionB: string;
  optionC: string;
  optionD: string;
  correctOption: "A" | "B" | "C" | "D";
  difficulty: "EASY" | "MEDIUM" | "HARD";
}

export interface SmartPlanItemDTO {
  key: string;
  entityKind: SmartEntityKind;
  rawName: string;
  rowCount: number;
  resolutionStatus: ResolutionStatus;
  group: "USE_EXISTING" | "MAP_TO_EXISTING" | "CREATE_NEW" | "NEEDS_DECISION";
  selectedAction: SmartPlanAction;
  targetId?: string;
  targetName?: string;
  targetStatus?: string;
  targetActive?: boolean;
  parentId?: string;
  parentLabel?: string;
  assessmentFlow?: "BASIC_MCQ" | "BASIC_SKILLS_MCQ" | "CODING";
  categoryKind?: "JOB_TRACK" | "TOPIC_TRACK";
  skillGroup?: string;
  reason: string;
  blockedReason?: string;
  needsDecisionKind?:
    | "SIMILAR"
    | "ARCHIVED_MATCH"
    | "AREA_MISMATCH_WITH_JOB_TITLE"
    | "GENERAL_AREA_FOR_NEW_JOB_TITLE"
    | "MISSING_CATEGORY_FOR_NEW_AREA"
    | "CAP_EXCEEDED"
    | "COMPACT_COLLISION";
  suggestions: Array<{
    id: string;
    name: string;
    status?: string;
    active?: boolean;
    extra?: string;
    score: number;
  }>;
}

export interface SmartImportPlanDTO {
  useExistingCount: number;
  mapToExistingCount: number;
  createNewCount: number;
  needsDecisionCount: number;
  isAllAutomatic: boolean;
  summaryText: string;
  items: SmartPlanItemDTO[];
  linkSkillsToJobTitles: boolean;
  linkSkillsExplanation: string;
  canLinkSkillsToSelectedJobTitles: boolean;
  defaultCategoryIdForNewAreas?: string;
  defaultCategoryLabel?: string;
  statusLivePreselectsPublish: boolean;
  caps: {
    skills: { count: number; max: number };
    jobTitles: { count: number; max: number };
    areas: { count: number; max: number };
    categories: { count: number; max: number };
  };
}

export interface ImportOptions {
  skipDuplicates: boolean;
  createMissingSkills: boolean;
  useAiForUnmatched?: boolean;
  defaultJobTitleId?: string;
  shuffleOptions?: boolean;
  skillMappings?: Record<string, SkillMappingChoice>;
  areaMappings?: Record<string, CatalogMappingChoice>;
  jobTitleMappings?: Record<string, CatalogMappingChoice>;
  planDecisions?: Record<string, SmartPlanEntityOverride>;
  defaultCategoryIdForNewAreas?: string;
  linkSkillsToJobTitles?: boolean;
}

export interface ImportRowResultDTO {
  rowNumber: number;
  status: ImportRowStatus;
  externalRef?: string;
  preview: Record<string, string>;
  resolvedSkills: string[];
  missingSkills: string[];
  errors: string[];
  warnings: string[];
}

export interface UnresolvedTagItemDTO {
  rawName: string;
  rowCount: number;
  suggestions: Array<{ id: string; name: string; score: number }>;
}

export interface AnswerBalanceSummaryDTO {
  mcqCount: number;
  counts: Record<"A" | "B" | "C" | "D", number>;
  shares: Record<"A" | "B" | "C" | "D", number>;
  longestCorrectCount: number;
  longestCorrectShare: number;
  warnings: string[];
  recommendShuffle: boolean;
}

export interface ImportValidationSummaryDTO {
  jobId: string;
  kind: ImportKind;
  fileName: string;
  fileHash: string;
  totalRows: number;
  validRows: number;
  warningRows: number;
  errorRows: number;
  skippedDuplicates: number;
  skillsToCreate: Array<{ name: string; normalizedName: string }>;
  missingRequiredColumns: string[];
  foundColumns?: string[];
  requiredColumns?: string[];
  suggestedTemplate?: "standard" | "team";
  unknownColumns: string[];
  nearDuplicateCapped: boolean;
  unresolvedNames?: {
    skills: UnresolvedTagItemDTO[];
    areas: UnresolvedTagItemDTO[];
    jobTitles: UnresolvedTagItemDTO[];
  };
  answerBalance?: AnswerBalanceSummaryDTO;
  smartPlan?: SmartImportPlanDTO;
  overrideCount?: number;
  rows: ImportRowResultDTO[];
}

export interface ImportCommitResultDTO {
  jobId: string;
  kind: ImportKind;
  createdCount: number;
  skippedCount: number;
  changedSincePreviewCount: number;
  skillsCreatedCount: number;
  categoriesCreatedCount?: number;
  areasCreatedCount?: number;
  jobTitlesCreatedCount?: number;
  linksCreatedCount?: number;
  aiMatchedRowsCount: number;
  aiWarningCount: number;
  shuffledOptions: boolean;
  createdIds: string[];
  createdEntitiesSummary?: Array<{
    entityType: "CATEGORY" | "AREA" | "JOB_TITLE" | "SKILL";
    id: string;
    name: string;
  }>;
  statusLivePreselectsPublish?: boolean;
  filterUrl: string;
}

export interface ImportPublishEntityDTO {
  entityType: "CATEGORY" | "AREA" | "JOB_TITLE" | "SKILL" | "QUESTION" | "CODING_QUESTION" | "JOB_DESCRIPTION";
  id: string;
  name: string;
  currentStatus: string;
}

export interface ImportPublishPreviewDTO {
  jobId: string;
  canPublish: boolean;
  blockedReason?: string;
  entitiesToPublish: ImportPublishEntityDTO[];
  alreadyLiveCount: number;
  newlyPublishedJobTitles: Array<{
    id: string;
    name: string;
    readinessState: "READY" | "USABLE" | "NOT_READY";
    reasons: string[];
  }>;
  requiresForceConfirm: boolean;
  filterUrl: string;
}

export interface ImportPublishResultDTO {
  jobId: string;
  publishedCount: number;
  categoriesPublished: number;
  areasPublished: number;
  jobTitlesPublished: number;
  skillsPublished: number;
  questionsPublished: number;
  jdsPublished: number;
  filterUrl: string;
}

export interface ImportUndoResultDTO {
  jobId: string;
  deletedRowsCount: number;
  deletedSkillsCount: number;
  deletedCategoriesCount?: number;
  deletedAreasCount?: number;
  deletedJobTitlesCount?: number;
  keptRows: Array<{ id: string; reason: string }>;
  keptSkills: Array<{ id: string; name: string; reason: string }>;
  keptEntities?: Array<{ entityType: string; id: string; name: string; reason: string }>;
}

export interface ImportJobListItemDTO {
  id: string;
  kind: ImportKind;
  fileName: string;
  status: ImportJobStatus;
  totalRows: number;
  validRows: number;
  errorRows: number;
  createdCount: number;
  adminUserId: string;
  adminLabel: string;
  createdAt: string;
  committedAt: string | null;
}

export interface ImportJobDetailDTO extends ImportJobListItemDTO {
  fileHash: string;
  options: ImportOptions;
  summary: {
    rows?: ImportRowResultDTO[];
    skillsToCreate?: Array<{ name: string; normalizedName: string }>;
    createdSkillIds?: string[];
    createdEntities?: {
      categoryIds: string[];
      areaIds: string[];
      jobTitleIds: string[];
      skillIds: string[];
    };
    usedEntities?: {
      categoryIds: string[];
      areaIds: string[];
      jobTitleIds: string[];
      skillIds: string[];
    };
    rowOverrides?: Record<string, ImportRowOverrideDTO>;
    skippedDuplicates?: number;
    nearDuplicateCapped?: boolean;
    unknownColumns?: string[];
    appliedMappings?: {
      skills?: Record<string, SkillMappingChoice>;
      areas?: Record<string, CatalogMappingChoice>;
      jobTitles?: Record<string, CatalogMappingChoice>;
    };
    smartPlan?: SmartImportPlanDTO;
    shuffledOptions?: boolean;
    errorMessage?: string;
  } | null;
}
