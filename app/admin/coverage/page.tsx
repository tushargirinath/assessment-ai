import { requireAdmin } from "@/lib/admin/auth";
import { can } from "@/lib/admin/permissions";
import { prisma } from "@/lib/db";
import {
  getAiDependency,
  listAreaCoverage,
  listRoleCoverage,
  listSkillCoverage,
} from "@/lib/admin/services/coverage";
import { getCoverageThresholds } from "@/lib/admin/coverage/definitions";
import { CoverageClient } from "./coverage-client";

export const dynamic = "force-dynamic";

export default async function AdminCoveragePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const admin = await requireAdmin("/admin/coverage");
  const sp = await searchParams;
  const pick = (k: string) => {
    const v = sp[k];
    return typeof v === "string" && v.trim() ? v.trim() : undefined;
  };

  const tabRaw = pick("tab");
  const initialTab =
    tabRaw === "areas" || tabRaw === "skills" || tabRaw === "ai"
      ? tabRaw
      : "roles";

  const initialStatus =
    pick("status") === "DRAFT" ||
    pick("status") === "LIVE" ||
    pick("status") === "ARCHIVED" ||
    pick("status") === "ALL"
      ? (pick("status") as "DRAFT" | "LIVE" | "ARCHIVED" | "ALL")
      : undefined;

  const initialReadiness =
    pick("readiness") === "READY" ||
    pick("readiness") === "USABLE" ||
    pick("readiness") === "NOT_READY" ||
    pick("readiness") === "ALL"
      ? (pick("readiness") as "READY" | "USABLE" | "NOT_READY" | "ALL")
      : undefined;

  const [rolesData, areasData, skillsData, aiData, categories, areas] =
    await Promise.all([
      listRoleCoverage(admin, {
        status: initialStatus,
        readiness: initialReadiness,
        onlyGaps: pick("onlyGaps") === "true" ? true : undefined,
        page: 1,
      }),
      listAreaCoverage(admin),
      listSkillCoverage(admin, {
        onlyZero: pick("onlyZero") === "true" ? true : undefined,
        usedByLiveRoles: pick("usedByLiveRoles") === "true" ? true : undefined,
        page: 1,
      }),
      getAiDependency(admin, 30),
      prisma.category.findMany({
        where: { active: true },
        select: { id: true, name: true },
        orderBy: { displayOrder: "asc" },
      }),
      prisma.areaOfInterest.findMany({
        where: { active: true },
        select: { id: true, name: true, categoryId: true, assessmentClassification: true },
        orderBy: { displayOrder: "asc" },
      }),
    ]);

  return (
    <CoverageClient
      initialTab={initialTab}
      thresholds={getCoverageThresholds()}
      canPublish={can(admin.role, "publish")}
      initialRoles={rolesData}
      initialAreas={areasData.items}
      initialSkills={skillsData}
      initialAi={aiData}
      categories={categories}
      areas={areas}
      initialFilters={{
        status: initialStatus ?? "ALL",
        readiness: initialReadiness ?? "ALL",
        onlyGaps: pick("onlyGaps") === "true",
        onlyZero: pick("onlyZero") === "true",
        usedByLiveRoles: pick("usedByLiveRoles") === "true",
      }}
    />
  );
}
