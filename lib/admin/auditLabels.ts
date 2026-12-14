export const AUDIT_ENTITY_TYPE_LABELS: Record<string, string> = {
  CATEGORY: "Category",
  AREA: "Area",
  JOB_TITLE: "Job title",
  SKILL: "Skill",
  JOB_DESCRIPTION: "Job description",
  QUESTION: "MCQ question",
  CODING_QUESTION: "Coding question",
  IMPORT_JOB: "Import job",
  ADMIN: "Admin",
  AUDIT_LOG: "Audit log",
  COVERAGE_REPORT: "Coverage report",
  BULK_SQL: "Bulk SQL",
};

export const AUDIT_ACTION_LABELS: Record<string, string> = {
  // Categories
  CATEGORY_CREATE: "Created category",
  CATEGORY_UPDATE: "Updated category",
  CATEGORY_PUBLISH: "Published category",
  CATEGORY_UNPUBLISH: "Unpublished category",
  CATEGORY_ARCHIVE: "Archived category",
  CATEGORY_RESTORE: "Restored category",
  CATEGORY_DELETE: "Deleted category",
  CATEGORY_MOVE: "Reordered category",

  // Areas
  AREA_CREATE: "Created area",
  AREA_UPDATE: "Updated area",
  AREA_PUBLISH: "Published area",
  AREA_UNPUBLISH: "Unpublished area",
  AREA_ARCHIVE: "Archived area",
  AREA_RESTORE: "Restored area",
  AREA_DELETE: "Deleted area",
  AREA_MOVE: "Reordered area",

  // Job titles
  JOB_TITLE_CREATE: "Created job title",
  JOB_TITLE_UPDATE: "Updated job title",
  JOB_TITLE_PUBLISH: "Published job title",
  JOB_TITLE_UNPUBLISH: "Unpublished job title",
  JOB_TITLE_ARCHIVE: "Archived job title",
  JOB_TITLE_RESTORE: "Restored job title",
  JOB_TITLE_DELETE: "Deleted job title",
  JOB_TITLE_SKILLS_UPDATE: "Updated job title skills",
  PUBLISH_PACKAGE: "Published role package",

  // Skills
  SKILL_CREATE: "Created skill",
  SKILL_UPDATE: "Updated skill",
  SKILL_PUBLISH: "Published skill",
  SKILL_UNPUBLISH: "Unpublished skill",
  SKILL_ARCHIVE: "Archived skill",
  SKILL_RESTORE: "Restored skill",
  SKILL_DELETE: "Deleted skill",

  // Job descriptions
  JOB_DESCRIPTION_CREATE: "Created job description",
  JOB_DESCRIPTION_UPDATE: "Updated job description",
  JOB_DESCRIPTION_PUBLISH: "Published job description",
  JOB_DESCRIPTION_UNPUBLISH: "Unpublished job description",
  JOB_DESCRIPTION_ARCHIVE: "Archived job description",
  JOB_DESCRIPTION_RESTORE: "Restored job description",
  JOB_DESCRIPTION_SET_DEFAULT: "Set default job description",
  JOB_DESCRIPTION_DUPLICATE: "Duplicated job description",
  JOB_DESCRIPTION_DELETE: "Deleted job description",
  JD_SKILLS_UPDATE: "Updated job description skills",

  // Generic / Questions / Imports / Admins / Audit
  CREATE: "Created",
  UPDATE: "Updated",
  VERIFY: "Verified",
  PUBLISH: "Published",
  UNPUBLISH: "Unpublished",
  ARCHIVE: "Archived",
  RESTORE: "Restored",
  DELETE: "Deleted",
  IMPORT: "Imported",
  UNDO: "Undid import",
  EXPORT: "Exported",
};

const GENERIC_VERB_PREFIXES = new Set([
  "CREATE",
  "UPDATE",
  "VERIFY",
  "PUBLISH",
  "UNPUBLISH",
  "ARCHIVE",
  "RESTORE",
  "DELETE",
  "IMPORT",
  "EXPORT",
]);

export function getEntityTypeLabel(entityType: string): string {
  return AUDIT_ENTITY_TYPE_LABELS[entityType] ?? entityType;
}

export function getAuditActionLabel(action: string, entityType?: string): string {
  if (action === "UNDO" && entityType === "IMPORT_JOB") {
    return "Undid import";
  }
  const direct = AUDIT_ACTION_LABELS[action];
  if (direct) {
    if (GENERIC_VERB_PREFIXES.has(action) && entityType) {
      const entityLabel = getEntityTypeLabel(entityType).toLowerCase();
      return `${direct} ${entityLabel}`;
    }
    return direct;
  }
  return action;
}

