import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { listAreaCoverage } from "@/lib/admin/services/coverage";

export const GET = adminRoute(async ({ admin }) => {
  const data = await listAreaCoverage(admin);
  return NextResponse.json(data, {
    headers: { "Cache-Control": "no-store" },
  });
});
