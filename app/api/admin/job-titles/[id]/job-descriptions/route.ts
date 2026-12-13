import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { CreateJobDescriptionSchema } from "@/lib/admin/validations/jobDescriptions";
import {
  createJobDescription,
  listJobDescriptions,
} from "@/lib/admin/services/jobDescriptions";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ request, admin, params }) => {
  const includeArchived =
    request.nextUrl.searchParams.get("includeArchived") === "true";
  const importJobId =
    request.nextUrl.searchParams.get("importJobId") || undefined;
  const groups = await listJobDescriptions(admin, params.id, {
    includeArchived,
    importJobId,
  });
  return NextResponse.json({ groups });
});

export const POST = adminRoute(
  async ({ admin, body, params }) => {
    const jd = await createJobDescription(admin, params.id, body);
    return NextResponse.json({ jd }, { status: 201 });
  },
  { schema: CreateJobDescriptionSchema }
);
