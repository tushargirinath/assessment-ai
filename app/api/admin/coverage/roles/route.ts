import { NextResponse } from "next/server";
import { adminRoute, AdminApiError } from "@/lib/admin/api";
import { CoverageRolesQuerySchema } from "@/lib/admin/validations/coverage";
import { listRoleCoverage } from "@/lib/admin/services/coverage";

export const GET = adminRoute(async ({ request, admin }) => {
  const sp = request.nextUrl.searchParams;
  const parsed = CoverageRolesQuerySchema.safeParse({
    areaId: sp.get("areaId") || undefined,
    categoryId: sp.get("categoryId") || undefined,
    flow: sp.get("flow") || undefined,
    status: sp.get("status") || undefined,
    readiness: sp.get("readiness") || undefined,
    onlyGaps: sp.get("onlyGaps") === "true" ? true : undefined,
    search: sp.get("search") || undefined,
    sort: sp.get("sort") || undefined,
    page: sp.get("page") || 1,
  });
  if (!parsed.success) {
    throw new AdminApiError("Invalid role coverage filter parameters.", 400);
  }
  const data = await listRoleCoverage(admin, parsed.data);
  return NextResponse.json(data, {
    headers: { "Cache-Control": "no-store" },
  });
});
