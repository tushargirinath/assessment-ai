import { requireAdmin } from "@/lib/admin/auth";
import { ComingSoon } from "@/components/admin/ComingSoon";

export const dynamic = "force-dynamic";

export default async function AdminCategoriesPage() {
  await requireAdmin("/admin/categories");
  return (
    <ComingSoon
      title="Categories and areas"
      description="Manage assessment categories and areas of interest."
    />
  );
}
