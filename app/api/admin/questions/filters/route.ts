import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { listQuestionFilterOptions } from "@/lib/admin/services/questions";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin }) => {
  const options = await listQuestionFilterOptions(admin);
  return NextResponse.json(options);
});
