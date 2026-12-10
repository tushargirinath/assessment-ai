import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { UpdateJobTitleSchema } from "@/lib/admin/validations/jobTitles";
import {
  deleteJobTitle,
  getJobTitleDetail,
  updateJobTitle,
} from "@/lib/admin/services/jobTitles";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin, params }) => {
  const detail = await getJobTitleDetail(admin, params.id);
  return NextResponse.json(detail);
});

export const PATCH = adminRoute(
  async ({ admin, body, params }) => {
    const jobTitle = await updateJobTitle(admin, params.id, body);
    return NextResponse.json({ jobTitle });
  },
  { schema: UpdateJobTitleSchema }
);

export const DELETE = adminRoute(async ({ admin, params }) => {
  const result = await deleteJobTitle(admin, params.id);
  return NextResponse.json(result);
});
