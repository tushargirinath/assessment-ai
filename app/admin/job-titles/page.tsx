import { requireAdmin } from "@/lib/admin/auth";
import { getPermissionsSummary } from "@/lib/admin/permissions";
import { listCategoriesWithAreas } from "@/lib/admin/services/catalog";
import { listJobTitles } from "@/lib/admin/services/jobTitles";
import { AdminApiError } from "@/lib/admin/api";
import {
  JobTitlesClient,
  type CategoryFilterOption,
} from "./job-titles-client";

export const dynamic = "force-dynamic";

export default async function AdminJobTitlesPage({
  searchParams,
}: {
  searchParams: Promise<{ area?: string }>;
}) {
  const admin = await requireAdmin("/admin/job-titles");
  const sp = await searchParams;
  const requestedAreaId = sp.area?.trim() || "";

  const allCategories = await listCategoriesWithAreas(admin, {
    kind: "JOB_TRACK",
    showArchived: true,
  });

  const categories: CategoryFilterOption[] = allCategories.map((cat) => ({
    id: cat.id,
    name: cat.name,
    areas: (cat.areas ?? [])
      .filter((a) => a.assessmentClassification === "ROLE_BASED")
      .map((a) => ({
        id: a.id,
        name: a.name,
        categoryName: cat.name,
        active: a.active,
      })),
  }));

  let initialList;
  try {
    initialList = await listJobTitles(admin, {
      areaId: requestedAreaId || undefined,
      page: 1,
      pageSize: 25,
    });
  } catch (err) {
    if (err instanceof AdminApiError && err.status === 400) {
      initialList = await listJobTitles(admin, { page: 1, pageSize: 25 });
    } else {
      throw err;
    }
  }

  return (
    <JobTitlesClient
      initialList={initialList}
      categories={categories}
      initialAreaId={requestedAreaId}
      permissions={getPermissionsSummary(admin.role)}
      adminUserId={admin.userId}
    />
  );
}
