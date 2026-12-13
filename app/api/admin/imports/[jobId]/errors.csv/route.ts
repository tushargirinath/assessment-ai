import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { buildImportErrorsCsv } from "@/lib/admin/services/imports";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin, params }) => {
  const { fileName, csv } = await buildImportErrorsCsv(admin, params.jobId);
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
    },
  });
});
