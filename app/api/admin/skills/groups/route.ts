import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { listSkillGroups } from "@/lib/admin/services/skills";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin }) => {
  const groups = await listSkillGroups(admin);
  return NextResponse.json({ groups });
});
