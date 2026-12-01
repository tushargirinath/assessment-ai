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
  reactnative: "react-native",
  "react native": "react-native",
  vuejs: "vue",
  "vue.js": "vue",
  "vue js": "vue",
  angularjs: "angular",
  "angular.js": "angular",
  "angular js": "angular",
  nextjs: "nextjs",
  "next.js": "nextjs",
  "next js": "nextjs",
  typescript: "typescript",
  javascript: "javascript",
  html5: "html",
  css3: "css",
  tailwind: "tailwind-css",
  tailwindcss: "tailwind-css",
  "tailwind css": "tailwind-css",

  // Backend & Runtime
  nodejs: "nodejs",
  "node.js": "nodejs",
  "node js": "nodejs",
  node: "nodejs",
  expressjs: "express",
  "express.js": "express",
  "express js": "express",
  nestjs: "nestjs",
  "nest.js": "nestjs",
  django: "django",
  fastapi: "fastapi",
  flask: "flask",
  "spring boot": "spring-boot",
  springboot: "spring-boot",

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
  "rest api": "rest-api",
  "restful api": "rest-api",
  graphql: "graphql",
  jest: "jest",
  vitest: "vitest",

  // Marketing & Domain
  "search engine optimization": "seo",
  seo: "seo",
  "search engine marketing": "sem",
  sem: "sem",
  "google ads": "google-ads",
  "content writing": "content-writing",
  copywriting: "content-writing",
  recruitment: "recruitment",
};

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
