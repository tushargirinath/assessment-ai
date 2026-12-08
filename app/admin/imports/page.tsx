import { requireAdmin } from "@/lib/admin/auth";
import { ComingSoon } from "@/components/admin/ComingSoon";

export const dynamic = "force-dynamic";

export default async function AdminImportsPage() {
  await requireAdmin("/admin/imports");
  return (
    <ComingSoon
      title="Imports"
      description="Validate, preview, and import bulk questions and catalog items as drafts."
    />
  );
}
