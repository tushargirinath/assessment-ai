import { requireAdmin } from "@/lib/admin/auth";
import { can } from "@/lib/admin/permissions";
import { listQuestionFilterOptions } from "@/lib/admin/services/questions";
import { getAdminAiBudgetStatus } from "@/lib/admin/aiBudget";
import { GenerateQuestionsClient } from "./generate-client";

export const dynamic = "force-dynamic";

export default async function GenerateQuestionsPage() {
  const admin = await requireAdmin("/admin/questions/generate");
  if (!can(admin.role, "create")) {
    return (
      <div className="rounded-card border border-border bg-white p-6 text-sm text-red-700">
        You do not have permission to generate questions.
      </div>
    );
  }

  const [filterOptions, budget] = await Promise.all([
    listQuestionFilterOptions(admin),
    getAdminAiBudgetStatus(admin.userId),
  ]);

  return (
    <GenerateQuestionsClient
      filterOptions={filterOptions}
      initialBudget={budget}
    />
  );
}
