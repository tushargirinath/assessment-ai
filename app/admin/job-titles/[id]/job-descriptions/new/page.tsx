import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin/auth";
import { getPermissionsSummary } from "@/lib/admin/permissions";
import { getJobTitleDetail } from "@/lib/admin/services/jobTitles";
import { getAdminAiBudgetStatus } from "@/lib/admin/aiBudget";
import { AdminApiError } from "@/lib/admin/api";
import { JobDescriptionEditor } from "@/components/admin/JobDescriptionEditor";

export const dynamic = "force-dynamic";

export default async function AdminNewJobDescriptionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ mode?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const admin = await requireAdmin(
    `/admin/job-titles/${id}/job-descriptions/new`
  );

  let detail;
  try {
    detail = await getJobTitleDetail(admin, id);
  } catch (err) {
    if (err instanceof AdminApiError && err.status === 404) {
      notFound();
    }
    throw err;
  }

  const budget = await getAdminAiBudgetStatus(admin.userId);
  const mode = sp.mode === "ai" ? "ai" : "manual";

  return (
    <JobDescriptionEditor
      jobTitle={{
        id: detail.jobTitle.id,
        name: detail.jobTitle.name,
        areaId: detail.jobTitle.areaOfInterestId,
        areaName: detail.jobTitle.areaName,
        categoryId: detail.jobTitle.categoryId,
        categoryName: detail.jobTitle.categoryName,
      }}
      initialBudget={budget}
      initialMode={mode}
      permissions={getPermissionsSummary(admin.role)}
      adminUserId={admin.userId}
    />
  );
}
