import { NextResponse } from "next/server";
import { adminRoute, AdminApiError } from "@/lib/admin/api";
import { JobTitleFlowSchema } from "@/lib/admin/validations/jobTitles";
import { getJobTitleReadiness } from "@/lib/admin/services/jobTitles";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ request, admin, params }) => {
  const rawFlow = request.nextUrl.searchParams.get("flow");
  let flowOverride: "BASIC_MCQ" | "BASIC_SKILLS_MCQ" | "CODING" | undefined;
  if (rawFlow) {
    const parsed = JobTitleFlowSchema.safeParse(rawFlow);
    if (!parsed.success) {
      throw new AdminApiError("Invalid assessment flow parameter", 400);
    }
    flowOverride = parsed.data;
  }
  const readiness = await getJobTitleReadiness(admin, params.id, flowOverride);
  return NextResponse.json({ readiness });
});
