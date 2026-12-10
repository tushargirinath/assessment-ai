import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { findSimilarSkills } from "@/lib/admin/services/skills";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ request, admin }) => {
  const sp = request.nextUrl.searchParams;
  const name = sp.get("name") ?? "";
  const excludeId = sp.get("excludeId") ?? undefined;
  const result = await findSimilarSkills(admin, name, excludeId);
  return NextResponse.json(result);
});
