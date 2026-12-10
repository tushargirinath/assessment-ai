import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { AddJdSkillsSchema } from "@/lib/admin/validations/jobDescriptions";
import {
  addSkillsToJd,
  getJdSkills,
} from "@/lib/admin/services/jdSkills";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin, params }) => {
  const result = await getJdSkills(admin, params.id);
  return NextResponse.json(result);
});

export const POST = adminRoute(
  async ({ admin, body, params }) => {
    const result = await addSkillsToJd(admin, params.id, body);
    return NextResponse.json(result);
  },
  { schema: AddJdSkillsSchema }
);
