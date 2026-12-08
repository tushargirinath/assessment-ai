import { revalidateTag } from "next/cache";

export const CATALOG_CACHE_TAGS = {
  categories: "catalog:categories",
  areas: "catalog:areas",
  jobTitles: "catalog:job-titles",
  skills: "catalog:skills",
  jds: "catalog:jds",
  questions: "catalog:questions",
} as const;

export type CatalogCacheTag =
  (typeof CATALOG_CACHE_TAGS)[keyof typeof CATALOG_CACHE_TAGS];

/**
 * Invalidates all cached catalog/library data tags.
 * Admin publish, unpublish, archive, and edit mutations should call this
 * after committing their transaction.
 */
export function revalidateCatalog(tags?: CatalogCacheTag[]): void {
  const targets = tags ?? Object.values(CATALOG_CACHE_TAGS);
  for (const tag of targets) {
    revalidateTag(tag);
  }
}
