import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import {
  RemoveJobTitleSkillSchema,
  UpdateJobTitleSkillSchema,
} from "@/lib/admin/validations/skills";
import {
  removeSkillFromJobTitle,
  updateJobTitleSkill,
} from "@/lib/admin/services/jobTitleSkills";

export const dynamic = "force-dynamic";

export const PATCH = adminRoute(
  async ({ admin, body, params }) => {
    const result = await updateJobTitleSkill(
      admin,
      params.id,
      params.skillId,
      body
    );
    return NextResponse.json(result);
  },
  { schema: UpdateJobTitleSkillSchema }
);

export const DELETE = adminRoute(
  async ({ admin, body, params }) => {
    const result = await removeSkillFromJobTitle(
      admin,
      params.id,
      params.skillId,
      body
    );
    return NextResponse.json(result);
  },
  { schema: RemoveJobTitleSkillSchema }
);
