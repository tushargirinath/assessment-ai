import type {
  ImportOptions,
  ResolutionStatus,
  SmartEntityKind,
  SmartImportPlanDTO,
  SmartPlanAction,
  SmartPlanEntityOverride,
  SmartPlanItemDTO,
} from "@/lib/admin/dto/imports";
import {
  SKILL_ALIASES,
  compactSkillKey,
  normalizeSkillName,
} from "@/lib/skills/normalize";

export interface SmartImportCaps {
  skills: number;
  jobTitles: number;
  areas: number;
  categories: number;
}

function parseCapEnv(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function getSmartImportCaps(): SmartImportCaps {
  return {
    skills: parseCapEnv(process.env.IMPORT_MAX_NEW_SKILLS, 30),
    jobTitles: parseCapEnv(process.env.IMPORT_MAX_NEW_JOB_TITLES, 10),
    areas: parseCapEnv(process.env.IMPORT_MAX_NEW_AREAS, 5),
    categories: parseCapEnv(process.env.IMPORT_MAX_NEW_CATEGORIES, 1),
  };
}

const STOP_WORDS = new Set(["and", "the", "of"]);

/**
 * Normalizes a catalog/tag name for matching:
 * lowercase, trim, collapse spaces, replace `&` with `and`, strip punctuation.
 */
export function normalizeCatalogToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9+#\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Returns the set of meaningful words for word-order-independent matching,
 * ignoring "and", "the", "of".
 */
export function tokenWordSet(raw: string): Set<string> {
  const norm = normalizeCatalogToken(raw);
  if (!norm) return new Set();
  const words = norm
    .split(" ")
    .map((w) => w.trim())
    .filter((w) => w.length > 0 && !STOP_WORDS.has(w));
  return new Set(words);
}

export function sameWordSet(a: Set<string>, b: Set<string>): boolean {
  if (a.size === 0 || b.size === 0 || a.size !== b.size) return false;
  for (const w of a) {
    if (!b.has(w)) return false;
  }
  return true;
}

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) dp[j] = j;
  for (let i = 1; i <= m; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= n; j++) {
      const tmp = dp[j];
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + cost);
      prev = tmp;
    }
  }
  return dp[n];
}

export function isSimilarName(rawA: string, rawB: string): boolean {
  const a = normalizeCatalogToken(rawA);
  const b = normalizeCatalogToken(rawB);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a))) {
    return true;
  }
  if (a.length >= 5 && b.length >= 5 && levenshteinDistance(a, b) <= 2) {
    return true;
  }
  return false;
}

export interface CatalogCategorySnapshot {
  id: string;
  name: string;
  kind: "JOB_TRACK" | "TOPIC_TRACK";
  publishStatus: string;
  active: boolean;
  displayOrder: number;
}

export interface CatalogAreaSnapshot {
  id: string;
  name: string;
  categoryId: string;
  categoryName: string;
  categoryKind: "JOB_TRACK" | "TOPIC_TRACK";
  classification: "ROLE_BASED" | "GENERAL";
  publishStatus: string;
  active: boolean;
  displayOrder: number;
}

export interface CatalogJobTitleSnapshot {
  id: string;
  name: string;
  areaId: string;
  areaName: string;
  areaClassification: "ROLE_BASED" | "GENERAL";
  assessmentFlow: "BASIC_MCQ" | "BASIC_SKILLS_MCQ" | "CODING";
  publishStatus: string;
  active: boolean;
  createdBy: string | null;
}

export interface CatalogSkillSnapshot {
  id: string;
  name: string;
  normalizedName: string;
  publishStatus: string;
  active: boolean;
  groupName: string | null;
}

export interface CatalogSnapshot {
  categories: CatalogCategorySnapshot[];
  areas: CatalogAreaSnapshot[];
  jobTitles: CatalogJobTitleSnapshot[];
  skills: CatalogSkillSnapshot[];
}

export interface ObservedTagUsage {
  rawName: string;
  rowCount: number;
  coJobTitles: Set<string>;
  coAreas: Set<string>;
  coCategories: Set<string>;
  coSkills: Set<string>;
  coAssessmentTypes: Set<string>;
  coSkillGroups: Set<string>;
}

export interface EntityResolutionResult<T extends { id: string; name: string; active: boolean; publishStatus: string }> {
  rawName: string;
  status: ResolutionStatus;
  match?: T;
  compactCollision?: T;
  similarMatches: Array<{ item: T; score: number }>;
}

export function planItemKey(kind: SmartEntityKind, rawName: string): string {
  return `${kind}:${rawName.trim()}`;
}

export function parseAssessmentTypeCell(
  raw: string | undefined
): "BASIC_MCQ" | "BASIC_SKILLS_MCQ" | "CODING" | undefined {
  if (!raw) return undefined;
  const norm = normalizeCatalogToken(raw);
  if (!norm) return undefined;
  if (norm === "basic mcq" || norm === "basic_mcq" || norm === "basic") {
    return "BASIC_MCQ";
  }
  if (
    norm === "basic plus skills mcq" ||
    norm === "skills focused mcq" ||
    norm === "basic skills mcq" ||
    norm === "basic_skills_mcq"
  ) {
    return "BASIC_SKILLS_MCQ";
  }
  if (norm === "coding" || norm === "code") {
    return "CODING";
  }
  return undefined;
}

