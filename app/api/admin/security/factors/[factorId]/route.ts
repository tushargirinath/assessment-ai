import { NextResponse } from "next/server";
import { adminRoute, AdminApiError, type AdminRouteContext } from "@/lib/admin/api";
import { createClient } from "@/lib/supabase/server";
import { isAdminMfaRequired } from "@/lib/admin/mfa";

export const DELETE = adminRoute(
  async ({ params }: AdminRouteContext<unknown, { factorId: string }>) => {
    const factorId = params.factorId?.trim();
    if (!factorId) {
      throw new AdminApiError("Factor ID is required.", 400);
    }

    const supabase = await createClient();
    const { data: listData, error: listErr } = await supabase.auth.mfa.listFactors();
    if (listErr) {
      throw new AdminApiError("Unable to inspect existing factors.", 500);
    }

    const verifiedTotp = (listData?.totp ?? []).filter(
      (f) => f.status === "verified"
    );
    const isLastVerified =
      verifiedTotp.length <= 1 && verifiedTotp.some((f) => f.id === factorId);

    if (isAdminMfaRequired() && isLastVerified) {
      throw new AdminApiError(
        "Cannot remove your last verification device while two-step sign-in is required. Enroll a backup device first.",
        400
      );
    }

    const { error } = await supabase.auth.mfa.unenroll({ factorId });
    if (error) {
      throw new AdminApiError("Unable to remove verification device.", 400);
    }

    return NextResponse.json(
      { ok: true },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  { allowAal1: false }
);
