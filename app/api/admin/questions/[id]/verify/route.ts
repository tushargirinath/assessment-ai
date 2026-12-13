import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { verifyCodingQuestion } from "@/lib/admin/services/questions";

export const dynamic = "force-dynamic";

export const POST = adminRoute(async ({ admin, params }) => {
  const result = await verifyCodingQuestion(admin, params.id);
  return NextResponse.json(result, {
    status: result.runnerUnavailable ? 503 : 200,
  });
});
