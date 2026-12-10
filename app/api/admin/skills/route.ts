import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { CreateSkillSchema } from "@/lib/admin/validations/skills";
import { createSkill, listSkills } from "@/lib/admin/services/skills";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ request, admin }) => {
  const sp = request.nextUrl.searchParams;
  const result = await listSkills(admin, {
    search: sp.get("search") ?? undefined,
    status: sp.get("status") ?? undefined,
    group: sp.get("group") ?? undefined,
    areaId: sp.get("areaId") ?? undefined,
    usage: sp.get("usage") ?? undefined,
    mine: sp.get("mine") === "true",
    includeArchived: sp.get("includeArchived") === "true",
    page: sp.get("page") ?? undefined,
    pageSize: sp.get("pageSize") ?? undefined,
  });
  return NextResponse.json(result);
});

export const POST = adminRoute(
  async ({ admin, body }) => {
    const skill = await createSkill(admin, body);
    return NextResponse.json({ skill }, { status: 201 });
  },
  { schema: CreateSkillSchema }
);
