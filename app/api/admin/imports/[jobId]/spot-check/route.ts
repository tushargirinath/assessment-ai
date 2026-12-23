import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { getImportSpotCheck } from "@/lib/admin/services/quickImport";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin, params }) => {
  const items = await getImportSpotCheck(admin, params.jobId);
  return NextResponse.json(
    { items },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
});
