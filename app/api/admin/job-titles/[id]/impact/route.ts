import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { getJobTitleImpact } from "@/lib/admin/services/jobTitles";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin, params }) => {
  const impact = await getJobTitleImpact(admin, params.id);
  return NextResponse.json({ impact });
});
