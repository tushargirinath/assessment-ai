import { requireFullAdmin } from "@/lib/admin/auth";
import { listAdmins } from "@/lib/admin/services/admins";
import { AdminsClient } from "./admins-client";

export const dynamic = "force-dynamic";

export default async function AdminAdminsPage() {
  const admin = await requireFullAdmin("/admin/admins");
  const initial = await listAdmins(admin, {});

  return (
    <AdminsClient
      initialItems={initial.items}
      currentAdminUserId={admin.userId}
    />
  );
}
