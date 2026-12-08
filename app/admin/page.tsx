import {
  Briefcase,
  Code,
  FileEdit,
  FileText,
  FolderTree,
  HelpCircle,
  Layers,
  Tags,
} from "lucide-react";
import { requireAdmin } from "@/lib/admin/auth";
import { prisma } from "@/lib/db";
import { Card, CardContent } from "@/components/ui/card";
import { ErrorState } from "@/components/ui/error-state";
import { PageHeader } from "@/components/admin/PageHeader";
import { StatusBadge } from "@/components/admin/StatusBadge";

export const dynamic = "force-dynamic";

export default async function AdminDashboardPage() {
  await requireAdmin("/admin");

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

  return (
    <div>
      <PageHeader
        breadcrumbs={[{ label: "Admin" }, { label: "Dashboard" }]}
        title="Admin dashboard"
        description="Overview of the assessment catalog, question library, and drafts awaiting review."
      />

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
