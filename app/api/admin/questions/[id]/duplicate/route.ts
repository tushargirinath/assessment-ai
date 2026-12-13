import { NextResponse } from "next/server";
import { adminRoute } from "@/lib/admin/api";
import { duplicateQuestion } from "@/lib/admin/services/questions";
import type { QuestionKind } from "@/lib/admin/dto/questions";

export const dynamic = "force-dynamic";

export const POST = adminRoute(async ({ admin, request, params }) => {
  const k = new URL(request.url).searchParams.get("kind");
  const kindHint: QuestionKind | undefined =
    k === "MCQ" || k === "CODING" ? k : undefined;
  const question = await duplicateQuestion(admin, params.id, kindHint);
  return NextResponse.json({ question }, { status: 201 });
});
