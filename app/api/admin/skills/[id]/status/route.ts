import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { SkillStatusChangeSchema } from "@/lib/admin/validations/skills";
import { changeSkillStatus } from "@/lib/admin/services/skills";

export const dynamic = "force-dynamic";

export const POST = adminRoute(
  async ({ admin, body, params }) => {
    const skill = await changeSkillStatus(admin, params.id, body);
    return NextResponse.json({ skill });
  },
  { minRole: "ADMIN_FULL", schema: SkillStatusChangeSchema }
);
