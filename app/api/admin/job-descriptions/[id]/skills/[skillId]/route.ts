import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { RemoveJdSkillSchema } from "@/lib/admin/validations/jobDescriptions";
import { removeSkillFromJd } from "@/lib/admin/services/jdSkills";

export const dynamic = "force-dynamic";

export const DELETE = adminRoute(
  async ({ admin, body, params }) => {
    const result = await removeSkillFromJd(
      admin,
      params.id,
      params.skillId,
      body
    );
    return NextResponse.json(result);
  },
  { schema: RemoveJdSkillSchema }
);
