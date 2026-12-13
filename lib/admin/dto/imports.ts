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

export interface ImportOptions {
  skipDuplicates: boolean;
  createMissingSkills: boolean;
  useAiForUnmatched?: boolean;
  defaultJobTitleId?: string;
  shuffleOptions?: boolean;
  skillMappings?: Record<string, SkillMappingChoice>;
  areaMappings?: Record<string, CatalogMappingChoice>;
  jobTitleMappings?: Record<string, CatalogMappingChoice>;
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
  rows: ImportRowResultDTO[];
}

export interface ImportCommitResultDTO {
  jobId: string;
  kind: ImportKind;
  createdCount: number;
  skippedCount: number;
  changedSincePreviewCount: number;
  skillsCreatedCount: number;
  aiMatchedRowsCount: number;
  aiWarningCount: number;
  shuffledOptions: boolean;
  createdIds: string[];
  filterUrl: string;
}

export interface ImportUndoResultDTO {
  jobId: string;
  deletedRowsCount: number;
  deletedSkillsCount: number;
  keptRows: Array<{ id: string; reason: string }>;
  keptSkills: Array<{ id: string; name: string; reason: string }>;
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
    skippedDuplicates?: number;
    nearDuplicateCapped?: boolean;
    unknownColumns?: string[];
    appliedMappings?: {
      skills?: Record<string, SkillMappingChoice>;
      areas?: Record<string, CatalogMappingChoice>;
      jobTitles?: Record<string, CatalogMappingChoice>;
    };
    shuffledOptions?: boolean;
    errorMessage?: string;
  } | null;
}
