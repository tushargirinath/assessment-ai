import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin/auth";
import { getPermissionsSummary } from "@/lib/admin/permissions";
import { getJobDescriptionDetail } from "@/lib/admin/services/jobDescriptions";
import { getAdminAiBudgetStatus } from "@/lib/admin/aiBudget";
import { AdminApiError } from "@/lib/admin/api";
import { JobDescriptionEditor } from "@/components/admin/JobDescriptionEditor";

export const dynamic = "force-dynamic";

export default async function AdminEditJobDescriptionPage({
  params,
}: {
  params: Promise<{ id: string; jdId: string }>;
}) {
  const { id, jdId } = await params;
  const admin = await requireAdmin(
    `/admin/job-titles/${id}/job-descriptions/${jdId}`
  );

  let detail;
  try {
    detail = await getJobDescriptionDetail(admin, jdId);
  } catch (err) {
    if (err instanceof AdminApiError && err.status === 404) {
      notFound();
    }
    throw err;
  }

  if (detail.jd.jobTitleId !== id) {
    notFound();
  }

  const budget = await getAdminAiBudgetStatus(admin.userId);

  return (
    <JobDescriptionEditor
      jobTitle={{
        id: detail.jd.jobTitleId,
        name: detail.jd.jobTitleName,
        areaId: detail.jd.areaId,
        areaName: detail.jd.areaName,
        categoryId: detail.jd.categoryId,
        categoryName: detail.jd.categoryName,
      }}
      initialJd={detail.jd}
      initialReadiness={detail.readiness}
      initialAudit={detail.audit}
      initialBudget={budget}
      permissions={getPermissionsSummary(admin.role)}
      adminUserId={admin.userId}
    />
  );
}
