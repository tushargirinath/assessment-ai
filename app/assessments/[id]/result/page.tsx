import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { TopBar } from "@/components/layout/top-bar";
import { Card, CardHeader, CardTitle, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  ArrowLeft,
  Award,
  Clock,
  Download,
  BarChart3,
  Sparkles,
  CheckCircle2,
  TrendingUp,
  Target,
  ArrowRight,
} from "lucide-react";
import { SkillScoreDTO } from "@/lib/dto/question.dto";
import { getOrGenerateAssessmentReport } from "@/lib/report-service";

export default async function AssessmentResultPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");

  const { id } = await params;

  const assessment = await prisma.assessment.findUnique({
    where: { id },
    include: {
      category: true,
      areaOfInterest: true,
      jobTitle: true,
      assessmentQuestions: {
        include: { skill: true },
      },
    },
  });

  if (!assessment || assessment.userId !== user.id) {
    notFound();
  }

  // If not completed yet, redirect to appropriate step
  if (assessment.status !== "COMPLETED") {
    if (assessment.status === "IN_PROGRESS") {
      redirect(`/assessments/${id}/take`);
    } else if (assessment.status === "PREVIEW") {
      redirect(`/assessments/${id}/preview`);
    } else {
      redirect(`/assessments/${id}/generate`);
    }
  }

  const score = Number(assessment.score || 0);
  const total = assessment.total || assessment.assessmentQuestions.length || 1;
  const percentage = Number(assessment.percentage || 0);
  const rawSkillScores = (assessment.skillScores as any) || [];
  const skillScores: SkillScoreDTO[] = Array.isArray(rawSkillScores)
    ? rawSkillScores
    : Object.values(rawSkillScores);

  // Performance band styling strictly in blue and slate (no green or yellow on result page)
  let bandName = "Needs Improvement";
  let bandBadgeClasses = "bg-slate-100 text-slate-800 border-slate-300";

  if (percentage >= 85) {
    bandName = "Excellent (85-100%)";
    bandBadgeClasses = "bg-blue-600 text-white border-blue-700 shadow-sm";
  } else if (percentage >= 70) {
    bandName = "Proficient (70-84%)";
    bandBadgeClasses = "bg-blue-50 text-blue-700 border-blue-300";
  } else if (percentage >= 50) {
    bandName = "Developing (50-69%)";
    bandBadgeClasses = "bg-slate-100 text-slate-800 border-slate-300";
  } else {
    bandName = "Needs Improvement (<50%)";
    bandBadgeClasses = "bg-slate-200 text-slate-700 border-slate-300";
  }

  // Calculate duration
  let durationText = "N/A";
  if (assessment.startedAt && assessment.completedAt) {
    const diffSec = Math.max(
      0,
      Math.floor((assessment.completedAt.getTime() - assessment.startedAt.getTime()) / 1000)
    );
    const mins = Math.max(1, Math.round(diffSec / 60));
    if (assessment.timeLimitSeconds) {
      const totalMins = Math.round(assessment.timeLimitSeconds / 60);
      durationText = `${mins} mins of ${totalMins} mins`;
    } else {
      durationText = `${mins} mins`;
    }
  }

  // Deterministic classification
  const strongAreas = skillScores.filter((s) => s.percentage >= 75 && s.total >= 2);
  const improveAreas = skillScores.filter((s) => s.percentage < 60);

  // Fetch or generate AI executive report (cached in database, aggregates only)
  const report = await getOrGenerateAssessmentReport(assessment.id, user.id);

  return (
    <div className="flex min-h-screen flex-col bg-background font-sans">
      <TopBar userEmail={user.email} />

      <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6">
        {/* Navigation Breadcrumb */}
        <div className="flex items-center justify-between">
          <Link
            href="/assessments"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to assessments
          </Link>

          <a
            href={`/api/assessments/${assessment.id}/report.pdf`}
            download={`assessment-report-${assessment.id}.pdf`}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
          >
            <Download className="h-3.5 w-3.5" />
            Download summary
          </a>
        </div>

        {/* 2-Column Desktop Grid Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* LEFT COLUMN: Hero Score, Summary Metrics & Skill Breakdown (5 cols) */}
          <div className="lg:col-span-5 space-y-6">
            {/* Hero Score Card */}
            <Card className="border border-slate-200 rounded-xl shadow-none overflow-hidden bg-white">
              <div className="p-6 text-center border-b border-slate-100 bg-gradient-to-b from-blue-50/50 to-transparent">
                <span className="text-xs font-medium text-blue-700">
                  Completed
                </span>

                <h1 className="text-xl font-semibold text-slate-900 mt-1">
                  {assessment.jobTitle?.name || assessment.areaOfInterest?.name || "Skill evaluation"}
                </h1>

                <p className="text-xs text-slate-500 mt-1">
                  {assessment.flow.replace(/_/g, " ")} • {assessment.difficulty}
                </p>

                {/* Score Hero: 48px semibold */}
                <div className="mt-4 flex justify-center items-baseline gap-2">
                  <span className="text-5xl font-semibold text-blue-600 font-sans tracking-tight">
                    {Math.round(percentage)}%
                  </span>
                </div>

                <p className="text-xs text-slate-500 mt-1">
                  Time taken: {durationText}
                </p>

                {/* Summary Card: 3 key metrics in a row */}
                <div className="grid grid-cols-3 gap-2 mt-5 pt-4 border-t border-slate-200/60 text-center">
                  <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                    <span className="text-[11px] text-slate-500 block">Score</span>
                    <span className="text-base font-semibold text-slate-900">{score}</span>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                    <span className="text-[11px] text-slate-500 block">Accuracy</span>
                    <span className="text-base font-semibold text-slate-900">{Math.round(percentage)}%</span>
                  </div>
                  <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                    <span className="text-[11px] text-slate-500 block">Answered</span>
                    <span className="text-base font-semibold text-slate-900">{total} / {total}</span>
                  </div>
                </div>
              </div>

              {/* Deterministic Quick Highlights */}
              <div className="p-4 bg-slate-50 border-b border-border text-xs space-y-2">
                {strongAreas.length > 0 && (
                  <div className="flex items-center justify-between text-slate-700">
                    <span className="font-semibold text-blue-800">Strong areas:</span>
                    <span className="font-medium text-slate-900">
                      {strongAreas.map((s) => s.skillName).join(", ")}
                    </span>
                  </div>
                )}
                {improveAreas.length > 0 && (
                  <div className="flex items-center justify-between text-slate-700">
                    <span className="font-semibold text-slate-700">Areas to develop:</span>
                    <span className="font-medium text-slate-900">
                      {improveAreas.map((s) => s.skillName).join(", ")}
                    </span>
                  </div>
                )}
              </div>

              {/* Skill-Based Score Breakdown */}
              <CardContent className="pt-5 pb-6 space-y-5">
                <div className="flex items-center gap-2 border-b border-border pb-2.5">
                  <BarChart3 className="h-4 w-4 text-blue-600" />
                  <h2 className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    Skill Proficiency Breakdown
                  </h2>
                </div>

                <div className="space-y-4">
                  {skillScores.length > 0 ? (
                    skillScores.map((s) => (
                      <div key={s.skillId} className="space-y-1.5">
                        <div className="flex justify-between items-center text-xs">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-slate-900">{s.skillName}</span>
                            {s.total === 1 && (
                              <span className="text-[10px] text-slate-600 bg-slate-100 border border-slate-200 px-1.5 py-0.2 rounded font-medium">
                                Limited data
                              </span>
                            )}
                          </div>
                          <span className="font-mono font-bold text-blue-700">
                            {s.correct} / {s.total} ({s.percentage}%)
                          </span>
                        </div>

                        <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden border border-slate-200">
                          <div
                            className="bg-blue-600 h-2 rounded-full transition-all duration-500"
                            style={{ width: `${s.percentage}%` }}
                          />
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="space-y-1.5">
                      <div className="flex justify-between items-center text-xs">
                        <span className="font-semibold text-slate-900">General Proficiency</span>
                        <span className="font-mono font-bold text-blue-700">
                          {score} / {total} ({percentage}%)
                        </span>
                      </div>
                      <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden border border-slate-200">
                        <div
                          className="bg-blue-600 h-2 rounded-full transition-all duration-500"
                          style={{ width: `${percentage}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* RIGHT COLUMN: AI Executive Evaluation Report (7 cols) */}
          <div className="lg:col-span-7 space-y-6">
            <Card className="border border-border shadow-sm bg-white overflow-hidden">
              <CardHeader className="bg-slate-50 border-b border-border pb-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sparkles className="h-4 w-4 text-blue-600" />
                    <CardTitle className="text-sm font-bold text-slate-900 uppercase tracking-wider">
                      Executive Evaluation Report
                    </CardTitle>
                  </div>
                  <span className="text-[11px] font-medium text-slate-600 bg-white border border-slate-200 px-2 py-0.5 rounded">
                    AI Assessment Insights
                  </span>
                </div>
              </CardHeader>

              <CardContent className="p-6 space-y-6 text-sm">
                {/* Executive Summary */}
                <div className="space-y-2">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Performance Summary
                  </h3>
                  <p className="text-slate-800 leading-relaxed bg-blue-50/40 border border-blue-100 rounded-lg p-4 font-sans text-xs sm:text-sm">
                    {report.summary}
                  </p>
                </div>

                {/* Key Strengths */}
                {report.strengths.length > 0 && (
                  <div className="space-y-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                      <TrendingUp className="h-3.5 w-3.5 text-blue-600" />
                      Key Strengths
                    </h3>
                    <div className="space-y-2">
                      {report.strengths.map((item, idx) => (
                        <div
                          key={idx}
                          className="p-3.5 rounded-lg border border-slate-200 bg-white space-y-1 text-xs"
                        >
                          <span className="font-bold text-blue-700">{item.skill}</span>
                          <p className="text-slate-700 leading-relaxed">{item.insight}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Areas for Improvement */}
                {report.improvements.length > 0 && (
                  <div className="space-y-3">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                      <Target className="h-3.5 w-3.5 text-slate-600" />
                      Areas for Improvement & Action Items
                    </h3>
                    <div className="space-y-2.5">
                      {report.improvements.map((item, idx) => (
                        <div
                          key={idx}
                          className="p-3.5 rounded-lg border border-slate-200 bg-white space-y-2 text-xs"
                        >
                          <span className="font-bold text-slate-900">{item.skill}</span>
                          <p className="text-slate-700 leading-relaxed">{item.insight}</p>

                          {item.focusActions && item.focusActions.length > 0 && (
                            <div className="bg-slate-50 p-2.5 rounded border border-slate-200 space-y-1 text-[11px]">
                              <span className="font-semibold text-slate-700 block">
                                Recommended Focus Actions:
                              </span>
                              <ul className="list-disc list-inside space-y-0.5 text-slate-600">
                                {item.focusActions.map((act, aIdx) => (
                                  <li key={aIdx}>{act}</li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Recommended Next Steps */}
                {report.nextSteps.length > 0 && (
                  <div className="space-y-3 pt-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                      <ArrowRight className="h-3.5 w-3.5 text-blue-600" />
                      Recommended Next Steps
                    </h3>
                    <ol className="list-decimal list-inside space-y-2 text-xs text-slate-700 bg-slate-50 p-4 rounded-lg border border-slate-200">
                      {report.nextSteps.map((step, sIdx) => (
                        <li key={sIdx} className="leading-relaxed">
                          <span className="font-medium text-slate-900">{step}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                {/* Footer Buttons */}
                <div className="pt-4 border-t border-slate-200 flex items-center justify-between">
                  <Link href="/assessments">
                    <Button variant="secondary" size="sm" className="h-10 px-4 rounded-lg text-xs font-medium border-slate-200 text-slate-700">
                      Back to assessments
                    </Button>
                  </Link>

                  <a
                    href={`/api/assessments/${assessment.id}/report.pdf`}
                    download={`assessment-report-${assessment.id}.pdf`}
                  >
                    <Button
                      size="sm"
                      className="h-10 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium shadow-none"
                    >
                      <Download className="h-3.5 w-3.5 mr-1.5" />
                      Download summary
                    </Button>
                  </a>
                </div>
              </CardContent>
            </Card>
          </div>
        </div>
      </main>
    </div>
  );
}
