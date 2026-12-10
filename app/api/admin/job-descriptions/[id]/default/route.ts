import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { SetDefaultJobDescriptionSchema } from "@/lib/admin/validations/jobDescriptions";
import { setDefaultJobDescription } from "@/lib/admin/services/jobDescriptions";

export const dynamic = "force-dynamic";

export const POST = adminRoute(
  async ({ admin, body, params }) => {
    const jd = await setDefaultJobDescription(admin, params.id, body);
    return NextResponse.json({ jd });
  },
  { minRole: "ADMIN_FULL", schema: SetDefaultJobDescriptionSchema }
);
