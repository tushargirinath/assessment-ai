import { requireAdmin } from "@/lib/admin/auth";
import { getPermissionsSummary } from "@/lib/admin/permissions";
import {
  listQuestionFilterOptions,
  listQuestions,
} from "@/lib/admin/services/questions";
import { QuestionsClient } from "./questions-client";

export const dynamic = "force-dynamic";

export default async function AdminQuestionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const admin = await requireAdmin("/admin/questions");
  const sp = await searchParams;

  const str = (key: string) => {
    const val = sp[key];
    return typeof val === "string" ? val : undefined;
  };

  const initialFilters = {
    search: str("search"),
    kind: str("kind"),
    difficulty: str("difficulty"),
    status: str("status"),
    skillId: str("skillId"),
    jobTitleId: str("jobTitleId"),
    areaId: str("areaId"),
    assessmentType: str("assessmentType"),
    origin: str("origin"),
    mine: str("mine") === "true",
    needsReview: str("needsReview") === "true",
    noSkills: str("noSkills") === "true",
    includeArchived: str("includeArchived") === "true",
    importJobId: str("importJobId"),
  };

  const [initialData, filterOptions] = await Promise.all([
    listQuestions(admin, {
      ...initialFilters,
      page: str("page") || 1,
      pageSize: 25,
    }),
    listQuestionFilterOptions(admin),
  ]);

  return (
    <QuestionsClient
      initialData={initialData}
      filterOptions={filterOptions}
      initialFilters={initialFilters}
      permissions={getPermissionsSummary(admin.role)}
    />
  );
}
