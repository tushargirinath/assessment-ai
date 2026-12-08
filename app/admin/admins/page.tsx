import { requireFullAdmin } from "@/lib/admin/auth";
import { ComingSoon } from "@/components/admin/ComingSoon";

export const dynamic = "force-dynamic";

export default async function AdminAdminsPage() {
  await requireFullAdmin("/admin/admins");
  return (
    <ComingSoon
      title="Admins"
      description="Manage administrator roles and access."
    />
  );
}
