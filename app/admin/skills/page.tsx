import { requireAdmin } from "@/lib/admin/auth";
import { getPermissionsSummary } from "@/lib/admin/permissions";
import { listCategoriesWithAreas } from "@/lib/admin/services/catalog";
import { listSkillGroups, listSkills } from "@/lib/admin/services/skills";
import { SkillsClient } from "./skills-client";

export const dynamic = "force-dynamic";

export default async function AdminSkillsPage() {
  const admin = await requireAdmin("/admin/skills");
  const [initialList, groups, categories] = await Promise.all([
    listSkills(admin, { page: 1, pageSize: 25 }),
    listSkillGroups(admin),
    listCategoriesWithAreas(admin),
  ]);

  const areas = categories
    .flatMap((c) => c.areas ?? [])
    .filter((a) => a.active)
    .map((a) => ({ id: a.id, name: `${a.categoryName ?? ""} — ${a.name}` }));

  return (
    <SkillsClient
      initialList={initialList}
      groups={groups}
      areas={areas}
      permissions={getPermissionsSummary(admin.role)}
      adminUserId={admin.userId}
    />
  );
}
