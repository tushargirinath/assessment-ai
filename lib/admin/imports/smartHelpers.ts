import type {
  ImportOptions,
  SmartImportPlanDTO,
  SmartPlanItemDTO,
} from "@/lib/admin/dto/imports";
import {
  type CatalogSnapshot,
  type ObservedTagUsage,
  planItemKey,
} from "@/lib/admin/imports/resolve";
import { normalizeCatalogName, normalizeSkillDisplayName } from "@/lib/admin/slug";

export interface TagLookupMaps {
  skillByRaw: Map<string, SmartPlanItemDTO>;
  areaByRaw: Map<string, SmartPlanItemDTO>;
  jobTitleByRaw: Map<string, SmartPlanItemDTO>;
  categoryByRaw: Map<string, SmartPlanItemDTO>;
}

export function indexSmartPlanByRaw(plan: SmartImportPlanDTO): TagLookupMaps {
  const skillByRaw = new Map<string, SmartPlanItemDTO>();
  const areaByRaw = new Map<string, SmartPlanItemDTO>();
  const jobTitleByRaw = new Map<string, SmartPlanItemDTO>();
  const categoryByRaw = new Map<string, SmartPlanItemDTO>();

  for (const item of plan.items) {
    if (item.entityKind === "SKILL") skillByRaw.set(item.rawName, item);
    else if (item.entityKind === "AREA") areaByRaw.set(item.rawName, item);
    else if (item.entityKind === "JOB_TITLE") jobTitleByRaw.set(item.rawName, item);
    else if (item.entityKind === "CATEGORY") categoryByRaw.set(item.rawName, item);
  }

  return { skillByRaw, areaByRaw, jobTitleByRaw, categoryByRaw };
}

export function getOrCreateObserved(
  map: Map<string, ObservedTagUsage>,
  rawName: string
): ObservedTagUsage {
  const trimmed = rawName.trim().replace(/\s+/g, " ");
  let entry = map.get(trimmed);
  if (!entry) {
    entry = {
      rawName: trimmed,
      rowCount: 0,
      coJobTitles: new Set(),
      coAreas: new Set(),
      coCategories: new Set(),
      coSkills: new Set(),
      coAssessmentTypes: new Set(),
      coSkillGroups: new Set(),
    };
    map.set(trimmed, entry);
  }
  return entry;
}

export function validateNewEntityName(
  entityKind: "CATEGORY" | "AREA" | "JOB_TITLE" | "SKILL",
  rawName: string
): string | null {
  try {
    if (entityKind === "SKILL") {
      normalizeSkillDisplayName(rawName);
    } else {
      normalizeCatalogName(rawName);
    }
    return null;
  } catch (err: unknown) {
    return err instanceof Error ? err.message : `Invalid ${entityKind.toLowerCase()} name "${rawName}".`;
  }
}

/**
 * Re-validates user-supplied planDecisions against the current database snapshot.
 * Rejects forged IDs, archived targets (except RESTORE), or invalid parents.
 */
export function validatePlanDecisionsAgainstSnapshot(
  options: ImportOptions,
  snapshot: CatalogSnapshot
): string | null {
  const decisions = options.planDecisions ?? {};
  const catById = new Map(snapshot.categories.map((c) => [c.id, c]));
  const areaById = new Map(snapshot.areas.map((a) => [a.id, a]));
  const jtById = new Map(snapshot.jobTitles.map((j) => [j.id, j]));
  const skillById = new Map(snapshot.skills.map((s) => [s.id, s]));

  if (options.defaultCategoryIdForNewAreas) {
    const cat = catById.get(options.defaultCategoryIdForNewAreas);
    if (!cat || !cat.active) {
      return "Selected default category for new areas does not exist or is archived.";
    }
  }

  for (const [key, dec] of Object.entries(decisions)) {
    const [kind] = key.split(":", 1);
    if (dec.action === "MAP" && dec.targetId) {
      if (kind === "CATEGORY") {
        const c = catById.get(dec.targetId);
        if (!c || !c.active) return `Invalid category target in plan (${key}).`;
      } else if (kind === "AREA") {
        const a = areaById.get(dec.targetId);
        if (!a || !a.active) return `Invalid area target in plan (${key}).`;
      } else if (kind === "JOB_TITLE") {
        const j = jtById.get(dec.targetId);
        if (!j || !j.active || j.areaClassification !== "ROLE_BASED") {
          return `Invalid role-based job title target in plan (${key}).`;
        }
      } else if (kind === "SKILL") {
        const s = skillById.get(dec.targetId);
        if (!s || !s.active) return `Invalid skill target in plan (${key}).`;
      }
    }

    if (dec.parentId) {
      if (kind === "AREA") {
        const c = catById.get(dec.parentId);
        if (!c || !c.active) return `Invalid parent category for area (${key}).`;
      } else if (kind === "JOB_TITLE") {
        const a = areaById.get(dec.parentId);
        if (!a || !a.active || a.classification !== "ROLE_BASED") {
          return `Invalid role-based parent area for job title (${key}).`;
        }
      }
    }
  }

  // Also validate legacy mapping IDs if present
  for (const [raw, m] of Object.entries(options.skillMappings ?? {})) {
    if (m.action === "MAP") {
      const s = skillById.get(m.targetId);
      if (!s || !s.active) return `Invalid skill mapping target for "${raw}".`;
    }
  }
  for (const [raw, m] of Object.entries(options.areaMappings ?? {})) {
    if (m.action === "MAP") {
      const a = areaById.get(m.targetId);
      if (!a || !a.active) return `Invalid area mapping target for "${raw}".`;
    }
  }
  for (const [raw, m] of Object.entries(options.jobTitleMappings ?? {})) {
    if (m.action === "MAP") {
      const j = jtById.get(m.targetId);
      if (!j || !j.active || j.areaClassification !== "ROLE_BASED") {
        return `Invalid job title mapping target for "${raw}".`;
      }
    }
  }

  void planItemKey;
  return null;
}
