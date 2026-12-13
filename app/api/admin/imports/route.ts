import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { listImportJobs } from "@/lib/admin/services/imports";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin, request }) => {
  const sp = new URL(request.url).searchParams;
  const page = Number(sp.get("page") || 1);
  const pageSize = Number(sp.get("pageSize") || 20);
  const result = await listImportJobs(admin, { page, pageSize });
  return NextResponse.json(result);
});
