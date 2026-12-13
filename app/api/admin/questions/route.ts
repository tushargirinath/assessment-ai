import { NextResponse } from "next/server";
import { adminRoute, AdminApiError } from "@/lib/admin/api";
import {
  createCodingQuestion,
  createMcqQuestion,
  listQuestions,
} from "@/lib/admin/services/questions";
import { getAdminCodeRunBudgetStatus } from "@/lib/admin/aiBudget";

export const dynamic = "force-dynamic";

export const GET = adminRoute(async ({ admin, request }) => {
  const sp = new URL(request.url).searchParams;
  const query: Record<string, unknown> = {
    search: sp.get("search") || undefined,
    kind: sp.get("kind") || undefined,
    difficulty: sp.get("difficulty") || undefined,
    status: sp.get("status") || undefined,
    skillId: sp.get("skillId") || undefined,
    jobTitleId: sp.get("jobTitleId") || undefined,
    areaId: sp.get("areaId") || undefined,
    assessmentType: sp.get("assessmentType") || undefined,
    origin: sp.get("origin") || undefined,
    mine: sp.get("mine") === "true" ? true : undefined,
    needsReview: sp.get("needsReview") === "true" ? true : undefined,
    noSkills: sp.get("noSkills") === "true" ? true : undefined,
    includeArchived: sp.get("includeArchived") === "true" ? true : undefined,
    importJobId: sp.get("importJobId") || undefined,
    sort: sp.get("sort") || "updated",
    page: sp.get("page") || 1,
    pageSize: sp.get("pageSize") || 25,
  };

  const [result, codeRunBudget] = await Promise.all([
    listQuestions(admin, query),
    getAdminCodeRunBudgetStatus(),
  ]);
  return NextResponse.json({ ...result, codeRunBudget });
});

export const POST = adminRoute(async ({ admin, request }) => {
  let raw: Record<string, unknown>;
  try {
    raw = (await request.json()) as Record<string, unknown>;
  } catch {
    throw new AdminApiError("Invalid JSON request body", 400);
  }

  const kind = raw?.kind;
  if (kind === "CODING") {
    const question = await createCodingQuestion(admin, raw);
    return NextResponse.json({ question }, { status: 201 });
  }
  if (kind === "MCQ" || kind === undefined) {
    const origin = raw?.origin === "AI" ? "AI" : "MANUAL";
    const question = await createMcqQuestion(admin, raw, origin);
    return NextResponse.json({ question }, { status: 201 });
  }

  throw new AdminApiError("Invalid question kind", 400);
});
