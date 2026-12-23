import {
  SKILL_ALIASES,
  compactSkillKey,
  normalizeSkillName,
} from "@/lib/skills/normalize";
import {
  isSimilarName,
  levenshteinDistance,
  normalizeCatalogToken,
  sameWordSet,
  tokenWordSet,
  type CatalogAreaSnapshot,
  type CatalogJobTitleSnapshot,
  type CatalogSkillSnapshot,
} from "@/lib/admin/imports/resolve";

export type SaveAsMode = "FOLLOW_FILE" | "ALWAYS_DRAFT" | "ALWAYS_LIVE";
export type ShuffleMode = "AUTO" | "ON" | "OFF";

export type QuickMatchStatus =
  | "EXISTING"
  | "ALIAS"
  | "SAME_WORDS"
  | "TYPO"
  | "ARCHIVED_MATCH"
  | "SIMILAR"
  | "COMPACT_COLLISION"
  | "NEW";

export interface QuickEntityMatch<T extends { id: string; name: string; active: boolean; publishStatus: string }> {
  rawName: string;
  status: QuickMatchStatus;
  match?: T;
  similarTo?: T;
  /** True when created item must stay DRAFT and be listed under "Please review" */
  needsReview: boolean;
}

export function getLiveMaxProblemRate(): number {
  const raw = process.env.IMPORT_LIVE_MAX_PROBLEM_RATE;
  if (!raw) return 0.2;
  const parsed = Number.parseFloat(raw.trim());
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) return 0.2;
  return parsed;
}

/**
 * Pure answer auto-fixer:
 * - Accepts "A", "b", "A)", "Option C", "c.", etc.
 * - Accepts exact (trimmed, case-insensitive) text of one of the 4 options.
 */
export function autoFixAnswerCell(
  rawAnswer: string,
  options: { A: string; B: string; C: string; D: string }
): { letter: "A" | "B" | "C" | "D" | null; autoFixed: boolean; note?: string } {
  const trimmed = rawAnswer.trim();
  if (!trimmed) return { letter: null, autoFixed: false };

  const upper = trimmed.toUpperCase();
  if (upper === "A" || upper === "B" || upper === "C" || upper === "D") {
    const fixed = trimmed !== upper;
    return {
      letter: upper,
      autoFixed: fixed,
      note: fixed ? `Normalized answer letter "${trimmed}" to "${upper}".` : undefined,
    };
  }

  const prefixMatch = upper.match(/^(?:OPTION\s+|CHOICE\s+)?([ABCD])(?:\)|\.|:|-|\s*$)/);
  if (prefixMatch) {
    return {
      letter: prefixMatch[1] as "A" | "B" | "C" | "D",
      autoFixed: true,
      note: `Auto-fixed answer "${trimmed}" to "${prefixMatch[1]}".`,
    };
  }

  // Match answer text against option texts (trimmed, collapsed whitespace, case-insensitive)
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  const target = norm(trimmed);
  for (const key of ["A", "B", "C", "D"] as const) {
    if (options[key] && norm(options[key]) === target) {
      return {
        letter: key,
        autoFixed: true,
        note: `Matched answer text to option ${key}.`,
      };
    }
  }

  return { letter: null, autoFixed: false };
}

/**
 * One-click skill matching:
 * - EXISTING, ALIAS, SAME_WORDS, TYPO (edit distance 1 on 6+ chars): auto-mapped.
 * - ARCHIVED_MATCH: restore archived item as DRAFT.
 * - COMPACT_COLLISION / SIMILAR (edit distance 2 or containment): created as DRAFT, needsReview=true.
 * - NEW: created cleanly.
 */
