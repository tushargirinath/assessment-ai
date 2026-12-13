import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/admin/auth";
import { getPermissionsSummary } from "@/lib/admin/permissions";
import {
  getQuestionDetail,
  getQuestionReadiness,
  listQuestionFilterOptions,
} from "@/lib/admin/services/questions";
import { getAdminCodeRunBudgetStatus } from "@/lib/admin/aiBudget";
import { PageHeader } from "@/components/admin/PageHeader";
import { McqQuestionEditor } from "@/components/admin/McqQuestionEditor";
import { CodingQuestionEditor } from "@/components/admin/CodingQuestionEditor";
import type { QuestionKind } from "@/lib/admin/dto/questions";

export const dynamic = "force-dynamic";

export default async function QuestionDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const kindHint: QuestionKind | undefined =
    sp.kind === "MCQ" || sp.kind === "CODING" ? sp.kind : undefined;

  const admin = await requireAdmin(`/admin/questions/${id}`);
  let detailData;
  try {
    detailData = await getQuestionDetail(admin, id, kindHint);
  } catch {
    notFound();
  }

  const { detail, auditEntries } = detailData;
  const [readiness, filterOptions, codeRunBudget] = await Promise.all([
    getQuestionReadiness(admin, id, detail.kind),
    listQuestionFilterOptions(admin),
    detail.kind === "CODING"
      ? getAdminCodeRunBudgetStatus()
      : Promise.resolve(null),
  ]);

  const permissions = getPermissionsSummary(admin.role);

  return (
    <div className="space-y-6">
      <div className="text-xs text-slate-500">
        <Link href="/admin/questions" className="hover:underline">
          Question library
        </Link>{" "}
        / {detail.id}
      </div>
      <PageHeader
        title={
          detail.kind === "CODING"
            ? detail.title || "Coding question"
            : "MCQ question"
        }
        description={`ID: ${detail.id}`}
      />
      {detail.kind === "CODING" ? (
        <CodingQuestionEditor
          mode="edit"
          initialQuestion={detail}
          initialReadiness={readiness}
          initialAudit={auditEntries}
          initialBudget={codeRunBudget}
          filterOptions={{
            skills: filterOptions.skills,
            jobTitles: filterOptions.jobTitles,
          }}
          permissions={permissions}
          currentUserId={admin.userId}
        />
      ) : (
        <McqQuestionEditor
          mode="edit"
          initialQuestion={detail}
          initialReadiness={readiness}
          initialAudit={auditEntries}
          filterOptions={filterOptions}
          permissions={permissions}
          currentUserId={admin.userId}
        />
      )}
    </div>
  );
}
