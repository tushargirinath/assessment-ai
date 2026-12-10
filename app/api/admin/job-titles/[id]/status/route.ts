import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { JobTitleStatusChangeSchema } from "@/lib/admin/validations/jobTitles";
import { changeJobTitleStatus } from "@/lib/admin/services/jobTitles";

export const dynamic = "force-dynamic";

export const POST = adminRoute(
  async ({ admin, body, params }) => {
    const jobTitle = await changeJobTitleStatus(admin, params.id, body);
    return NextResponse.json({ jobTitle });
  },
  { minRole: "ADMIN_FULL", schema: JobTitleStatusChangeSchema }
);
