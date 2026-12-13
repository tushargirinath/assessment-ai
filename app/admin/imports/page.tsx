import { requireAdmin } from "@/lib/admin/auth";
import { can } from "@/lib/admin/permissions";
import { getAdminAiBudgetStatus } from "@/lib/admin/aiBudget";
import { listImportJobs } from "@/lib/admin/services/imports";
import { prisma } from "@/lib/db";
import type { ImportKind } from "@/lib/admin/dto/imports";
import { ImportsClient } from "./imports-client";

export const dynamic = "force-dynamic";

export default async function AdminImportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const admin = await requireAdmin("/admin/imports");
  if (!can(admin.role, "import")) {
    return (
      <div className="rounded-card border border-border bg-white p-6 text-sm text-red-700">
        You do not have permission to import catalog items.
      </div>
    );
  }

  const sp = await searchParams;
  const rawKind = typeof sp.kind === "string" ? sp.kind.toUpperCase() : "MCQ";
  const initialKind: ImportKind =
    rawKind === "CODING" ||
    rawKind === "JOB_DESCRIPTION" ||
    rawKind === "QUESTIONS"
      ? rawKind
      : "MCQ";
  const initialJobTitleId =
    typeof sp.jobTitleId === "string" ? sp.jobTitleId : undefined;

  const [jobTitles, skills, areas, aiBudget, history] = await Promise.all([
    prisma.jobTitle.findMany({
      where: { active: true, areaOfInterest: { assessmentClassification: "ROLE_BASED" } },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.skill.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.areaOfInterest.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, category: { select: { name: true } } },
    }),
    getAdminAiBudgetStatus(admin.userId),
    listImportJobs(admin, { page: 1, pageSize: 20 }),
  ]);

  return (
    <ImportsClient
      initialKind={initialKind}
      initialJobTitleId={initialJobTitleId}
      jobTitles={jobTitles}
      allSkills={skills}
      allAreas={areas.map((a) => ({
        id: a.id,
        name: `${a.category.name} > ${a.name}`,
      }))}
      initialAiBudget={aiBudget}
      initialHistory={history.items}
      currentUserId={admin.userId}
      canEditAny={can(admin.role, "edit_any")}
    />
  );
}
