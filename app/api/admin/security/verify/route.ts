import { NextResponse } from "next/server";
import { z } from "zod";
import { adminRoute, AdminApiError } from "@/lib/admin/api";
import { createClient } from "@/lib/supabase/server";
import { checkAdminMfaVerifyRateLimit } from "@/lib/rate-limit";

const VerifySchema = z.object({
  factorId: z.string().trim().min(1).max(120),
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Code must be 6 digits"),
});

export const POST = adminRoute(
  async ({ admin, body }) => {
    const rl = await checkAdminMfaVerifyRateLimit(admin.userId);
    if (!rl.allowed) {
      throw new AdminApiError(
        "Too many verification attempts. Please wait 10 minutes before trying again.",
        429
      );
    }

    const supabase = await createClient();
    const { error } = await supabase.auth.mfa.challengeAndVerify({
      factorId: body.factorId,
      code: body.code,
    });

    if (error) {
      throw new AdminApiError("Invalid or expired verification code.", 400);
    }

    return NextResponse.json(
      { ok: true, aal: "aal2" },
      { headers: { "Cache-Control": "no-store" } }
    );
  },
  { schema: VerifySchema, allowAal1: true }
);
