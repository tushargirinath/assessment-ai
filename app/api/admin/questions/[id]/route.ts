import { NextResponse } from "next/server";
import { adminRoute, AdminApiError } from "@/lib/admin/api";
import {
  deleteQuestion,
  getQuestionDetail,
  getQuestionReadiness,
  updateCodingQuestion,
  updateMcqQuestion,
} from "@/lib/admin/services/questions";
import { getAdminCodeRunBudgetStatus } from "@/lib/admin/aiBudget";
import type { QuestionKind } from "@/lib/admin/dto/questions";

export const dynamic = "force-dynamic";

function parseKindHint(url: string): QuestionKind | undefined {
  const k = new URL(url).searchParams.get("kind");
  if (k === "MCQ" || k === "CODING") return k;
  return undefined;
}

export const GET = adminRoute(async ({ admin, request, params }) => {
  const kindHint = parseKindHint(request.url);
  const { detail, auditEntries } = await getQuestionDetail(
    admin,
    params.id,
    kindHint
  );
  const [readiness, codeRunBudget] = await Promise.all([
    getQuestionReadiness(admin, params.id, detail.kind),
    detail.kind === "CODING"
      ? getAdminCodeRunBudgetStatus()
      : Promise.resolve(null),
  ]);
  return NextResponse.json({
    question: detail,
    auditEntries,
    readiness,
    codeRunBudget,
  });
});

export const PATCH = adminRoute(async ({ admin, request, params }) => {
  let raw: Record<string, unknown>;
  try {
    raw = (await request.json()) as Record<string, unknown>;
  } catch {
    throw new AdminApiError("Invalid JSON request body", 400);
  }

  const kindHint =
    raw?.kind === "MCQ" || raw?.kind === "CODING"
      ? (raw.kind as QuestionKind)
      : parseKindHint(request.url);

  const { detail: existing } = await getQuestionDetail(
    admin,
    params.id,
    kindHint
  );

  if (existing.kind === "CODING") {
    const question = await updateCodingQuestion(admin, params.id, raw);
    return NextResponse.json({ question });
  }

  const question = await updateMcqQuestion(admin, params.id, raw);
  return NextResponse.json({ question });
});

export const DELETE = adminRoute(async ({ admin, request, params }) => {
  const kindHint = parseKindHint(request.url);
  const result = await deleteQuestion(admin, params.id, kindHint);
  return NextResponse.json(result);
});
