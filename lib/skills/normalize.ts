/**
 * Canonical Skill Normalizer & Deterministic Text Matcher
 *
 * Rules:
 * - Whole-word, case-insensitive matching (\b...\b).
 * - Aliases apply ONLY when the target canonical skill exists in the skills table.
 * - Do NOT match very short or ambiguous names (e.g., 'R', 'C', 'Go', 'JS')
 *   from deterministic matching on their own; let the LLM evaluate those in context.
 */

// Ambiguous or single/two-letter terms excluded from deterministic free-text matching
export const AMBIGUOUS_DETERMINISTIC_EXCLUSIONS = new Set([
  "r",
  "c",
  "go",
  "js",
  "ts",
  "ai",
  "ml",
  "ui",
  "ux",
  "it",
  "hr",
  "qa",
  "pm",
  "os",
  "db",
]);

/**
 * Standard alias dictionary mapping variations to canonical normalized_name values.
 */
export const SKILL_ALIASES: Record<string, string> = {
  // Frontend
  reactjs: "react",
  "react.js": "react",
  "react js": "react",
  reactnative: "react native",
  "react native": "react native",
  vuejs: "vue.js",
  "vue.js": "vue.js",
  "vue js": "vue.js",
  angularjs: "angular",
  "angular.js": "angular",
  "angular js": "angular",
  nextjs: "next.js",
  "next.js": "next.js",
  "next js": "next.js",
  typescript: "typescript",
  javascript: "javascript",
  html5: "html5",
  css3: "css3",
  tailwind: "tailwind css",
  tailwindcss: "tailwind css",
  "tailwind css": "tailwind css",

  // Backend & Runtime
  nodejs: "node.js",
  "node.js": "node.js",
  "node js": "node.js",
  node: "node.js",
  expressjs: "express.js",
  "express.js": "express.js",
  "express js": "express.js",
  nestjs: "nestjs",
  "nest.js": "nestjs",
  django: "django",
  fastapi: "fastapi",
  flask: "flask",
  "spring boot": "spring boot",
  springboot: "spring boot",

  // Databases
  postgres: "postgresql",
  postgresql: "postgresql",
  mongodb: "mongodb",
  mongo: "mongodb",
  redis: "redis",
  mysql: "mysql",

  // Cloud & DevOps
  aws: "aws",
  "amazon web services": "aws",
  k8s: "kubernetes",
  kubernetes: "kubernetes",
  docker: "docker",

  // Architecture & Testing
  "rest api": "rest apis",
  "restful api": "rest apis",
  graphql: "graphql",
  jest: "jest",

  // Marketing & Domain
  "search engine optimization": "seo",
  seo: "seo",
  "google ads": "google ads",
  "content writing": "content writing",
  copywriting: "content writing",
  recruitment: "recruitment",
};

/**
 * Shared canonical skill name normalizer:
 * trims, collapses whitespace, and lowercases.
 */
export function normalizeSkillName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Compact key for collision & similarity checks:
 * strips everything except letters, digits, '+' and '#'.
 */
export function compactSkillKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9+#]/g, "");
}

/**
 * Resolves a raw skill name or alias variation to its canonical normalized_name
 * if present in SKILL_ALIASES; otherwise returns the normalized name.
 */
export function resolveSkillAlias(name: string): string {
  const norm = normalizeSkillName(name);
  return SKILL_ALIASES[norm] ?? norm;
}

/**
 * Escapes regex special characters in a search term.
 */
function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export interface SkillLookupItem {
  id: string;
  name: string;
  normalizedName: string;
}

/**
 * Deterministically extracts canonical skill IDs from free text:
 * 1. Matches canonical normalized names (whole-word).
 * 2. Matches alias variations (whole-word).
 * 3. Skips ambiguous short tokens.
 * 4. Only returns IDs of skills that exist in the provided active skills list.
 */
export function extractSkillsDeterministic(
  text: string,
  availableSkills: SkillLookupItem[]
): { matchedSkillIds: string[]; matchedSkillNames: string[] } {
  if (!text || availableSkills.length === 0) {
    return { matchedSkillIds: [], matchedSkillNames: [] };
  }

  // Map normalized_name -> SkillLookupItem
  const canonicalMap = new Map<string, SkillLookupItem>();
  for (const s of availableSkills) {
    canonicalMap.set(s.normalizedName.toLowerCase(), s);
  }

  const matchedIds = new Set<string>();
  const matchedNames = new Set<string>();

  // 1. Check exact canonical names (skipping ambiguous ones)
  for (const skill of availableSkills) {
    const norm = skill.normalizedName.toLowerCase();
    if (AMBIGUOUS_DETERMINISTIC_EXCLUSIONS.has(norm)) {
      continue;
    }

    // Match either the skill name or its normalized name as a whole word
    const patterns = [skill.name, norm];
    for (const pat of patterns) {
      if (pat.length < 3 && AMBIGUOUS_DETERMINISTIC_EXCLUSIONS.has(pat)) {
        continue;
      }
      const regex = new RegExp(`\\b${escapeRegExp(pat)}\\b`, "i");
      if (regex.test(text)) {
        matchedIds.add(skill.id);
        matchedNames.add(skill.name);
        break;
      }
    }
  }

  // 2. Check aliases
  for (const [aliasPattern, canonicalNorm] of Object.entries(SKILL_ALIASES)) {
    if (AMBIGUOUS_DETERMINISTIC_EXCLUSIONS.has(aliasPattern.toLowerCase())) {
      continue;
    }

    // Only apply alias if target canonical skill exists in the available skills list
    const canonicalSkill = canonicalMap.get(canonicalNorm);
    if (!canonicalSkill) {
      continue;
    }

    const regex = new RegExp(`\\b${escapeRegExp(aliasPattern)}\\b`, "i");
    if (regex.test(text)) {
      matchedIds.add(canonicalSkill.id);
      matchedNames.add(canonicalSkill.name);
    }
  }

  return {
    matchedSkillIds: Array.from(matchedIds),
    matchedSkillNames: Array.from(matchedNames),
  };
}
