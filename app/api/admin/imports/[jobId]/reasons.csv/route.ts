import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { buildImportReasonsCsv } from "@/lib/admin/services/quickImport";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin, params }) => {
  const { fileName, csv } = await buildImportReasonsCsv(admin, params.jobId);
  return new NextResponse(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
    },
  });
});
