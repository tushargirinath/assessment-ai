import { requireFullAdmin } from "@/lib/admin/auth";
import { ComingSoon } from "@/components/admin/ComingSoon";

export const dynamic = "force-dynamic";

export default async function AdminAuditPage() {
  await requireFullAdmin("/admin/audit");
  return (
    <ComingSoon
      title="Audit log"
      description="Inspect immutable admin activity records."
    />
  );
}
