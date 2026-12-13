import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { undoImport } from "@/lib/admin/services/imports";

export const dynamic = "force-dynamic";

export const POST = adminRoute(async ({ admin, params }) => {
  const result = await undoImport(admin, params.jobId);
  return NextResponse.json(result);
});
