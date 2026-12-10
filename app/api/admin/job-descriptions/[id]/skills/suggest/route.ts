import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { suggestJdSkills } from "@/lib/admin/services/jdSkills";

export const dynamic = "force-dynamic";

export const POST = adminRoute(async ({ admin, params }) => {
  const result = await suggestJdSkills(admin, params.id);
  return NextResponse.json(result);
});
