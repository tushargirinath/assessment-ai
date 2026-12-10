import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { UpdateSkillSchema } from "@/lib/admin/validations/skills";
import {
  deleteSkill,
  getSkillDetail,
  updateSkill,
} from "@/lib/admin/services/skills";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin, params }) => {
  const detail = await getSkillDetail(admin, params.id);
  return NextResponse.json(detail);
});

export const PATCH = adminRoute(
  async ({ admin, body, params }) => {
    const skill = await updateSkill(admin, params.id, body);
    return NextResponse.json({ skill });
  },
  { schema: UpdateSkillSchema }
);

export const DELETE = adminRoute(async ({ admin, params }) => {
  const result = await deleteSkill(admin, params.id);
  return NextResponse.json(result);
});
