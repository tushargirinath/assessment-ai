import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin/auth";
import { getVerifiedAdminMfaState, sanitizeAdminRedirectTo } from "@/lib/admin/mfa";
import { SecurityVerifyClient } from "./verify-client";

export const dynamic = "force-dynamic";

export default async function AdminSecurityVerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ redirectTo?: string }>;
}) {
  await requireAdmin("/admin/security/verify", { allowAal1: true });
  const sp = await searchParams;
  const redirectTo = sanitizeAdminRedirectTo(sp.redirectTo);

  const mfa = await getVerifiedAdminMfaState();
  if (mfa.aal === "aal2") {
    redirect(redirectTo);
  }
  if (!mfa.hasVerifiedFactor) {
    redirect(`/admin/security/setup?redirectTo=${encodeURIComponent(redirectTo)}`);
  }

  return <SecurityVerifyClient redirectTo={redirectTo} />;
}
