import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { duplicateJobDescription } from "@/lib/admin/services/jobDescriptions";

export const dynamic = "force-dynamic";

export const POST = adminRoute(async ({ admin, params }) => {
  const jd = await duplicateJobDescription(admin, params.id);
  return NextResponse.json({ jd }, { status: 201 });
});
