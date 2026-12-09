import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { getAreaImpact } from "@/lib/admin/services/catalog";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin, params }) => {
  const impact = await getAreaImpact(admin, params.id);
  return NextResponse.json({ impact });
});
