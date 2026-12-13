import { requireAdmin } from "@/lib/admin/auth";
import { sanitizeAdminRedirectTo } from "@/lib/admin/mfa";
import { SecuritySetupClient } from "./setup-client";

export const dynamic = "force-dynamic";

export default async function AdminSecuritySetupPage({
  searchParams,
}: {
  searchParams: Promise<{ redirectTo?: string }>;
}) {
  await requireAdmin("/admin/security/setup", { allowAal1: true });
  const sp = await searchParams;
  const redirectTo = sanitizeAdminRedirectTo(sp.redirectTo);
  return <SecuritySetupClient redirectTo={redirectTo} />;
}