export function resolveQuickSkillMatch(
  rawName: string,
  skills: CatalogSkillSnapshot[]
): QuickEntityMatch<CatalogSkillSnapshot> {
  const trimmed = rawName.trim().replace(/\s+/g, " ");
  const normSkill = normalizeSkillName(trimmed);
  const aliased = SKILL_ALIASES[normSkill] ?? normSkill;
  const normToken = normalizeCatalogToken(trimmed);
  const words = tokenWordSet(trimmed);
  const compact = compactSkillKey(trimmed);

  const activeFirst = [...skills].sort((a, b) => Number(b.active) - Number(a.active));

  const exact = activeFirst.find(
    (s) =>
      s.normalizedName === normSkill ||
      normalizeSkillName(s.name) === normSkill ||
      normalizeCatalogToken(s.name) === normToken
  );
  if (exact) {
    if (!exact.active) {
      return { rawName: trimmed, status: "ARCHIVED_MATCH", match: exact, needsReview: true };
    }
    return { rawName: trimmed, status: "EXISTING", match: exact, needsReview: false };
  }

  if (aliased !== normSkill) {
    const aliasMatch = activeFirst.find(
      (s) => s.normalizedName === aliased || normalizeSkillName(s.name) === aliased
    );
    if (aliasMatch) {
      if (!aliasMatch.active) {
        return { rawName: trimmed, status: "ARCHIVED_MATCH", match: aliasMatch, needsReview: true };
      }
      return { rawName: trimmed, status: "ALIAS", match: aliasMatch, needsReview: false };
    }
  }

  const sameWordsMatch = activeFirst.find((s) => sameWordSet(words, tokenWordSet(s.name)));
  if (sameWordsMatch) {
    if (!sameWordsMatch.active) {
      return { rawName: trimmed, status: "ARCHIVED_MATCH", match: sameWordsMatch, needsReview: true };
    }
    return { rawName: trimmed, status: "SAME_WORDS", match: sameWordsMatch, needsReview: false };
  }

  const compactMatch = compact
    ? activeFirst.find((s) => compactSkillKey(s.name) === compact)
    : undefined;
  if (compactMatch) {
    if (!compactMatch.active) {
      return { rawName: trimmed, status: "ARCHIVED_MATCH", match: compactMatch, needsReview: true };
    }
    return {
      rawName: trimmed,
      status: "COMPACT_COLLISION",
      similarTo: compactMatch,
      needsReview: true,
    };
  }

  // TYPO: edit distance === 1 on normalized names of 6+ chars (only if unambiguous single match)
  if (normToken.length >= 6) {
    const typoMatches = activeFirst.filter((s) => {
      if (!s.active) return false;
      const sn = normalizeCatalogToken(s.name);
      return sn.length >= 6 && levenshteinDistance(normToken, sn) === 1;
    });
    if (typoMatches.length === 1) {
      return {
        rawName: trimmed,
        status: "TYPO",
        match: typoMatches[0],
        needsReview: false,
      };
    }
  }

  const similar = activeFirst.find((s) => s.active && isSimilarName(trimmed, s.name));
  if (similar) {
    return {
      rawName: trimmed,
      status: "SIMILAR",
      similarTo: similar,
      needsReview: true,
    };
  }

  return { rawName: trimmed, status: "NEW", needsReview: false };
}

/**
 * One-click catalog item matching for Category, Area, and Job title.
 */
export function resolveQuickCatalogMatch<
  T extends { id: string; name: string; active: boolean; publishStatus: string },
>(
  rawName: string,
  items: T[],
  options?: { pathResolver?: (item: T) => string }
): QuickEntityMatch<T> {
  const trimmed = rawName.trim().replace(/\s+/g, " ");
  const activeFirst = [...items].sort((a, b) => Number(b.active) - Number(a.active));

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
      return pathMatch.active
        ? { rawName: trimmed, status: "EXISTING", match: pathMatch, needsReview: false }
        : { rawName: trimmed, status: "ARCHIVED_MATCH", match: pathMatch, needsReview: true };
    }
  }

  const normToken = normalizeCatalogToken(trimmed);
  const words = tokenWordSet(trimmed);

  const exactMatches = activeFirst.filter(
    (i) =>
      i.name.trim().toLowerCase() === trimmed.toLowerCase() ||
      normalizeCatalogToken(i.name) === normToken
  );
  if (exactMatches.length === 1) {
    const exact = exactMatches[0];
    return exact.active
      ? { rawName: trimmed, status: "EXISTING", match: exact, needsReview: false }
      : { rawName: trimmed, status: "ARCHIVED_MATCH", match: exact, needsReview: true };
  }

  const sameWordsMatches = activeFirst.filter((i) => sameWordSet(words, tokenWordSet(i.name)));
  if (sameWordsMatches.length === 1) {
    const m = sameWordsMatches[0];
    return m.active
      ? { rawName: trimmed, status: "SAME_WORDS", match: m, needsReview: false }
      : { rawName: trimmed, status: "ARCHIVED_MATCH", match: m, needsReview: true };
  }

  if (normToken.length >= 6) {
    const typoMatches = activeFirst.filter((i) => {
      if (!i.active) return false;
      const inorm = normalizeCatalogToken(i.name);
      return inorm.length >= 6 && levenshteinDistance(normToken, inorm) === 1;
    });
    if (typoMatches.length === 1) {
      return { rawName: trimmed, status: "TYPO", match: typoMatches[0], needsReview: false };
    }
  }

  const similar = activeFirst.find((i) => i.active && isSimilarName(trimmed, i.name));
  if (similar) {
    return { rawName: trimmed, status: "SIMILAR", similarTo: similar, needsReview: true };
  }

  return { rawName: trimmed, status: "NEW", needsReview: false };
}

