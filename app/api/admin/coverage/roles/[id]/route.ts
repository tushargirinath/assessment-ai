import { NextResponse } from "next/server";
import { adminRoute, AdminApiError, type AdminRouteContext } from "@/lib/admin/api";
import { getRoleCoverageDetail } from "@/lib/admin/services/coverage";

export const GET = adminRoute(
  async ({ admin, params }: AdminRouteContext<unknown, { id: string }>) => {
    const id = params.id?.trim();
    if (!id) throw new AdminApiError("Role ID is required.", 400);
    const data = await getRoleCoverageDetail(admin, id);
    return NextResponse.json(data, {
      headers: { "Cache-Control": "no-store" },
    });
  }
);
