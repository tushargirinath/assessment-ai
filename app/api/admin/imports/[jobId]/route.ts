import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import {
  deleteImportJob,
  getImportJobDetail,
} from "@/lib/admin/services/imports";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin, params }) => {
  const job = await getImportJobDetail(admin, params.jobId);
  return NextResponse.json({ job });
});

export const DELETE = adminRoute(async ({ admin, params }) => {
  const result = await deleteImportJob(admin, params.jobId);
  return NextResponse.json(result);
});
