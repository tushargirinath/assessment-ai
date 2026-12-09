import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin/auth";
import { getPermissionsSummary } from "@/lib/admin/permissions";
import { getCategoryDetail } from "@/lib/admin/services/catalog";
import { AdminApiError } from "@/lib/admin/api";
import { CategoryDetailClient } from "./category-detail-client";

export const dynamic = "force-dynamic";

export default async function AdminCategoryDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const admin = await requireAdmin(`/admin/categories/${id}`);

  let detail;
  try {
    detail = await getCategoryDetail(admin, id);
  } catch (err) {
    if (err instanceof AdminApiError && err.status === 404) {
      notFound();
    }
    throw err;
  }

  return (
    <CategoryDetailClient
      initialCategory={detail.category}
      initialImpact={detail.impact}
      initialAudit={detail.audit}
      permissions={getPermissionsSummary(admin.role)}
      adminUserId={admin.userId}
    />
  );
}
