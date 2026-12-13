import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { listJobTitleQuestions } from "@/lib/admin/services/questions";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin, params }) => {
  const result = await listJobTitleQuestions(admin, params.id);
  return NextResponse.json(result);
});
