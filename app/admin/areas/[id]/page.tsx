import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin/auth";
import { getPermissionsSummary } from "@/lib/admin/permissions";
import { getAreaDetail } from "@/lib/admin/services/catalog";
import { listJobTitles } from "@/lib/admin/services/jobTitles";
import { AdminApiError } from "@/lib/admin/api";
import { AreaDetailClient } from "./area-detail-client";

export const dynamic = "force-dynamic";

export default async function AdminAreaDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const admin = await requireAdmin(`/admin/areas/${id}`);

  let detail;
  try {
    detail = await getAreaDetail(admin, id);
  } catch (err) {
    if (err instanceof AdminApiError && err.status === 404) {
      notFound();
    }
    throw err;
  }

  const jobTitlesResult =
    detail.area.assessmentClassification === "ROLE_BASED"
      ? await listJobTitles(admin, {
          areaId: id,
          page: 1,
          pageSize: 100,
          includeArchived: true,
        })
      : { items: [] };

  return (
    <AreaDetailClient
      initialArea={detail.area}
      initialImpact={detail.impact}
      initialAudit={detail.audit}
      initialJobTitles={jobTitlesResult.items}
      permissions={getPermissionsSummary(admin.role)}
      adminUserId={admin.userId}
    />
  );
}
