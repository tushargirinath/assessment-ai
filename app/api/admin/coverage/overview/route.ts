import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { getCoverageOverview } from "@/lib/admin/services/coverage";

export const GET = adminRoute(async ({ admin }) => {
  const data = await getCoverageOverview(admin);
  return NextResponse.json(data, {
    headers: { "Cache-Control": "no-store" },
  });
});
