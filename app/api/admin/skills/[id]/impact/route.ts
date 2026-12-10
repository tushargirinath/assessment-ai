import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { getSkillImpact } from "@/lib/admin/services/skills";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin, params }) => {
  const impact = await getSkillImpact(admin, params.id);
  return NextResponse.json({ impact });
});
