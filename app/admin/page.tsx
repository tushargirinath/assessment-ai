import Link from "next/link";
import {
  AlertTriangle,
  Briefcase,
  Code,
  FileEdit,
  FileText,
  FolderTree,
  HelpCircle,
  History,
  Layers,
  Shield,
  Tags,
  Users,
} from "lucide-react";
import { requireAdmin } from "@/lib/admin/auth";
import { isAdminMfaRequired } from "@/lib/admin/mfa";
import { resolveAuditEntries, type AuditEntryDTO } from "@/lib/admin/services/audit";
import {
  getCoverageOverview,
  type CoverageOverviewDTO,
} from "@/lib/admin/services/coverage";
import { prisma } from "@/lib/db";
import { Card, CardContent } from "@/components/ui/card";
import { ErrorState } from "@/components/ui/error-state";
import { PageHeader } from "@/components/admin/PageHeader";
import { StatusBadge } from "@/components/admin/StatusBadge";

export const dynamic = "force-dynamic";

export default async function AdminDashboardPage() {
  const admin = await requireAdmin("/admin");
  const showProdMfaWarning =
    process.env.NODE_ENV === "production" && !isAdminMfaRequired();

  let counts: {
    categories: number;
    areas: number;
    jobTitles: number;
    skills: number;
    mcqLive: number;
    mcqDraft: number;
    codingLive: number;
    codingDraft: number;
    libraryJds: number;
    draftsWaitingForReview: number;
  } | null = null;

  let loadError = false;

  try {
    const [
      categories,
      areas,
      jobTitles,
      skills,
      mcqLive,
      mcqDraft,
      codingLive,
      codingDraft,
      libraryJds,
      draftCategories,
      draftAreas,
      draftJobTitles,
      draftSkills,
      draftLibraryJds,
    ] = await Promise.all([
      prisma.category.count(),
      prisma.areaOfInterest.count(),
      prisma.jobTitle.count(),
      prisma.skill.count(),
      prisma.question.count({ where: { publish_status: "LIVE", active: true } }),
      prisma.question.count({ where: { publish_status: "DRAFT", active: true } }),
      prisma.codingQuestion.count({ where: { publish_status: "LIVE", active: true } }),
      prisma.codingQuestion.count({ where: { publish_status: "DRAFT", active: true } }),
      // Exclude private candidate JDs (created_by_user_id IS NOT NULL)
      prisma.jobDescription.count({ where: { createdByUserId: null } }),
      prisma.category.count({ where: { publish_status: "DRAFT", active: true } }),
      prisma.areaOfInterest.count({ where: { publish_status: "DRAFT", active: true } }),
      prisma.jobTitle.count({ where: { publish_status: "DRAFT", active: true } }),
      prisma.skill.count({ where: { publish_status: "DRAFT", active: true } }),
      prisma.jobDescription.count({
        where: { createdByUserId: null, publish_status: "DRAFT", active: true },
      }),
    ]);

    counts = {
      categories,
      areas,
      jobTitles,
      skills,
      mcqLive,
      mcqDraft,
      codingLive,
      codingDraft,
      libraryJds,
      draftsWaitingForReview:
        draftCategories +
        draftAreas +
        draftJobTitles +
        draftSkills +
        draftLibraryJds +
        mcqDraft +
        codingDraft,
    };
  } catch {
    loadError = true;
  }

  let coverage: CoverageOverviewDTO | null = null;
  try {
    coverage = await getCoverageOverview(admin);
  } catch {
    coverage = null;
  }

  let recentActivity: AuditEntryDTO[] = [];
  let activityError = false;
  let activeFullAdmins = 0;
  let activeAddOnlyAdmins = 0;
  let adminsError = false;

  if (admin.role === "ADMIN_FULL") {
    const [actRes, admRes] = await Promise.allSettled([
      prisma.admin_audit_log
        .findMany({
          orderBy: [{ created_at: "desc" }, { id: "desc" }],
          take: 10,
        })
        .then((rows) => resolveAuditEntries(rows)),
      prisma.admins.groupBy({
        by: ["role"],
        where: { is_active: true },
        _count: { _all: true },
      }),
    ]);

    if (actRes.status === "fulfilled") {
      recentActivity = actRes.value;
    } else {
      activityError = true;
    }

    if (admRes.status === "fulfilled") {
      for (const g of admRes.value) {
        if (g.role === "ADMIN_FULL") activeFullAdmins = g._count._all;
        if (g.role === "ADMIN_ADD_ONLY") activeAddOnlyAdmins = g._count._all;
      }
    } else {
      adminsError = true;
    }
  }

  return (
    <div>
      <PageHeader
        breadcrumbs={[{ label: "Admin" }, { label: "Dashboard" }]}
        title="Admin dashboard"
        description="Overview of the assessment catalog, question library, and drafts awaiting review."
      />

      {showProdMfaWarning && (
        <div className="mb-6 flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">Two-step sign-in is not required</p>
              <p className="text-xs text-amber-800 mt-0.5">
                ADMIN_REQUIRE_MFA is not enabled in production. Enroll two authenticator devices before turning it on.
              </p>
            </div>
          </div>
          <Link
            href="/admin/security/setup"
            className="shrink-0 text-xs font-medium text-amber-900 underline"
          >
            Security setup
          </Link>
        </div>
      )}

      {loadError || !counts ? (
        <ErrorState
          title="Unable to load dashboard counts"
          description="We could not retrieve catalog counts right now. Please refresh the page."
        />
      ) : (
        <div className="space-y-6">
          {/* Drafts Waiting for Review Banner */}
          <Card className="border-brand-100 bg-white">
            <CardContent className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 border border-brand-100 text-brand-600">
                  <FileEdit className="h-5 w-5" aria-hidden="true" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-text">
                    Drafts waiting for review
                  </p>
                  <p className="text-xs text-text-muted">
                    Unpublished active items across categories, areas, job titles, skills, library JDs, and questions.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <StatusBadge publishStatus="DRAFT" active />
                <span className="text-2xl font-semibold text-text tabular-nums">
                  {counts.draftsWaitingForReview}
                </span>
              </div>
            </CardContent>
          </Card>

          {/* Catalog & Library Counts */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Categories"
              value={counts.categories}
              icon={<FolderTree className="h-4 w-4 text-brand-600" aria-hidden="true" />}
            />
            <StatCard
              label="Areas of interest"
              value={counts.areas}
              icon={<Layers className="h-4 w-4 text-brand-600" aria-hidden="true" />}
            />
            <StatCard
              label="Job titles"
              value={counts.jobTitles}
              icon={<Briefcase className="h-4 w-4 text-brand-600" aria-hidden="true" />}
            />
            <StatCard
              label="Canonical skills"
              value={counts.skills}
              icon={<Tags className="h-4 w-4 text-brand-600" aria-hidden="true" />}
            />
            <StatCard
              label="Library job descriptions"
              value={counts.libraryJds}
              helper="Excludes private candidate JDs"
              icon={<FileText className="h-4 w-4 text-brand-600" aria-hidden="true" />}
            />
            <StatCard
              label="MCQ questions"
              value={counts.mcqLive + counts.mcqDraft}
              badges={[
                { label: `${counts.mcqLive} Live`, status: "LIVE" },
                { label: `${counts.mcqDraft} Draft`, status: "DRAFT" },
              ]}
              icon={<HelpCircle className="h-4 w-4 text-brand-600" aria-hidden="true" />}
            />
            <StatCard
              label="Coding questions"
              value={counts.codingLive + counts.codingDraft}
              badges={[
                { label: `${counts.codingLive} Live`, status: "LIVE" },
                { label: `${counts.codingDraft} Draft`, status: "DRAFT" },
              ]}
              icon={<Code className="h-4 w-4 text-brand-600" aria-hidden="true" />}
            />
          </div>

          {/* Library coverage section */}
          <div className="rounded-card border border-border bg-white p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-text">Library coverage</h2>
                <p className="text-xs text-text-muted">
                  Readiness by role, topic area, and skill, plus AI usage.
                </p>
              </div>
              <Link
                href="/admin/coverage"
                className="text-xs font-medium text-brand-600 hover:underline"
              >
                Open coverage
              </Link>
            </div>
            {!coverage ? (
              <p className="text-xs text-red-600">
                Unable to load library coverage right now.
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                <Link
                  href="/admin/coverage?tab=roles&status=LIVE"
                  className="rounded-lg border border-border p-3.5 hover:bg-slate-50"
                >
                  <div className="font-medium text-text-muted">Live roles</div>
                  <div className="mt-1.5 font-semibold text-text">
                    {coverage.liveRolesByState.READY} Ready ·{" "}
                    {coverage.liveRolesByState.USABLE} Usable ·{" "}
                    {coverage.liveRolesByState.NOT_READY} Not ready
                  </div>
                  <div className="mt-1 text-[11px] text-text-muted">
                    Coding roles — MCQ: {coverage.liveCodingRolesByMcqState.READY}R /{" "}
                    {coverage.liveCodingRolesByMcqState.USABLE}U /{" "}
                    {coverage.liveCodingRolesByMcqState.NOT_READY}NR · Coding:{" "}
                    {coverage.liveCodingRolesByCodingState.READY}R /{" "}
                    {coverage.liveCodingRolesByCodingState.USABLE}U /{" "}
                    {coverage.liveCodingRolesByCodingState.NOT_READY}NR
                  </div>
                </Link>

                <Link
                  href="/admin/coverage?tab=roles&status=DRAFT"
                  className="rounded-lg border border-border p-3.5 hover:bg-slate-50"
                >
                  <div className="font-medium text-text-muted">Draft roles waiting</div>
                  <div className="mt-1.5 font-semibold text-text">
                    {coverage.draftRolesByState.READY} Ready ·{" "}
                    {coverage.draftRolesByState.USABLE} Usable ·{" "}
                    {coverage.draftRolesByState.NOT_READY} Not ready
                  </div>
                  <div className="mt-1 text-[11px] text-text-muted">
                    Coding roles — MCQ: {coverage.draftCodingRolesByMcqState.READY}R /{" "}
                    {coverage.draftCodingRolesByMcqState.USABLE}U /{" "}
                    {coverage.draftCodingRolesByMcqState.NOT_READY}NR · Coding:{" "}
                    {coverage.draftCodingRolesByCodingState.READY}R /{" "}
                    {coverage.draftCodingRolesByCodingState.USABLE}U /{" "}
                    {coverage.draftCodingRolesByCodingState.NOT_READY}NR
                  </div>
                </Link>

                <Link
                  href="/admin/coverage?tab=skills&onlyZero=true"
                  className="rounded-lg border border-border p-3.5 hover:bg-slate-50"
                >
                  <div className="font-medium text-text-muted">Skills with 0 LIVE questions</div>
                  <div className="mt-1.5 text-lg font-semibold text-text tabular-nums">
                    {coverage.zeroQuestionSkillsCount}
                  </div>
                </Link>

                <Link
                  href="/admin/coverage?tab=areas"
                  className="rounded-lg border border-border p-3.5 hover:bg-slate-50"
                >
                  <div className="font-medium text-text-muted">
                    Topic area / difficulty pairs below minimum
                  </div>
                  <div className="mt-1.5 text-lg font-semibold text-text tabular-nums">
                    {coverage.generalPairsUnderMinCount}
                  </div>
                </Link>

                <Link
                  href="/admin/coverage?tab=ai"
                  className="rounded-lg border border-border p-3.5 hover:bg-slate-50"
                >
                  <div className="font-medium text-text-muted">AI question share (30d)</div>
                  <div className="mt-1.5 text-lg font-semibold text-text tabular-nums">
                    {coverage.aiShare30dPercent}%
                  </div>
                </Link>

                <div className="rounded-lg border border-border p-3.5">
                  <div className="font-medium text-text-muted">Daily AI budgets</div>
                  <div className="mt-1.5 font-semibold text-text tabular-nums">
                    Admin remaining: {coverage.adminAiRemaining}/{coverage.adminAiDailyLimit} · Candidate used: {coverage.candidateAiUsedToday}/{coverage.candidateAiDailyLimit}
                  </div>
                </div>
              </div>
            )}
          </div>

          {admin.role === "ADMIN_FULL" && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {/* Recent Activity Card */}
              <Card className="border-border bg-white lg:col-span-2">
                <CardContent className="p-5">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <History className="h-4 w-4 text-brand-600" aria-hidden="true" />
                      <h2 className="text-sm font-semibold text-text">Recent activity</h2>
                    </div>
                    <Link
                      href="/admin/audit"
                      className="text-xs font-medium text-brand-600 hover:underline"
                    >
                      View audit log
                    </Link>
                  </div>
                  {activityError ? (
                    <p className="text-xs text-red-600">
                      Unable to load recent activity right now.
                    </p>
                  ) : recentActivity.length === 0 ? (
                    <p className="text-xs text-text-muted">No recorded activity yet.</p>
                  ) : (
                    <ul className="divide-y divide-border/70">
                      {recentActivity.map((entry) => (
                        <li
                          key={entry.id}
                          className="flex items-center justify-between gap-3 py-2 text-xs"
                        >
                          <div className="min-w-0 truncate">
                            <span className="font-medium text-text">
                              {entry.actionLabel}
                            </span>{" "}
                            {entry.entityName && (
                              <span className="text-text-muted">
                                · {entry.entityName}
                              </span>
                            )}{" "}
                            <span className="text-text-muted">
                              by {entry.adminName}
                            </span>
                          </div>
                          <span
                            className="shrink-0 text-text-muted"
                            suppressHydrationWarning
                          >
                            {new Date(entry.createdAt).toLocaleString()}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>

              {/* Admins Card */}
              <Card className="border-border bg-white">
                <CardContent className="p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Users className="h-4 w-4 text-brand-600" aria-hidden="true" />
                      <h2 className="text-sm font-semibold text-text">Admins</h2>
                    </div>
                    <Link
                      href="/admin/admins"
                      className="text-xs font-medium text-brand-600 hover:underline"
                    >
                      Manage
                    </Link>
                  </div>
                  {adminsError ? (
                    <p className="text-xs text-red-600">
                      Unable to load admin counts right now.
                    </p>
                  ) : (
                    <>
                      <div className="grid grid-cols-2 gap-3 pt-1">
                        <div className="rounded-lg border border-border bg-slate-50 p-3">
                          <div className="text-xs text-text-muted">Full admins</div>
                          <div className="mt-1 text-xl font-semibold text-text tabular-nums">
                            {activeFullAdmins}
                          </div>
                        </div>
                        <div className="rounded-lg border border-border bg-slate-50 p-3">
                          <div className="text-xs text-text-muted">Add-only</div>
                          <div className="mt-1 text-xl font-semibold text-text tabular-nums">
                            {activeAddOnlyAdmins}
                          </div>
                        </div>
                      </div>
                      {activeFullAdmins === 1 && (
                        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
                          <Shield className="h-3.5 w-3.5 mt-0.5 shrink-0 text-amber-700" />
                          <span>
                            Only one active Full admin exists. Add a second Full admin as backup.
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </CardContent>
              </Card>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function StatCard({
  label,
  value,
  helper,
  badges,
  icon,
}: {
  label: string;
  value: number;
  helper?: string;
  badges?: Array<{ label: string; status: "LIVE" | "DRAFT" }>;
  icon: React.ReactNode;
}) {
  return (
    <Card className="border-border bg-white">
      <CardContent className="p-5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-text-muted">{label}</span>
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-50 border border-brand-100">
            {icon}
          </div>
        </div>
        <div className="mt-3 text-2xl font-semibold text-text tabular-nums">
          {value}
        </div>
        {helper && <p className="mt-1 text-xs text-text-muted">{helper}</p>}
        {badges && (
          <div className="mt-2.5 flex flex-wrap gap-2">
            {badges.map((b) => (
              <span
                key={b.label}
                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                  b.status === "LIVE"
                    ? "bg-blue-50 border-blue-200 text-blue-700"
                    : "bg-slate-100 border-slate-200 text-slate-700"
                }`}
              >
                {b.label}
              </span>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
