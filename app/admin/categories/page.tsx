import { requireAdmin } from "@/lib/admin/auth";
import { getPermissionsSummary } from "@/lib/admin/permissions";
import { listCategoriesWithAreas } from "@/lib/admin/services/catalog";
import { CategoriesClient } from "./categories-client";

export const dynamic = "force-dynamic";

export default async function AdminCategoriesPage() {
  const admin = await requireAdmin("/admin/categories");
  const [categories, permissions] = await Promise.all([
    listCategoriesWithAreas(admin),
    Promise.resolve(getPermissionsSummary(admin.role)),
  ]);

  return (
    <CategoriesClient
      initialCategories={categories}
      permissions={permissions}
      adminUserId={admin.userId}
    />
  );
}
