import Link from "next/link";
import { requireAdmin } from "@/lib/admin/auth";
import { can, getPermissionsSummary } from "@/lib/admin/permissions";
import { listQuestionFilterOptions } from "@/lib/admin/services/questions";
import { PageHeader } from "@/components/admin/PageHeader";
import { McqQuestionEditor } from "@/components/admin/McqQuestionEditor";
import { CodingQuestionEditor } from "@/components/admin/CodingQuestionEditor";

export const dynamic = "force-dynamic";

export default async function NewQuestionPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const admin = await requireAdmin("/admin/questions/new");
  if (!can(admin.role, "create")) {
    return (
      <div className="rounded-card border border-border bg-white p-6 text-sm text-red-700">
        You do not have permission to create questions.
      </div>
    );
  }

  const sp = await searchParams;
  const kind = sp.kind === "CODING" ? "CODING" : "MCQ";
  const filterOptions = await listQuestionFilterOptions(admin);
  const permissions = getPermissionsSummary(admin.role);

  return (
    <div className="space-y-6">
      <div className="text-xs text-slate-500">
        <Link href="/admin/questions" className="hover:underline">
          Question library
        </Link>{" "}
        / New {kind === "CODING" ? "coding question" : "MCQ"}
      </div>
      <PageHeader
        title={kind === "CODING" ? "New coding question" : "New MCQ question"}
        description="New questions are always created as Draft."
      />
      {kind === "CODING" ? (
        <CodingQuestionEditor
          mode="create"
          filterOptions={{
            skills: filterOptions.skills,
            jobTitles: filterOptions.jobTitles,
          }}
          permissions={permissions}
          currentUserId={admin.userId}
        />
      ) : (
        <McqQuestionEditor
          mode="create"
          filterOptions={filterOptions}
          permissions={permissions}
          currentUserId={admin.userId}
        />
      )}
    </div>
  );
}
