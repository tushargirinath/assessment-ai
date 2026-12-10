import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { CreateJobTitleSchema } from "@/lib/admin/validations/jobTitles";
import {
  createJobTitle,
  listJobTitles,
} from "@/lib/admin/services/jobTitles";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ request, admin }) => {
  const sp = request.nextUrl.searchParams;
  const result = await listJobTitles(admin, {
    areaId: sp.get("areaId") ?? undefined,
    categoryId: sp.get("categoryId") ?? undefined,
    status: sp.get("status") ?? undefined,
    assessmentFlow: sp.get("assessmentFlow") ?? undefined,
    search: sp.get("search") ?? undefined,
    mine: sp.get("mine") === "true",
    includeArchived: sp.get("includeArchived") === "true",
    page: sp.get("page") ?? undefined,
    pageSize: sp.get("pageSize") ?? undefined,
  });
  return NextResponse.json(result);
});

export const POST = adminRoute(
  async ({ admin, body }) => {
    const jobTitle = await createJobTitle(admin, body);
    return NextResponse.json({ jobTitle }, { status: 201 });
  },
  { schema: CreateJobTitleSchema }
);
