import { NextResponse } from "next/server";
import { adminRoute, AdminApiError } from "@/lib/admin/api";
import { CoverageAiWindowSchema } from "@/lib/admin/validations/coverage";
import { getAiDependency } from "@/lib/admin/services/coverage";

export const GET = adminRoute(async ({ request, admin }) => {
  const sp = request.nextUrl.searchParams;
  const parsed = CoverageAiWindowSchema.safeParse({
    windowDays: sp.get("windowDays") || 30,
  });
  if (!parsed.success) {
    throw new AdminApiError("Window must be 7, 30, or 90 days.", 400);
  }
  const data = await getAiDependency(admin, parsed.data.windowDays);
  return NextResponse.json(data, {
    headers: { "Cache-Control": "no-store" },
  });
});
