import type { Prisma } from "@prisma/client";

const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;
const HTML_TAG_REGEX = /<[^>]*>/;

/**
 * Trims and collapses consecutive whitespace into single spaces.
 * Rejects control characters, HTML tags, and lengths outside [2, 80].
 */
export function normalizeCatalogName(raw: string): string {
  const collapsed = raw.trim().replace(/\s+/g, " ");
  if (CONTROL_CHAR_REGEX.test(collapsed)) {
    throw new Error("Name cannot contain control characters");
  }
  if (HTML_TAG_REGEX.test(collapsed) || collapsed.includes("<") || collapsed.includes(">")) {
    throw new Error("Name cannot contain HTML");
  }
  if (collapsed.length < 2 || collapsed.length > 80) {
    throw new Error("Name must be between 2 and 80 characters");
  }
  return collapsed;
}

/**
 * Normalizes optional plain-text description up to 300 characters.
 */
export function normalizeCatalogDescription(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const collapsed = raw.trim().replace(/\s+/g, " ");
  if (!collapsed) return null;
  if (CONTROL_CHAR_REGEX.test(collapsed)) {
    throw new Error("Description cannot contain control characters");
  }
  if (HTML_TAG_REGEX.test(collapsed) || collapsed.includes("<") || collapsed.includes(">")) {
    throw new Error("Description cannot contain HTML");
  }
  if (collapsed.length > 300) {
    throw new Error("Description must be at most 300 characters");
  }
  return collapsed;
}

/**
 * Normalizes a skill name (1 to 80 chars, must contain at least one letter or digit, no HTML/control chars).
 */
export function normalizeSkillDisplayName(raw: string): string {
  const collapsed = raw.trim().replace(/\s+/g, " ");
  if (CONTROL_CHAR_REGEX.test(collapsed)) {
    throw new Error("Skill name cannot contain control characters");
  }
  if (HTML_TAG_REGEX.test(collapsed) || collapsed.includes("<") || collapsed.includes(">")) {
    throw new Error("Skill name cannot contain HTML");
  }
  if (collapsed.length < 1 || collapsed.length > 80) {
    throw new Error("Skill name must be between 1 and 80 characters");
  }
  if (!/[a-zA-Z0-9]/.test(collapsed)) {
    throw new Error("Skill name must contain at least one letter or digit");
  }
  return collapsed;
}

/**
 * Normalizes an optional skill group name (2 to 60 chars when non-empty, no HTML/control chars).
 */
export function normalizeSkillGroup(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;
  const collapsed = raw.trim().replace(/\s+/g, " ");
  if (!collapsed) return null;
  if (CONTROL_CHAR_REGEX.test(collapsed)) {
    throw new Error("Group name cannot contain control characters");
  }
  if (HTML_TAG_REGEX.test(collapsed) || collapsed.includes("<") || collapsed.includes(">")) {
    throw new Error("Group name cannot contain HTML");
  }
  if (collapsed.length < 2 || collapsed.length > 60) {
    throw new Error("Group name must be between 2 and 60 characters");
  }
  return collapsed;
}

/**
 * Skill-aware slugify: handles C++, C#, .NET and never returns empty.
 */
export function slugifySkill(input: string): string {
  const preprocessed = input
    .replace(/\+\+/g, "-plus-plus")
    .replace(/#/g, "-sharp");
  const ascii = preprocessed
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
  return ascii || "skill";
}

/**
 * Converts a name or custom slug input into a clean lowercase ASCII hyphenated slug.
 */
export function slugify(input: string): string {
  const ascii = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");

  return ascii || "item";
}

export function isPrismaUniqueError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === "object" &&
      "code" in err &&
      (err as { code?: string }).code === "P2002"
  );
}

/**
 * Generates a unique slug (with -2, -3... suffix on collision) and matching ID (`cat-<slug>` or `area-<slug>`).
 */
export async function resolveUniqueSlugAndId(
  tx: Prisma.TransactionClient,
  table: "category" | "areaOfInterest" | "jobTitle" | "skill",
  rawSlugOrName: string,
  idPrefix: "cat" | "area" | "job" | "skill",
  excludeId?: string
): Promise<{ slug: string; id: string }> {
  const baseSlug = table === "skill" ? slugifySkill(rawSlugOrName) : slugify(rawSlugOrName);

  for (let attempt = 0; attempt < 100; attempt++) {
    const candidateSlug = attempt === 0 ? baseSlug : `${baseSlug}-${attempt + 1}`;
    const candidateId = `${idPrefix}-${candidateSlug}`;

    if (table === "category") {
      const existing = await tx.category.findFirst({
        where: {
          OR: [{ slug: candidateSlug }, { id: candidateId }],
          ...(excludeId ? { id: { not: excludeId } } : {}),
        },
        select: { id: true },
      });
      if (!existing) {
        return { slug: candidateSlug, id: candidateId };
      }
    } else if (table === "areaOfInterest") {
      const existing = await tx.areaOfInterest.findFirst({
        where: {
          OR: [{ slug: candidateSlug }, { id: candidateId }],
          ...(excludeId ? { id: { not: excludeId } } : {}),
        },
        select: { id: true },
      });
      if (!existing) {
        return { slug: candidateSlug, id: candidateId };
      }
    } else if (table === "jobTitle") {
      const existing = await tx.jobTitle.findFirst({
        where: {
          OR: [{ slug: candidateSlug }, { id: candidateId }],
          ...(excludeId ? { id: { not: excludeId } } : {}),
        },
        select: { id: true },
      });
      if (!existing) {
        return { slug: candidateSlug, id: candidateId };
      }
    } else {
      const existing = await tx.skill.findFirst({
        where: {
          OR: [{ slug: candidateSlug }, { id: candidateId }],
          ...(excludeId ? { id: { not: excludeId } } : {}),
        },
        select: { id: true },
      });
      if (!existing) {
        return { slug: candidateSlug, id: candidateId };
      }
    }
  }

  const fallbackSuffix = Date.now().toString(36);
  const slug = `${baseSlug}-${fallbackSuffix}`;
  return { slug, id: `${idPrefix}-${slug}` };
}
