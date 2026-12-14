import { NextResponse } from "next/server";
import { adminRoute, AdminApiError } from "@/lib/admin/api";
import { exportCoverageGapsCsv } from "@/lib/admin/services/coverage";

export const GET = adminRoute(async ({ request, admin }) => {
  const sp = request.nextUrl.searchParams;
  const scopeRaw = sp.get("scope") || "roles";
  if (scopeRaw !== "roles" && scopeRaw !== "areas" && scopeRaw !== "skills") {
    throw new AdminApiError("Scope must be roles, areas, or skills.", 400);
  }
  const filters: Record<string, unknown> = {
    areaId: sp.get("areaId") || undefined,
    categoryId: sp.get("categoryId") || undefined,
    flow: sp.get("flow") || undefined,
    status: sp.get("status") || undefined,
    readiness: sp.get("readiness") || undefined,
    onlyGaps: sp.get("onlyGaps") === "true" ? true : undefined,
    onlyZero: sp.get("onlyZero") === "true" ? true : undefined,
    usedByLiveRoles: sp.get("usedByLiveRoles") === "true" ? true : undefined,
    search: sp.get("search") || undefined,
  };
  const { csv } = await exportCoverageGapsCsv(admin, scopeRaw, filters);
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="coverage-gaps-${scopeRaw}.csv"`,
      "Cache-Control": "no-store",
    },
  });
});
