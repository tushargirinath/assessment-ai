import { requireAdmin } from "@/lib/admin/auth";
import { ComingSoon } from "@/components/admin/ComingSoon";

export const dynamic = "force-dynamic";

export default async function AdminSkillsPage() {
  await requireAdmin("/admin/skills");
  return (
    <ComingSoon
      title="Skills"
      description="Manage canonical skills and role skill mappings."
    />
  );
}