export function isCodingSupportedForSkills(skillNames: string[]): boolean {
  const joined = skillNames.map((s) => normalizeSkillName(s));
  return joined.some(
    (s) =>
      s === "python" ||
      s === "javascript" ||
      s === "js" ||
      s === "typescript" ||
      s === "node.js" ||
      s === "react"
  );
}

export function resolveSkillName(
  rawName: string,
  skills: CatalogSkillSnapshot[]
): EntityResolutionResult<CatalogSkillSnapshot> {
  const trimmed = rawName.trim().replace(/\s+/g, " ");
  const normSkill = normalizeSkillName(trimmed);
  const aliased = SKILL_ALIASES[normSkill] ?? normSkill;
  const normToken = normalizeCatalogToken(trimmed);
  const words = tokenWordSet(trimmed);
  const compact = compactSkillKey(trimmed);

  const activeFirst = [...skills].sort((a, b) => Number(b.active) - Number(a.active));

  // 1. Exact normalized match
  const exact = activeFirst.find(
    (s) =>
      s.normalizedName === normSkill ||
      normalizeSkillName(s.name) === normSkill ||
      normalizeCatalogToken(s.name) === normToken
  );
  if (exact) {
    if (!exact.active) {
      return { rawName: trimmed, status: "ARCHIVED_MATCH", match: exact, similarMatches: [] };
    }
    return { rawName: trimmed, status: "EXISTING", match: exact, similarMatches: [] };
  }

  // 2. Alias match
  if (aliased !== normSkill) {
    const aliasMatch = activeFirst.find(
      (s) => s.normalizedName === aliased || normalizeSkillName(s.name) === aliased
    );
    if (aliasMatch) {
      if (!aliasMatch.active) {
        return {
          rawName: trimmed,
          status: "ARCHIVED_MATCH",
          match: aliasMatch,
          similarMatches: [],
        };
      }
      return { rawName: trimmed, status: "ALIAS", match: aliasMatch, similarMatches: [] };
    }
  }

  // 3. Same words in different order
  const sameWordsMatch = activeFirst.find((s) => sameWordSet(words, tokenWordSet(s.name)));
  if (sameWordsMatch) {
    if (!sameWordsMatch.active) {
      return {
        rawName: trimmed,
        status: "ARCHIVED_MATCH",
        match: sameWordsMatch,
        similarMatches: [],
      };
    }
    return {
      rawName: trimmed,
      status: "SAME_WORDS",
      match: sameWordsMatch,
      similarMatches: [],
    };
  }

  // 4. Compact-key collision check
  const compactMatch = compact
    ? activeFirst.find((s) => compactSkillKey(s.name) === compact)
    : undefined;

  // 5. Similar matches (edit distance <= 2 on 5+ chars or containment on 4+ chars)
  const similarMatches: Array<{ item: CatalogSkillSnapshot; score: number }> = [];
  for (const s of activeFirst) {
    if (!s.active) continue;
    if (isSimilarName(trimmed, s.name) || (compact && compactSkillKey(s.name) === compact)) {
      const a = normalizeCatalogToken(trimmed);
      const b = normalizeCatalogToken(s.name);
      const maxLen = Math.max(a.length, b.length, 1);
      const dist = levenshteinDistance(a, b);
      const score = Math.round(Math.max(0.5, 1 - dist / maxLen) * 100) / 100;
      similarMatches.push({ item: s, score });
    }
  }
  similarMatches.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));

  if (compactMatch) {
    return {
      rawName: trimmed,
      status: compactMatch.active ? "SIMILAR" : "ARCHIVED_MATCH",
      match: compactMatch.active ? undefined : compactMatch,
      compactCollision: compactMatch,
      similarMatches: similarMatches.slice(0, 5),
    };
  }

  if (similarMatches.length > 0) {
    return {
      rawName: trimmed,
      status: "SIMILAR",
      similarMatches: similarMatches.slice(0, 5),
    };
  }

  return { rawName: trimmed, status: "NEW", similarMatches: [] };
}

export function resolveCatalogItemName<
  T extends { id: string; name: string; active: boolean; publishStatus: string },
