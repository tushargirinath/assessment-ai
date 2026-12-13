import { NextResponse } from "next/server";
import { adminRoute, AdminApiError } from "@/lib/admin/api";
import { createClient } from "@/lib/supabase/server";
import { getVerifiedAdminMfaState, isAdminMfaRequired } from "@/lib/admin/mfa";

export const GET = adminRoute(
  async () => {
    const supabase = await createClient();
    const [{ data, error }, mfaState] = await Promise.all([
      supabase.auth.mfa.listFactors(),
      getVerifiedAdminMfaState(),
    ]);
    if (error) {
      throw new AdminApiError("Unable to load authentication factors.", 500);
    }

    const factors = (data?.totp ?? []).map((f) => ({
      id: f.id,
      friendlyName: f.friendly_name ?? "Authenticator app",
      status: f.status,
      createdAt: f.created_at,
    }));

    return NextResponse.json(
      {
        factors,
        aal: mfaState.aal,
        mfaRequired: isAdminMfaRequired(),
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  { allowAal1: true }
);
