import { NextResponse } from "next/server";
import { adminRoute, AdminApiError } from "@/lib/admin/api";
import { CoverageSkillsQuerySchema } from "@/lib/admin/validations/coverage";
import { listSkillCoverage } from "@/lib/admin/services/coverage";

export const GET = adminRoute(async ({ request, admin }) => {
  const sp = request.nextUrl.searchParams;
  const parsed = CoverageSkillsQuerySchema.safeParse({
    group: sp.get("group") || undefined,
    areaId: sp.get("areaId") || undefined,
    status: sp.get("status") || undefined,
    kind: sp.get("kind") || undefined,
    onlyZero: sp.get("onlyZero") === "true" ? true : undefined,
    usedByLiveRoles: sp.get("usedByLiveRoles") === "true" ? true : undefined,
    search: sp.get("search") || undefined,
    page: sp.get("page") || 1,
  });
  if (!parsed.success) {
    throw new AdminApiError("Invalid skill coverage filter parameters.", 400);
  }
  const data = await listSkillCoverage(admin, parsed.data);
  return NextResponse.json(data, {
    headers: { "Cache-Control": "no-store" },
  });
});