>(
  rawName: string,
  items: T[],
  options?: { pathResolver?: (item: T) => string }
): EntityResolutionResult<T> {
  const trimmed = rawName.trim().replace(/\s+/g, " ");
  const activeFirst = [...items].sort((a, b) => Number(b.active) - Number(a.active));

  // Optional "Parent > Name" path match
  if (trimmed.includes(">") && options?.pathResolver) {
    const normPath = trimmed
      .split(">")
      .map((p) => p.trim())
      .join(" > ")
      .toLowerCase();
    const pathMatch = activeFirst.find(
      (i) => options.pathResolver!(i).toLowerCase() === normPath
    );
    if (pathMatch) {
      if (!pathMatch.active) {
        return {
          rawName: trimmed,
          status: "ARCHIVED_MATCH",
          match: pathMatch,
          similarMatches: [],
        };
      }
      return { rawName: trimmed, status: "EXISTING", match: pathMatch, similarMatches: [] };
    }
  }

  const normToken = normalizeCatalogToken(trimmed);
  const words = tokenWordSet(trimmed);

  // 1. Exact normalized match
  const exactMatches = activeFirst.filter(
    (i) =>
      i.name.trim().toLowerCase() === trimmed.toLowerCase() ||
      normalizeCatalogToken(i.name) === normToken
  );
  if (exactMatches.length === 1) {
    const exact = exactMatches[0];
    if (!exact.active) {
      return { rawName: trimmed, status: "ARCHIVED_MATCH", match: exact, similarMatches: [] };
    }
    return { rawName: trimmed, status: "EXISTING", match: exact, similarMatches: [] };
  }
  if (exactMatches.length > 1) {
    return {
      rawName: trimmed,
      status: "SIMILAR",
      similarMatches: exactMatches.map((item) => ({ item, score: 1 })),
    };
  }

  // 2. Same words in different order
  const sameWordsMatches = activeFirst.filter((i) =>
    sameWordSet(words, tokenWordSet(i.name))
  );
  if (sameWordsMatches.length === 1) {
    const m = sameWordsMatches[0];
    if (!m.active) {
      return { rawName: trimmed, status: "ARCHIVED_MATCH", match: m, similarMatches: [] };
    }
    return { rawName: trimmed, status: "SAME_WORDS", match: m, similarMatches: [] };
  }

  // 3. Similar matches
  const similarMatches: Array<{ item: T; score: number }> = [];
  for (const i of activeFirst) {
    if (!i.active) continue;
    if (isSimilarName(trimmed, i.name)) {
      const a = normalizeCatalogToken(trimmed);
      const b = normalizeCatalogToken(i.name);
      const maxLen = Math.max(a.length, b.length, 1);
      const dist = levenshteinDistance(a, b);
      const score = Math.round(Math.max(0.5, 1 - dist / maxLen) * 100) / 100;
      similarMatches.push({ item: i, score });
    }
  }
  similarMatches.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));

  if (similarMatches.length > 0) {
    return {
      rawName: trimmed,
      status: "SIMILAR",
      similarMatches: similarMatches.slice(0, 5),
    };
  }

  return { rawName: trimmed, status: "NEW", similarMatches: [] };
}

export interface BuildSmartPlanInput {
  snapshot: CatalogSnapshot;
  observed: {
    skills: Map<string, ObservedTagUsage>;
    areas: Map<string, ObservedTagUsage>;
    jobTitles: Map<string, ObservedTagUsage>;
    categories: Map<string, ObservedTagUsage>;
    hasStatusLive: boolean;
  };
  options: ImportOptions;
  adminRole: "ADMIN_FULL" | "ADMIN_ADD_ONLY";
  adminUserId: string;
  caps?: SmartImportCaps;
}