export const AUDIT_FILTER_ENTITY_TYPES: Array<{ value: string; label: string }> = [
  { value: "CATEGORY", label: "Category" },
  { value: "AREA", label: "Area" },
  { value: "JOB_TITLE", label: "Job title" },
  { value: "SKILL", label: "Skill" },
  { value: "JOB_DESCRIPTION", label: "Job description" },
  { value: "QUESTION", label: "MCQ question" },
  { value: "CODING_QUESTION", label: "Coding question" },
  { value: "IMPORT_JOB", label: "Import job" },
  { value: "ADMIN", label: "Admin" },
  { value: "AUDIT_LOG", label: "Audit log" },
  { value: "BULK_SQL", label: "Bulk SQL" },
];

export const AUDIT_FILTER_ACTIONS: Array<{ value: string; label: string }> = [
  { value: "CREATE", label: "Created (generic)" },
  { value: "UPDATE", label: "Updated (generic)" },
  { value: "PUBLISH", label: "Published (generic)" },
  { value: "UNPUBLISH", label: "Unpublished (generic)" },
  { value: "ARCHIVE", label: "Archived (generic)" },
  { value: "RESTORE", label: "Restored (generic)" },
  { value: "DELETE", label: "Deleted (generic)" },
  { value: "VERIFY", label: "Verified coding question" },
  { value: "IMPORT", label: "Imported" },
  { value: "UNDO", label: "Undid import" },
  { value: "EXPORT", label: "Exported audit log" },
  { value: "CATEGORY_CREATE", label: "Created category" },
  { value: "CATEGORY_UPDATE", label: "Updated category" },
  { value: "CATEGORY_PUBLISH", label: "Published category" },
  { value: "CATEGORY_UNPUBLISH", label: "Unpublished category" },
  { value: "CATEGORY_ARCHIVE", label: "Archived category" },
  { value: "CATEGORY_RESTORE", label: "Restored category" },
  { value: "CATEGORY_DELETE", label: "Deleted category" },
  { value: "CATEGORY_MOVE", label: "Reordered category" },
  { value: "AREA_CREATE", label: "Created area" },
  { value: "AREA_UPDATE", label: "Updated area" },
  { value: "AREA_PUBLISH", label: "Published area" },
  { value: "AREA_UNPUBLISH", label: "Unpublished area" },
  { value: "AREA_ARCHIVE", label: "Archived area" },
  { value: "AREA_RESTORE", label: "Restored area" },
  { value: "AREA_DELETE", label: "Deleted area" },
  { value: "AREA_MOVE", label: "Reordered area" },
  { value: "JOB_TITLE_CREATE", label: "Created job title" },
  { value: "JOB_TITLE_UPDATE", label: "Updated job title" },
  { value: "JOB_TITLE_PUBLISH", label: "Published job title" },
  { value: "JOB_TITLE_UNPUBLISH", label: "Unpublished job title" },
  { value: "JOB_TITLE_ARCHIVE", label: "Archived job title" },
  { value: "JOB_TITLE_RESTORE", label: "Restored job title" },
  { value: "JOB_TITLE_DELETE", label: "Deleted job title" },
  { value: "JOB_TITLE_SKILLS_UPDATE", label: "Updated job title skills" },
  { value: "SKILL_CREATE", label: "Created skill" },
  { value: "SKILL_UPDATE", label: "Updated skill" },
  { value: "SKILL_PUBLISH", label: "Published skill" },
  { value: "SKILL_UNPUBLISH", label: "Unpublished skill" },
  { value: "SKILL_ARCHIVE", label: "Archived skill" },
  { value: "SKILL_RESTORE", label: "Restored skill" },
  { value: "SKILL_DELETE", label: "Deleted skill" },
  { value: "JOB_DESCRIPTION_CREATE", label: "Created job description" },
  { value: "JOB_DESCRIPTION_UPDATE", label: "Updated job description" },
  { value: "JOB_DESCRIPTION_PUBLISH", label: "Published job description" },
  { value: "JOB_DESCRIPTION_UNPUBLISH", label: "Unpublished job description" },
  { value: "JOB_DESCRIPTION_ARCHIVE", label: "Archived job description" },
  { value: "JOB_DESCRIPTION_RESTORE", label: "Restored job description" },
  { value: "JOB_DESCRIPTION_SET_DEFAULT", label: "Set default job description" },
  { value: "JOB_DESCRIPTION_DUPLICATE", label: "Duplicated job description" },
  { value: "JOB_DESCRIPTION_DELETE", label: "Deleted job description" },
  { value: "JD_SKILLS_UPDATE", label: "Updated job description skills" },
];
