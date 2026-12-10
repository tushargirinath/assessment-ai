import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { JobDescriptionStatusChangeSchema } from "@/lib/admin/validations/jobDescriptions";
import { changeJobDescriptionStatus } from "@/lib/admin/services/jobDescriptions";

export const dynamic = "force-dynamic";

export const POST = adminRoute(
  async ({ admin, body, params }) => {
    const jd = await changeJobDescriptionStatus(admin, params.id, body);
    return NextResponse.json({ jd });
  },
  { minRole: "ADMIN_FULL", schema: JobDescriptionStatusChangeSchema }
);