export function buildSmartImportPlan(input: BuildSmartPlanInput): SmartImportPlanDTO {
  const caps = input.caps ?? getSmartImportCaps();
  const decisions = input.options.planDecisions ?? {};
  const items: SmartPlanItemDTO[] = [];

  const resolvedCategoryByRaw = new Map<
    string,
    { id?: string; name: string; kind: "JOB_TRACK" | "TOPIC_TRACK"; isNew?: boolean }
  >();

  // 1. Categories (from optional Category column)
  for (const [rawName, usage] of input.observed.categories.entries()) {
    const key = planItemKey("CATEGORY", rawName);
    const override: SmartPlanEntityOverride | undefined = decisions[key];
    const res = resolveCatalogItemName(rawName, input.snapshot.categories);

    let selectedAction: SmartPlanAction = "CREATE";
    let group: SmartPlanItemDTO["group"] = "CREATE_NEW";
    let targetId: string | undefined;
    let targetName: string | undefined;
    let targetStatus: string | undefined;
    let targetActive: boolean | undefined;
    let needsDecisionKind: SmartPlanItemDTO["needsDecisionKind"];
    let blockedReason: string | undefined;
    let reason = `New category "${rawName}" will be created as Draft.`;

    if (override?.action === "IGNORE") {
      selectedAction = "IGNORE";
      group = "MAP_TO_EXISTING";
      reason = `Ignored category "${rawName}".`;
    } else if (override?.action === "MAP" && override.targetId) {
      const target = input.snapshot.categories.find((c) => c.id === override.targetId);
      if (target && target.active) {
        selectedAction = "MAP";
        group = "MAP_TO_EXISTING";
        targetId = target.id;
        targetName = target.name;
        targetStatus = target.publishStatus;
        targetActive = target.active;
        reason = `Mapped "${rawName}" to existing category "${target.name}".`;
      }
    } else if (override?.action === "RESTORE" && res.match && !res.match.active) {
      selectedAction = "RESTORE";
      group = "MAP_TO_EXISTING";
      targetId = res.match.id;
      targetName = res.match.name;
      targetStatus = res.match.publishStatus;
      targetActive = false;
      reason = `Restore archived category "${res.match.name}" as Draft.`;
    } else if (res.status === "EXISTING" && res.match) {
      selectedAction = "USE_EXISTING";
      group = "USE_EXISTING";
      targetId = res.match.id;
      targetName = res.match.name;
      targetStatus = res.match.publishStatus;
      targetActive = res.match.active;
      reason = `Exact match with existing category "${res.match.name}".`;
    } else if (res.status === "SAME_WORDS" && res.match) {
      selectedAction = "MAP";
      group = "MAP_TO_EXISTING";
      targetId = res.match.id;
      targetName = res.match.name;
      targetStatus = res.match.publishStatus;
      targetActive = res.match.active;
      reason = `Auto-mapped "${rawName}" to "${res.match.name}" (same words).`;
    } else if (res.status === "ARCHIVED_MATCH" && res.match) {
      selectedAction = "RESTORE";
      group = "NEEDS_DECISION";
      targetId = res.match.id;
      targetName = res.match.name;
      targetStatus = res.match.publishStatus;
      targetActive = false;
      needsDecisionKind = "ARCHIVED_MATCH";
      reason = `Category "${res.match.name}" is archived. Restore or map it.`;
    } else if (res.status === "SIMILAR" && !override?.createAnyway) {
      selectedAction = "MAP";
      group = "NEEDS_DECISION";
      needsDecisionKind = "SIMILAR";
      reason = `Similar to existing category "${res.similarMatches[0]?.item.name}". Confirm map or "Create anyway".`;
    }

    if (selectedAction === "CREATE" || selectedAction === "RESTORE") {
      if (targetId) {
        const cat = input.snapshot.categories.find((c) => c.id === targetId);
        resolvedCategoryByRaw.set(rawName, {
          id: targetId,
          name: targetName ?? rawName,
          kind: cat?.kind ?? "JOB_TRACK",
        });
      } else {
        resolvedCategoryByRaw.set(rawName, {
          name: rawName,
          kind: override?.categoryKind ?? "JOB_TRACK",
          isNew: true,
        });
      }
    } else if (targetId) {
      const cat = input.snapshot.categories.find((c) => c.id === targetId);
      resolvedCategoryByRaw.set(rawName, {
        id: targetId,
        name: targetName ?? rawName,
        kind: cat?.kind ?? "JOB_TRACK",
      });
    }

    items.push({
      key,
      entityKind: "CATEGORY",
      rawName,
      rowCount: usage.rowCount,
      resolutionStatus: res.status,
      group,
      selectedAction,
      targetId,
      targetName,
      targetStatus,
      targetActive,
      categoryKind: override?.categoryKind ?? "JOB_TRACK",
      reason,
      blockedReason,
      needsDecisionKind,
      suggestions: res.similarMatches.map((s) => ({
        id: s.item.id,
        name: s.item.name,
        status: s.item.publishStatus,
        active: s.item.active,
        score: s.score,
      })),
    });
  }

  // 2. Job titles first (because job title decides the area!)
  const resolvedJtByRaw = new Map<
    string,
    {
      action: SmartPlanAction;
      existing?: CatalogJobTitleSnapshot;
      isNew?: boolean;
      newName?: string;
    }
  >();

  for (const [rawName, usage] of input.observed.jobTitles.entries()) {
    const key = planItemKey("JOB_TITLE", rawName);
    const override = decisions[key];
    const legacyMap = input.options.jobTitleMappings?.[rawName];
    const res = resolveCatalogItemName(rawName, input.snapshot.jobTitles, {
      pathResolver: (j) => `${j.areaName} > ${j.name}`,
    });

    let selectedAction: SmartPlanAction = "CREATE";
    let group: SmartPlanItemDTO["group"] = "CREATE_NEW";
    let targetId: string | undefined;
    let targetName: string | undefined;
    let targetStatus: string | undefined;
    let targetActive: boolean | undefined;
    let needsDecisionKind: SmartPlanItemDTO["needsDecisionKind"];
    let reason = `New job title "${rawName}" will be created as Draft.`;

    if (override?.action === "IGNORE" || legacyMap?.action === "IGNORE") {
      selectedAction = "IGNORE";
      group = "MAP_TO_EXISTING";
      reason = `Ignored job title "${rawName}".`;
    } else if (
      (override?.action === "MAP" && override.targetId) ||
      (legacyMap?.action === "MAP" && legacyMap.targetId)
    ) {
      const mId = override?.targetId ?? (legacyMap?.action === "MAP" ? legacyMap.targetId : "");
      const target = input.snapshot.jobTitles.find((j) => j.id === mId);
      if (target && target.active) {
        selectedAction = "MAP";
        group = "MAP_TO_EXISTING";
        targetId = target.id;
        targetName = target.name;
        targetStatus = target.publishStatus;
        targetActive = target.active;
        reason = `Mapped "${rawName}" to existing job title "${target.name}".`;
        resolvedJtByRaw.set(rawName, { action: "MAP", existing: target });
      }
    } else if (override?.action === "RESTORE" && res.match && !res.match.active) {
      selectedAction = "RESTORE";
      group = "MAP_TO_EXISTING";
      targetId = res.match.id;
      targetName = res.match.name;
      targetStatus = res.match.publishStatus;
      targetActive = false;
      reason = `Restore archived job title "${res.match.name}" as Draft.`;
      resolvedJtByRaw.set(rawName, { action: "RESTORE", existing: res.match });
    } else if (res.status === "EXISTING" && res.match) {
      selectedAction = "USE_EXISTING";
      group = "USE_EXISTING";
      targetId = res.match.id;
      targetName = res.match.name;
      targetStatus = res.match.publishStatus;
      targetActive = res.match.active;
      reason = `Existing job title "${res.match.name}" in "${res.match.areaName}".`;
      resolvedJtByRaw.set(rawName, { action: "USE_EXISTING", existing: res.match });
    } else if (res.status === "SAME_WORDS" && res.match) {
      selectedAction = "MAP";
      group = "MAP_TO_EXISTING";
      targetId = res.match.id;
      targetName = res.match.name;
      targetStatus = res.match.publishStatus;
      targetActive = res.match.active;
      reason = `Auto-mapped "${rawName}" to "${res.match.name}" (same words).`;
      resolvedJtByRaw.set(rawName, { action: "MAP", existing: res.match });
    } else if (res.status === "ARCHIVED_MATCH" && res.match) {
      selectedAction = "RESTORE";
      group = "NEEDS_DECISION";
      targetId = res.match.id;
      targetName = res.match.name;
      targetStatus = res.match.publishStatus;
      targetActive = false;
      needsDecisionKind = "ARCHIVED_MATCH";
      reason = `Job title "${res.match.name}" is archived. Restore or map it.`;
      resolvedJtByRaw.set(rawName, { action: "RESTORE", existing: res.match });
    } else if (res.status === "SIMILAR" && !override?.createAnyway) {
      selectedAction = "MAP";
      group = "NEEDS_DECISION";
      needsDecisionKind = "SIMILAR";
      reason = `Similar to existing job title "${res.similarMatches[0]?.item.name}". Confirm map or "Create anyway".`;
    } else {
      resolvedJtByRaw.set(rawName, { action: "CREATE", isNew: true, newName: rawName });
    }

    const coSkills = Array.from(usage.coSkills);
    const parsedFlow =
      override?.assessmentFlow ??
      parseAssessmentTypeCell(Array.from(usage.coAssessmentTypes)[0]) ??
      "BASIC_SKILLS_MCQ";
    const safeFlow =
      parsedFlow === "CODING" && !isCodingSupportedForSkills(coSkills)
        ? "BASIC_SKILLS_MCQ"
        : parsedFlow;

    items.push({
      key,
      entityKind: "JOB_TITLE",
      rawName,
      rowCount: usage.rowCount,
      resolutionStatus: res.status,
      group,
      selectedAction,
      targetId,
      targetName,
      targetStatus,
      targetActive,
      parentId: override?.parentId,
      assessmentFlow: selectedAction === "CREATE" ? safeFlow : undefined,
      reason,
      needsDecisionKind,
      suggestions: res.similarMatches.map((s) => ({
        id: s.item.id,
        name: s.item.name,
        status: s.item.publishStatus,
        active: s.item.active,
        extra: s.item.areaName,
        score: s.score,
      })),
    });
  }

  // 3. Areas (respecting existing job title's real area)
  const resolvedAreaByRaw = new Map<
    string,
    { action: SmartPlanAction; existing?: CatalogAreaSnapshot; isNew?: boolean }
  >();

  for (const [rawName, usage] of input.observed.areas.entries()) {
    const key = planItemKey("AREA", rawName);
    const override = decisions[key];
    const legacyMap = input.options.areaMappings?.[rawName];
    const res = resolveCatalogItemName(rawName, input.snapshot.areas, {
      pathResolver: (a) => `${a.categoryName} > ${a.name}`,
    });

    // Check if all co-occurring job titles resolve to an existing job title
    const existingCoJts = Array.from(usage.coJobTitles)
      .map((jtRaw) => resolvedJtByRaw.get(jtRaw)?.existing)
      .filter((j): j is CatalogJobTitleSnapshot => Boolean(j));

    let selectedAction: SmartPlanAction = "CREATE";
    let group: SmartPlanItemDTO["group"] = "CREATE_NEW";
    let targetId: string | undefined;
    let targetName: string | undefined;
    let targetStatus: string | undefined;
    let targetActive: boolean | undefined;
    let parentId: string | undefined;
    let parentLabel: string | undefined;
    let needsDecisionKind: SmartPlanItemDTO["needsDecisionKind"];
    let reason = `New area "${rawName}" will be created as Draft.`;

    if (override?.action === "IGNORE" || legacyMap?.action === "IGNORE") {
      selectedAction = "IGNORE";
      group = "MAP_TO_EXISTING";
      reason = `Ignored area tag "${rawName}".`;
    } else if (
      (override?.action === "MAP" && override.targetId) ||
      (legacyMap?.action === "MAP" && legacyMap.targetId)
    ) {
      const mId = override?.targetId ?? (legacyMap?.action === "MAP" ? legacyMap.targetId : "");
      const target = input.snapshot.areas.find((a) => a.id === mId);
      if (target && target.active) {
        selectedAction = "MAP";
        group = "MAP_TO_EXISTING";
        targetId = target.id;
        targetName = target.name;
        targetStatus = target.publishStatus;
        targetActive = target.active;
        reason = `Mapped "${rawName}" to existing area "${target.name}".`;
        resolvedAreaByRaw.set(rawName, { action: "MAP", existing: target });
      }
    } else if (override?.action === "RESTORE" && res.match && !res.match.active) {
      selectedAction = "RESTORE";
      group = "MAP_TO_EXISTING";
      targetId = res.match.id;
      targetName = res.match.name;
      targetStatus = res.match.publishStatus;
      targetActive = false;
      reason = `Restore archived area "${res.match.name}" as Draft.`;
      resolvedAreaByRaw.set(rawName, { action: "RESTORE", existing: res.match });
    } else if (res.status === "EXISTING" && res.match) {
      selectedAction = "USE_EXISTING";
      group = "USE_EXISTING";
      targetId = res.match.id;
      targetName = res.match.name;
      targetStatus = res.match.publishStatus;
      targetActive = res.match.active;
      reason = `Existing area "${res.match.name}" (${res.match.categoryName}).`;
      resolvedAreaByRaw.set(rawName, { action: "USE_EXISTING", existing: res.match });
    } else if (res.status === "SAME_WORDS" && res.match) {
      selectedAction = "MAP";
      group = "MAP_TO_EXISTING";
      targetId = res.match.id;
      targetName = res.match.name;
      targetStatus = res.match.publishStatus;
      targetActive = res.match.active;
      reason = `Auto-mapped "${rawName}" to "${res.match.name}" (same words).`;
      resolvedAreaByRaw.set(rawName, { action: "MAP", existing: res.match });
    } else if (
      existingCoJts.length > 0 &&
      override?.action !== "CREATE"
    ) {
      // Hierarchy rule: Job title decides the area!
      const jtArea = input.snapshot.areas.find((a) => a.id === existingCoJts[0].areaId);
      if (jtArea) {
        selectedAction = "USE_JOB_TITLE_AREA";
        group = "MAP_TO_EXISTING";
        targetId = jtArea.id;
        targetName = jtArea.name;
        targetStatus = jtArea.publishStatus;
        targetActive = jtArea.active;
        reason = `Use job title's area "${jtArea.name}" (from "${existingCoJts[0].name}") instead of creating "${rawName}".`;
        resolvedAreaByRaw.set(rawName, { action: "USE_JOB_TITLE_AREA", existing: jtArea });
      }
    } else if (res.status === "ARCHIVED_MATCH" && res.match) {
      selectedAction = "RESTORE";
      group = "NEEDS_DECISION";
      targetId = res.match.id;
      targetName = res.match.name;
      targetStatus = res.match.publishStatus;
      targetActive = false;
      needsDecisionKind = "ARCHIVED_MATCH";
      reason = `Area "${res.match.name}" is archived. Restore or map it.`;
    } else if (res.status === "SIMILAR" && !override?.createAnyway) {
      selectedAction = "MAP";
      group = "NEEDS_DECISION";
      needsDecisionKind = "SIMILAR";
      reason = `Similar to existing area "${res.similarMatches[0]?.item.name}". Confirm map or "Create anyway".`;
    } else {
      // NEW area: resolve parent category
      const coCatRaw = Array.from(usage.coCategories)[0];
      const coCat = coCatRaw ? resolvedCategoryByRaw.get(coCatRaw) : undefined;
      if (override?.parentId) {
        const cat = input.snapshot.categories.find((c) => c.id === override.parentId);
        if (cat) {
          parentId = cat.id;
          parentLabel = cat.name;
        }
      } else if (coCat) {
        parentId = coCat.id;
        parentLabel = coCat.name;
      } else if (input.options.defaultCategoryIdForNewAreas) {
        const cat = input.snapshot.categories.find(
          (c) => c.id === input.options.defaultCategoryIdForNewAreas
        );
        if (cat) {
          parentId = cat.id;
          parentLabel = cat.name;
        }
      } else if (res.similarMatches.length > 0) {
        const simArea = res.similarMatches[0].item;
        parentId = simArea.categoryId;
        parentLabel = simArea.categoryName;
      } else if (input.snapshot.categories.some((c) => c.active && c.kind === "JOB_TRACK")) {
        // Needs category dropdown selection in Plan
        group = "NEEDS_DECISION";
        needsDecisionKind = "MISSING_CATEGORY_FOR_NEW_AREA";
        reason = `Choose a parent category for new area "${rawName}".`;
      }
      if (parentLabel && !needsDecisionKind) {
        reason = `New area "${rawName}" will be created as Draft under "${parentLabel}".`;
      }
      resolvedAreaByRaw.set(rawName, { action: "CREATE", isNew: true });
    }

    items.push({
      key,
      entityKind: "AREA",
      rawName,
      rowCount: usage.rowCount,
      resolutionStatus: res.status,
      group,
      selectedAction,
      targetId,
      targetName,
      targetStatus,
      targetActive,
      parentId,
      parentLabel,
      reason,
      needsDecisionKind,
      suggestions: res.similarMatches.map((s) => ({
        id: s.item.id,
        name: s.item.name,
        status: s.item.publishStatus,
        active: s.item.active,
        extra: s.item.categoryName,
        score: s.score,
      })),
    });
  }

  // Post-process NEW job titles for parent area & GENERAL-area check (Amendment 4)
  for (const item of items) {
    if (item.entityKind !== "JOB_TITLE" || item.selectedAction !== "CREATE") continue;
    const usage = input.observed.jobTitles.get(item.rawName);
    const coAreaRaw = usage ? Array.from(usage.coAreas)[0] : undefined;
    const override = decisions[item.key];

    if (override?.parentId) {
      const explicitArea = input.snapshot.areas.find((a) => a.id === override.parentId);
      if (explicitArea) {
        item.parentId = explicitArea.id;
        item.parentLabel = `${explicitArea.categoryName} > ${explicitArea.name}`;
        if (explicitArea.classification === "GENERAL") {
          item.group = "NEEDS_DECISION";
          item.needsDecisionKind = "GENERAL_AREA_FOR_NEW_JOB_TITLE";
          item.reason = `"${explicitArea.name}" is a General (topic-track) area. Choose a role-based area, create a new role-based area, or ignore this job title tag.`;
        } else {
          item.reason = `New job title "${item.rawName}" will be created as Draft under "${explicitArea.name}".`;
        }
        continue;
      }
    }

    if (coAreaRaw) {
      const resolvedArea = resolvedAreaByRaw.get(coAreaRaw);
      if (resolvedArea?.existing) {
        item.parentId = resolvedArea.existing.id;
        item.parentLabel = `${resolvedArea.existing.categoryName} > ${resolvedArea.existing.name}`;
        if (resolvedArea.existing.classification === "GENERAL") {
          item.group = "NEEDS_DECISION";
          item.needsDecisionKind = "GENERAL_AREA_FOR_NEW_JOB_TITLE";
          item.reason = `"${resolvedArea.existing.name}" is a General (topic-track) area. Choose a role-based area, create a new role-based area, or ignore this job title tag.`;
        } else {
          item.reason = `New job title "${item.rawName}" will be created as Draft under "${resolvedArea.existing.name}".`;
        }
      } else if (resolvedArea?.isNew) {
        item.parentLabel = `${coAreaRaw} (new area)`;
        item.reason = `New job title "${item.rawName}" will be created as Draft under new area "${coAreaRaw}".`;
      }
    } else if (!item.parentId) {
      item.group = "NEEDS_DECISION";
      item.needsDecisionKind = "GENERAL_AREA_FOR_NEW_JOB_TITLE";
      item.reason = `Choose a role-based area for new job title "${item.rawName}".`;
    }
  }

  // 4. Skills
  for (const [rawName, usage] of input.observed.skills.entries()) {
    const key = planItemKey("SKILL", rawName);
    const override = decisions[key];
    const legacyMap = input.options.skillMappings?.[rawName];
    const res = resolveSkillName(rawName, input.snapshot.skills);

    let selectedAction: SmartPlanAction = "CREATE";
    let group: SmartPlanItemDTO["group"] = "CREATE_NEW";
    let targetId: string | undefined;
    let targetName: string | undefined;
    let targetStatus: string | undefined;
    let targetActive: boolean | undefined;
    let needsDecisionKind: SmartPlanItemDTO["needsDecisionKind"];
    let blockedReason: string | undefined;
    let reason = `New skill "${rawName}" will be created as Draft.`;

    if (override?.action === "IGNORE" || legacyMap?.action === "IGNORE") {
      selectedAction = "IGNORE";
      group = "MAP_TO_EXISTING";
      reason = `Ignored skill tag "${rawName}".`;
    } else if (
      (override?.action === "MAP" && override.targetId) ||
      (legacyMap?.action === "MAP" && legacyMap.targetId)
    ) {
      const mId = override?.targetId ?? (legacyMap?.action === "MAP" ? legacyMap.targetId : "");
      const target = input.snapshot.skills.find((s) => s.id === mId);
      if (target && target.active) {
        selectedAction = "MAP";
        group = "MAP_TO_EXISTING";
        targetId = target.id;
        targetName = target.name;
        targetStatus = target.publishStatus;
        targetActive = target.active;
        reason = `Mapped "${rawName}" to existing skill "${target.name}".`;
      }
    } else if (override?.action === "RESTORE" && res.match && !res.match.active) {
      selectedAction = "RESTORE";
      group = "MAP_TO_EXISTING";
      targetId = res.match.id;
      targetName = res.match.name;
      targetStatus = res.match.publishStatus;
      targetActive = false;
      reason = `Restore archived skill "${res.match.name}" as Draft.`;
    } else if (res.status === "EXISTING" && res.match) {
      selectedAction = "USE_EXISTING";
      group = "USE_EXISTING";
      targetId = res.match.id;
      targetName = res.match.name;
      targetStatus = res.match.publishStatus;
      targetActive = res.match.active;
      reason = `Exact match with existing skill "${res.match.name}".`;
    } else if (res.status === "ALIAS" && res.match) {
      selectedAction = "MAP";
      group = "MAP_TO_EXISTING";
      targetId = res.match.id;
      targetName = res.match.name;
      targetStatus = res.match.publishStatus;
      targetActive = res.match.active;
      reason = `Alias matched "${rawName}" to "${res.match.name}".`;
    } else if (res.status === "SAME_WORDS" && res.match) {
      selectedAction = "MAP";
      group = "MAP_TO_EXISTING";
      targetId = res.match.id;
      targetName = res.match.name;
      targetStatus = res.match.publishStatus;
      targetActive = res.match.active;
      reason = `Auto-mapped "${rawName}" to "${res.match.name}" (same words).`;
    } else if (res.status === "ARCHIVED_MATCH" && res.match) {
      selectedAction = "RESTORE";
      group = "NEEDS_DECISION";
      targetId = res.match.id;
      targetName = res.match.name;
      targetStatus = res.match.publishStatus;
      targetActive = false;
      needsDecisionKind = "ARCHIVED_MATCH";
      reason = `Skill "${res.match.name}" is archived. Restore or map it.`;
    } else if (res.compactCollision) {
      selectedAction = "MAP";
      group = "NEEDS_DECISION";
      needsDecisionKind = "COMPACT_COLLISION";
      blockedReason = `Skill "${rawName}" collides with existing skill "${res.compactCollision.name}". Map to it instead.`;
      reason = blockedReason;
    } else if (res.status === "SIMILAR" && !override?.createAnyway && legacyMap?.action !== "CREATE") {
      selectedAction = "MAP";
      group = "NEEDS_DECISION";
      needsDecisionKind = "SIMILAR";
      reason = `Similar to existing skill "${res.similarMatches[0]?.item.name}". Confirm map or "Create anyway".`;
    }

    const skillGroup =
      override?.skillGroup?.trim() ||
      Array.from(usage.coSkillGroups)[0] ||
      undefined;

    items.push({
      key,
      entityKind: "SKILL",
      rawName,
      rowCount: usage.rowCount,
      resolutionStatus: res.status,
      group,
      selectedAction,
      targetId,
      targetName,
      targetStatus,
      targetActive,
      skillGroup: selectedAction === "CREATE" ? skillGroup : undefined,
      reason,
      blockedReason,
      needsDecisionKind,
      suggestions: res.similarMatches.map((s) => ({
        id: s.item.id,
        name: s.item.name,
        status: s.item.publishStatus,
        active: s.item.active,
        score: s.score,
      })),
    });
  }

  // 5. Enforce new-entity caps per import
  const newCounts = {
    skills: 0,
    jobTitles: 0,
    areas: 0,
    categories: 0,
  };
  for (const item of items) {
    if (item.selectedAction !== "CREATE") continue;
    if (item.entityKind === "SKILL") {
      newCounts.skills++;
      if (newCounts.skills > caps.skills) {
        item.group = "NEEDS_DECISION";
        item.needsDecisionKind = "CAP_EXCEEDED";
        item.blockedReason = `Exceeds cap of ${caps.skills} new skills per import.`;
      }
    } else if (item.entityKind === "JOB_TITLE") {
      newCounts.jobTitles++;
      if (newCounts.jobTitles > caps.jobTitles) {
        item.group = "NEEDS_DECISION";
        item.needsDecisionKind = "CAP_EXCEEDED";
        item.blockedReason = `Exceeds cap of ${caps.jobTitles} new job titles per import.`;
      }
    } else if (item.entityKind === "AREA") {
      newCounts.areas++;
      if (newCounts.areas > caps.areas) {
        item.group = "NEEDS_DECISION";
        item.needsDecisionKind = "CAP_EXCEEDED";
        item.blockedReason = `Exceeds cap of ${caps.areas} new areas per import.`;
      }
    } else if (item.entityKind === "CATEGORY") {
      newCounts.categories++;
      if (newCounts.categories > caps.categories) {
        item.group = "NEEDS_DECISION";
        item.needsDecisionKind = "CAP_EXCEEDED";
        item.blockedReason = `Exceeds cap of ${caps.categories} new categories per import.`;
      }
    }
  }

  // 6. Skill linking permission & default rule
  const jtItems = items.filter((i) => i.entityKind === "JOB_TITLE" && i.selectedAction !== "IGNORE");
  const hasExistingLiveJt = jtItems.some((i) => i.targetStatus === "LIVE");
  const hasNewOrDraftJt = jtItems.some(
    (i) =>
      i.selectedAction === "CREATE" ||
      (i.targetId && i.targetStatus === "DRAFT")
  );
  const hasForeignDraftJt = jtItems.some((i) => {
    if (!i.targetId || i.targetStatus !== "DRAFT") return false;
    const jt = input.snapshot.jobTitles.find((j) => j.id === i.targetId);
    return Boolean(jt && jt.createdBy !== input.adminUserId);
  });

  const canLinkSkillsToSelectedJobTitles =
    input.adminRole === "ADMIN_FULL" || (!hasExistingLiveJt && !hasForeignDraftJt);

  const defaultLinkSkills =
    canLinkSkillsToSelectedJobTitles && hasNewOrDraftJt && !hasExistingLiveJt;

  const linkSkillsToJobTitles =
    input.options.linkSkillsToJobTitles !== undefined
      ? Boolean(input.options.linkSkillsToJobTitles && canLinkSkillsToSelectedJobTitles)
      : defaultLinkSkills;

  const linkSkillsExplanation = !canLinkSkillsToSelectedJobTitles
    ? "Add-only admins cannot link new skills to existing Live job titles or another admin's draft."
    : hasExistingLiveJt
    ? "Off by default for existing Live job titles so their live skill pool is not changed unexpectedly."
    : "On by default for new or draft job titles (marks the first skill of each new job title as core).";

  const useExistingCount = items.filter((i) => i.group === "USE_EXISTING").length;
  const mapToExistingCount = items.filter((i) => i.group === "MAP_TO_EXISTING").length;
  const createNewCount = items.filter((i) => i.group === "CREATE_NEW").length;
  const needsDecisionCount = items.filter((i) => i.group === "NEEDS_DECISION").length;
  const isAllAutomatic = needsDecisionCount === 0;

  const parts: string[] = [];
  if (useExistingCount > 0) parts.push(`use ${useExistingCount} existing`);
  if (mapToExistingCount > 0) parts.push(`map ${mapToExistingCount}`);
  if (createNewCount > 0) parts.push(`create ${createNewCount} new`);
  if (needsDecisionCount > 0) parts.push(`${needsDecisionCount} need your decision`);
  const summaryText =
    parts.length > 0
      ? `We will ${parts.join(", ")}.`
      : "No catalog tags to resolve.";

  const defaultCat = input.options.defaultCategoryIdForNewAreas
    ? input.snapshot.categories.find(
        (c) => c.id === input.options.defaultCategoryIdForNewAreas
      )
    : undefined;

  return {
    useExistingCount,
    mapToExistingCount,
    createNewCount,
    needsDecisionCount,
    isAllAutomatic,
    summaryText,
    items,
    linkSkillsToJobTitles,
    linkSkillsExplanation,
    canLinkSkillsToSelectedJobTitles,
    defaultCategoryIdForNewAreas: defaultCat?.id,
    defaultCategoryLabel: defaultCat?.name,
    statusLivePreselectsPublish:
      input.adminRole === "ADMIN_FULL" && input.observed.hasStatusLive,
    caps: {
      skills: { count: newCounts.skills, max: caps.skills },
      jobTitles: { count: newCounts.jobTitles, max: caps.jobTitles },
      areas: { count: newCounts.areas, max: caps.areas },
      categories: { count: newCounts.categories, max: caps.categories },
    },
  };
}
