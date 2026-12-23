import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  Briefcase,
  Code,
  FileEdit,
  FileText,
  FolderTree,
  HelpCircle,
  History,
  Layers,
  Plus,
  Tags,
  Upload,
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
import { InlineAlert } from "@/components/admin/InlineAlert";
import { PageHeader } from "@/components/admin/PageHeader";
import { StatCard } from "@/components/admin/StatCard";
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
    draftsAwaitingReview: number;
    importsWithProblems: number;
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
      importsWithProblems,
    ] = await Promise.all([
      prisma.category.count(),
      prisma.areaOfInterest.count(),
      prisma.jobTitle.count(),
      prisma.skill.count(),
      prisma.question.count({ where: { publish_status: "LIVE", active: true } }),
      prisma.question.count({ where: { publish_status: "DRAFT", active: true } }),
      prisma.codingQuestion.count({ where: { publish_status: "LIVE", active: true } }),
      prisma.codingQuestion.count({ where: { publish_status: "DRAFT", active: true } }),
      prisma.jobDescription.count({ where: { createdByUserId: null } }),
      prisma.category.count({ where: { publish_status: "DRAFT", active: true } }),
      prisma.areaOfInterest.count({ where: { publish_status: "DRAFT", active: true } }),
      prisma.jobTitle.count({ where: { publish_status: "DRAFT", active: true } }),
      prisma.skill.count({ where: { publish_status: "DRAFT", active: true } }),
      prisma.jobDescription.count({
        where: { createdByUserId: null, publish_status: "DRAFT", active: true },
      }),
      prisma.admin_import_jobs.count({
        where: {
          OR: [
            { status: "FAILED" },
            { status: "VALIDATED", error_rows: { gt: 0 } },
          ],
        },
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
      draftsAwaitingReview:
        draftCategories +
        draftAreas +
        draftJobTitles +
        draftSkills +
        draftLibraryJds +
        mcqDraft +
        codingDraft,
      importsWithProblems,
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
          take: 8,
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

  const attentionItems = counts
    ? [
        {
          label: "Drafts awaiting review",
          detail: "Unpublished categories, areas, job titles, skills, JDs, and questions.",
          count: counts.draftsAwaitingReview,
          href: "/admin/questions?status=DRAFT",
          actionLabel: "Review drafts",
        },
        {
          label: "Imports with problems",
          detail: "Validated sheets with row errors or failed import jobs.",
          count: counts.importsWithProblems,
          href: "/admin/imports",
          actionLabel: "Open imports",
        },
        ...(coverage
          ? [
              {
                label: "Live job titles that are Not ready",
                detail: "Job titles below minimum library question coverage.",
                count: coverage.liveRolesByState.NOT_READY,
                href: "/admin/coverage?tab=roles&state=NOT_READY",
                actionLabel: "Inspect coverage",
              },
              {
                label: "Skills with zero Live questions",
                detail: "Canonical skills that currently have no eligible questions.",
                count: coverage.zeroQuestionSkillsCount,
                href: "/admin/coverage?tab=skills&onlyZero=true",
                actionLabel: "View skills",
              },
            ]
          : []),
      ]
    : [];

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumbs={[{ label: "Admin" }, { label: "Dashboard" }]}
        title="Admin dashboard"
        description="Review items needing attention, jump to common tasks, and monitor library coverage."
        actions={
          <Link
            href="/admin/imports"
            className="inline-flex items-center gap-1.5 rounded-input bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 transition-colors"
          >
            <Upload className="h-4 w-4" aria-hidden="true" />
            <span>Import questions</span>
          </Link>
        }
      />

      {showProdMfaWarning && (
        <InlineAlert
          variant="warning"
          title="Two-step sign-in is not required"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              ADMIN_REQUIRE_MFA is not enabled in production. Enroll two authenticator devices before turning it on.
            </span>
            <Link
              href="/admin/security/setup"
              className="font-medium text-blue-600 hover:underline"
            >
              Security setup
            </Link>
          </div>
        </InlineAlert>
      )}

      {loadError || !counts ? (
        <ErrorState
          title="Unable to load dashboard counts"
          description="We could not retrieve catalog counts right now. Please refresh the page."
        />
      ) : (
        <div className="space-y-6">
          {/* Quick Actions */}
          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/admin/questions/new"
              className="inline-flex items-center gap-1.5 rounded-input border border-border bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:border-blue-300 hover:bg-blue-50 transition-colors"
            >
              <Plus className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
              Add question
            </Link>
            <Link
              href="/admin/job-titles"
              className="inline-flex items-center gap-1.5 rounded-input border border-border bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:border-blue-300 hover:bg-blue-50 transition-colors"
            >
              <Briefcase className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
              Add job title
            </Link>
            <Link
              href="/admin/coverage"
              className="inline-flex items-center gap-1.5 rounded-input border border-border bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:border-blue-300 hover:bg-blue-50 transition-colors"
            >
              <BarChart3 className="h-3.5 w-3.5 text-blue-600" aria-hidden="true" />
              Open coverage
            </Link>
          </div>

          {/* Needs your attention */}
          <Card className="border-border bg-white">
            <CardContent className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileEdit className="h-4 w-4 text-blue-600" aria-hidden="true" />
                  <h2 className="text-sm font-semibold text-text">
                    Needs your attention
                  </h2>
                </div>
                <StatusBadge publishStatus="DRAFT" active />
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {attentionItems.map((item) => (
                  <Link
                    key={item.label}
                    href={item.href}
                    className="flex items-center justify-between gap-3 rounded-input border border-border bg-surface/60 p-3.5 hover:border-blue-300 hover:bg-blue-50/40 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900">
                        {item.label}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-600">
                        {item.detail}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="text-lg font-semibold text-slate-900 tabular-nums">
                        {item.count}
                      </span>
                      <ArrowRight
                        className="h-4 w-4 text-blue-600"
                        aria-hidden="true"
                      />
                    </div>
                  </Link>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Compact Library Health Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Categories"
              value={counts.categories}
              icon={<FolderTree className="h-4 w-4 text-brand-600" aria-hidden="true" />}
            />
            <StatCard
              label="Areas"
              value={counts.areas}
              icon={<Layers className="h-4 w-4 text-brand-600" aria-hidden="true" />}
            />
            <StatCard
              label="Job titles"
              value={counts.jobTitles}
              icon={<Briefcase className="h-4 w-4 text-brand-600" aria-hidden="true" />}
            />
            <StatCard
              label="Skills"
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

          {/* Coverage & Capacity Summary */}
          <Card className="border-border bg-white">
            <CardContent className="p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-sm font-semibold text-text">
                    Coverage and capacity
                  </h2>
                  <p className="text-xs text-text-muted">
                    Readiness across job titles, general areas, and daily AI/runner budgets.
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
                    className="rounded-lg border border-border p-3.5 hover:bg-surface"
                  >
                    <div className="font-medium text-text-muted">Live job titles</div>
                    <div className="mt-1.5 font-semibold text-text tabular-nums">
                      {coverage.liveRolesByState.READY} Ready ·{" "}
                      {coverage.liveRolesByState.USABLE} Usable ·{" "}
                      {coverage.liveRolesByState.NOT_READY} Not ready
                    </div>
                  </Link>

                  <Link
                    href="/admin/coverage?tab=roles&status=DRAFT"
                    className="rounded-lg border border-border p-3.5 hover:bg-surface"
                  >
                    <div className="font-medium text-text-muted">Draft job titles</div>
                    <div className="mt-1.5 font-semibold text-text tabular-nums">
                      {coverage.draftRolesByState.READY} Ready ·{" "}
                      {coverage.draftRolesByState.USABLE} Usable ·{" "}
                      {coverage.draftRolesByState.NOT_READY} Not ready
                    </div>
                  </Link>

                  <div className="rounded-lg border border-border p-3.5">
                    <div className="font-medium text-text-muted">
                      AI & code runner capacity
                    </div>
                    <div className="mt-1.5 font-semibold text-text tabular-nums">
                      Admin AI remaining: {coverage.adminAiRemaining}/{coverage.adminAiDailyLimit}
                    </div>
                    <div className="mt-1 text-[11px] text-text-muted tabular-nums">
                      Candidate AI used: {coverage.candidateAiUsedToday}/{coverage.candidateAiDailyLimit} · Code runs left: {coverage.candidateCodeRunsRemaining}/{coverage.candidateCodeRunsDailyLimit}
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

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
                            className="shrink-0 text-text-muted tabular-nums"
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
                        <InlineAlert variant="warning">
                          Only one active Full admin exists. Add a second Full admin as backup.
                        </InlineAlert>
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
