import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, AdminApiError } from "@/lib/admin/api";
import { createClient } from "@/lib/supabase/server";

const EnrollSchema = z.object({
  friendlyName: z.string().trim().min(1).max(60).optional(),
});

export const POST = adminRoute(
  async ({ body }) => {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.mfa.enroll({
      factorType: "totp",
      friendlyName: body.friendlyName || "Authenticator app",
    });

    if (error || !data?.totp) {
      throw new AdminApiError(
        "Unable to start authenticator enrollment. Make sure TOTP MFA is enabled in Supabase.",
        400
      );
    }

    return NextResponse.json(
      {
        factorId: data.id,
        qrCode: data.totp.qr_code,
        secret: data.totp.secret,
        uri: data.totp.uri,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  { schema: EnrollSchema, allowAal1: true }
);
