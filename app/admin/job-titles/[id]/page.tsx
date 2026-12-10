import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin/auth";
import { getPermissionsSummary } from "@/lib/admin/permissions";
import { getJobTitleDetail } from "@/lib/admin/services/jobTitles";
import { AdminApiError } from "@/lib/admin/api";
import { JobTitleDetailClient } from "./job-title-detail-client";

export const dynamic = "force-dynamic";

export default async function AdminJobTitleDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const admin = await requireAdmin(`/admin/job-titles/${id}`);

  let detail;
  try {
    detail = await getJobTitleDetail(admin, id);
  } catch (err) {
    if (err instanceof AdminApiError && err.status === 404) {
      notFound();
    }
    throw err;
  }

  return (
    <JobTitleDetailClient
      initialJobTitle={detail.jobTitle}
      initialReadiness={detail.readiness}
      initialImpact={detail.impact}
      initialAudit={detail.audit}
      permissions={getPermissionsSummary(admin.role)}
      adminUserId={admin.userId}
    />
  );
}