export interface RowPublishDecisionInput {
  adminRole: "ADMIN_FULL" | "ADMIN_ADD_ONLY";
  saveAsMode: SaveAsMode;
  fileStatusLive: boolean;
  rowKind: "MCQ" | "CODING" | "JOB_DESCRIPTION";
  qualityGateForcedDraft: boolean;
  skills: Array<{
    name: string;
    willBeLive: boolean;
    needsReview?: boolean;
  }>;
}

/**
 * Single pure decision rule for whether an imported row goes LIVE or stays DRAFT.
 */
export function decideRowPublishStatus(input: RowPublishDecisionInput): {
  publishStatus: "LIVE" | "DRAFT";
  reason?: string;
  blockingSkillName?: string;
} {
  if (input.adminRole !== "ADMIN_FULL") {
    return {
      publishStatus: "DRAFT",
      reason: "Add-only admins always save imports as drafts.",
    };
  }

  const wantsLive =
    input.saveAsMode === "ALWAYS_LIVE" ||
    (input.saveAsMode === "FOLLOW_FILE" && input.fileStatusLive);

  if (!wantsLive) {
    return { publishStatus: "DRAFT" };
  }

  if (input.qualityGateForcedDraft) {
    return {
      publishStatus: "DRAFT",
      reason: "Saved as draft because the import quality gate triggered.",
    };
  }

  if (input.rowKind === "CODING") {
    return {
      publishStatus: "DRAFT",
      reason: "Coding questions are saved as drafts until verified in the code runner.",
    };
  }

  const blockingSkill = input.skills.find((s) => !s.willBeLive || s.needsReview);
  if (blockingSkill) {
    return {
      publishStatus: "DRAFT",
      reason: blockingSkill.needsReview
        ? `Skill "${blockingSkill.name}" needs review (saved as draft).`
        : `Skill "${blockingSkill.name}" is still a draft.`,
      blockingSkillName: blockingSkill.name,
    };
  }

  return { publishStatus: "LIVE" };
}

export interface QualityGateInput {
  totalNonBlankRows: number;
  skippedCount: number;
  autoFixedCount: number;
  mcqCount: number;
  answerCounts: Record<"A" | "B" | "C" | "D", number>;
  maxProblemRate?: number;
}

/**
 * Quality gate (Amendment 1):
 * Forces the ENTIRE import to DRAFT if:
 * - (skipped + autoFixed) / totalNonBlankRows > IMPORT_LIVE_MAX_PROBLEM_RATE (default 0.2), OR
 * - one correct-answer letter > 70% in a file of 20+ MCQ rows.
 */
export function evaluateQuickQualityGate(input: QualityGateInput): {
  forcedDraft: boolean;
  reasons: string[];
} {
  const maxRate = input.maxProblemRate ?? getLiveMaxProblemRate();
  const reasons: string[] = [];

  if (input.totalNonBlankRows > 0) {
    const problemCount = input.skippedCount + input.autoFixedCount;
    const rate = problemCount / input.totalNonBlankRows;
    if (rate > maxRate) {
      reasons.push(
        `${Math.round(rate * 100)}% of rows (${problemCount} of ${input.totalNonBlankRows}) were skipped or auto-fixed, above the ${Math.round(maxRate * 100)}% threshold for going live automatically.`
      );
    }
  }

  if (input.mcqCount >= 20) {
    for (const k of ["A", "B", "C", "D"] as const) {
      const share = input.answerCounts[k] / input.mcqCount;
      if (share > 0.7) {
        reasons.push(
          `Option ${k} is the correct answer in ${Math.round(share * 100)}% of MCQs (over 70%), so the import was saved as drafts for review.`
        );
        break;
      }
    }
  }

  return {
    forcedDraft: reasons.length > 0,
    reasons,
  };
}

/**
 * Infers the category ID for a NEW area from:
 * 1. Explicit Category column match
 * 2. User's chosen defaultCategoryId
 * 3. Category of a similarly named or co-occurring job title's area
 */
export function inferCategoryIdForNewArea(params: {
  explicitCategoryId?: string;
  chosenCategoryId?: string;
  similarArea?: CatalogAreaSnapshot;
  coJobTitles: CatalogJobTitleSnapshot[];
}): string | undefined {
  if (params.explicitCategoryId) return params.explicitCategoryId;
  if (params.chosenCategoryId) return params.chosenCategoryId;
  if (params.similarArea?.categoryId) return params.similarArea.categoryId;
  if (params.coJobTitles.length > 0) {
    return undefined;
  }
  return undefined;
}
