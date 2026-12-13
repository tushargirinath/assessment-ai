import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { getQuestionImpact } from "@/lib/admin/services/questions";
import type { QuestionKind } from "@/lib/admin/dto/questions";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin, request, params }) => {
  const k = new URL(request.url).searchParams.get("kind");
  const kindHint: QuestionKind | undefined =
    k === "MCQ" || k === "CODING" ? k : undefined;
  const impact = await getQuestionImpact(admin, params.id, kindHint);
  return NextResponse.json({ impact });
});
