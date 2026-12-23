import { requireAdmin } from "@/lib/admin/auth";
import { can } from "@/lib/admin/permissions";
import { listImportJobs } from "@/lib/admin/services/imports";
import { prisma } from "@/lib/db";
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
  const initialJobTitleId =
    typeof sp.jobTitleId === "string" ? sp.jobTitleId : undefined;

  const [jobTitles, categories, history] = await Promise.all([
    prisma.jobTitle.findMany({
      where: {
        active: true,
        areaOfInterest: { assessmentClassification: "ROLE_BASED" },
      },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.category.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, kind: true },
    }),
    listImportJobs(admin, { page: 1, pageSize: 20 }),
  ]);

  return (
    <ImportsClient
      initialJobTitleId={initialJobTitleId}
      jobTitles={jobTitles}
      categories={categories}
      initialHistory={history.items}
      currentUserId={admin.userId}
      canEditAny={can(admin.role, "edit_any")}
      canPublish={can(admin.role, "publish")}
    />
  );
}
