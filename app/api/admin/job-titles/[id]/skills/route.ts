import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { AddJobTitleSkillsSchema } from "@/lib/admin/validations/skills";
import {
  addSkillsToJobTitle,
  getJobTitleSkills,
} from "@/lib/admin/services/jobTitleSkills";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin, params }) => {
  const result = await getJobTitleSkills(admin, params.id);
  return NextResponse.json(result);
});

export const POST = adminRoute(
  async ({ admin, body, params }) => {
    const result = await addSkillsToJobTitle(admin, params.id, body);
    return NextResponse.json(result);
  },
  { schema: AddJobTitleSkillsSchema }
);
