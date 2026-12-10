import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { UpdateJobDescriptionSchema } from "@/lib/admin/validations/jobDescriptions";
import {
  deleteJobDescription,
  getJobDescriptionDetail,
  updateJobDescription,
} from "@/lib/admin/services/jobDescriptions";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin, params }) => {
  const detail = await getJobDescriptionDetail(admin, params.id);
  return NextResponse.json(detail);
});

export const PATCH = adminRoute(
  async ({ admin, body, params }) => {
    const jd = await updateJobDescription(admin, params.id, body);
    return NextResponse.json({ jd });
  },
  { schema: UpdateJobDescriptionSchema }
);

export const DELETE = adminRoute(async ({ admin, params }) => {
  const result = await deleteJobDescription(admin, params.id);
  return NextResponse.json(result);
});
