import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin/auth";
import { getPermissionsSummary } from "@/lib/admin/permissions";
import { listCategoriesWithAreas } from "@/lib/admin/services/catalog";
import { getSkillDetail, listSkillGroups } from "@/lib/admin/services/skills";
import { AdminApiError } from "@/lib/admin/api";
import { SkillDetailClient } from "./skill-detail-client";

export const dynamic = "force-dynamic";

export default async function AdminSkillDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const admin = await requireAdmin(`/admin/skills/${id}`);

  let detail;
  try {
    detail = await getSkillDetail(admin, id);
  } catch (err) {
    if (err instanceof AdminApiError && err.status === 404) {
      notFound();
    }
    throw err;
  }

  const [groups, categories] = await Promise.all([
    listSkillGroups(admin),
    listCategoriesWithAreas(admin),
  ]);

  const areas = categories
    .flatMap((c) => c.areas ?? [])
    .filter((a) => a.active)
    .map((a) => ({ id: a.id, name: `${a.categoryName ?? ""} — ${a.name}` }));

  return (
    <SkillDetailClient
      initialSkill={detail.skill}
      initialImpact={detail.impact}
      initialAudit={detail.audit}
      groups={groups}
      areas={areas}
      permissions={getPermissionsSummary(admin.role)}
      adminUserId={admin.userId}
    />
  );
}
