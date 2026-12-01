"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ClipboardList,
  Plus,
  ArrowRight,
  Trash2,
  AlertTriangle,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import {
  getFlowLabel,
  getStatusLabel,
  getDifficultyLabel,
  getExperienceLabel,
  formatDate,
  formatTimeLimit,
} from "@/lib/labels";

export interface AssessmentItem {
  id: string;
  flow: string;
  status: string;
  difficulty: string;
  experienceLevel?: string | null;
  timeLimitSeconds?: number | null;
  requestedCount: number;
  percentage?: number | null;
  createdAt: string | Date;
  category: { name: string };
  areaOfInterest: { name: string };
  jobTitle?: { name: string } | null;
}

interface AssessmentListClientProps {
  initialAssessments: AssessmentItem[];
}

type FilterTab = "ALL" | "READY" | "IN_PROGRESS" | "COMPLETED" | "DRAFTS";

export function AssessmentListClient({
  initialAssessments,
}: AssessmentListClientProps) {
  const [assessments, setAssessments] = useState<AssessmentItem[]>(initialAssessments);
  const [activeFilter, setActiveFilter] = useState<FilterTab>("ALL");
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [showClearDraftsModal, setShowClearDraftsModal] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const draftCount = assessments.filter((a) => a.status === "CONFIGURING").length;
  const readyCount = assessments.filter(
    (a) => a.status === "GENERATED" || a.status === "PREVIEW"
  ).length;
  const inProgressCount = assessments.filter((a) => a.status === "IN_PROGRESS").length;
  const completedCount = assessments.filter((a) => a.status === "COMPLETED").length;

  const filteredAssessments = assessments.filter((a) => {
    if (activeFilter === "READY") return a.status === "GENERATED" || a.status === "PREVIEW";
    if (activeFilter === "IN_PROGRESS") return a.status === "IN_PROGRESS";
    if (activeFilter === "COMPLETED") return a.status === "COMPLETED";
    if (activeFilter === "DRAFTS") return a.status === "CONFIGURING";
    return true;
  });

  const handleDeleteAssessment = async (id: string) => {
    setIsDeleting(true);
    setErrorMessage(null);

    const previousAssessments = [...assessments];
    setAssessments((prev) => prev.filter((a) => a.id !== id));
    setDeleteTargetId(null);

    try {
      const res = await fetch(`/api/assessments/${id}`, {
        method: "DELETE",
      });

      if (!res.ok) {
        throw new Error("Failed to delete assessment. Please try again.");
      }
    } catch (err: any) {
      setAssessments(previousAssessments);
      setErrorMessage(err.message || "Failed to delete assessment.");
    } finally {
      setIsDeleting(false);
    }
  };

  const handleClearDrafts = async () => {
    setIsDeleting(true);
    setErrorMessage(null);

    const previousAssessments = [...assessments];
    const draftsToDelete = assessments.filter((a) => a.status === "CONFIGURING");

    setAssessments((prev) => prev.filter((a) => a.status !== "CONFIGURING"));
    setShowClearDraftsModal(false);

    try {
      const deletePromises = draftsToDelete.map((d) =>
        fetch(`/api/assessments/${d.id}`, { method: "DELETE" })
      );
      const results = await Promise.all(deletePromises);

      const anyFailed = results.some((r) => !r.ok);
      if (anyFailed) {
        throw new Error("Some drafts could not be deleted. Refreshing list.");
      }
    } catch (err: any) {
      setAssessments(previousAssessments);
      setErrorMessage(err.message || "Failed to clear draft assessments.");
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="flex-1 mx-auto max-w-[1280px] w-full px-4 sm:px-6 lg:px-8 py-8">
      {errorMessage && (
        <div className="mb-6 flex items-center justify-between p-4 rounded-xl bg-red-50 border border-red-200 text-red-700 text-sm">
          <span>{errorMessage}</span>
          <button
            onClick={() => setErrorMessage(null)}
            className="text-red-700 font-medium ml-4 hover:underline text-xs"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Header row: title and description left, primary button right */}
      <div className="mb-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            Assessments
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Configure, start, and review your skill assessments.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Link href="/assessments/new" prefetch={true}>
            <Button className="h-11 px-5 rounded-lg text-sm font-medium gap-2 bg-blue-600 hover:bg-blue-700 text-white shadow-none">
              <Plus className="h-4 w-4" />
              <span>New assessment</span>
            </Button>
          </Link>
        </div>
      </div>

      {/* Filter Tabs in Sentence Case */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-3">
        <div className="flex flex-wrap items-center gap-1 sm:gap-2">
          <button
            type="button"
            onClick={() => setActiveFilter("ALL")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
              activeFilter === "ALL"
                ? "bg-blue-50 text-blue-700"
                : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
            }`}
          >
            <span>All</span>
            <span className="text-xs px-1.5 py-0.2 rounded-full bg-slate-100 text-slate-600">
              {assessments.length}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveFilter("READY")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
              activeFilter === "READY"
                ? "bg-blue-50 text-blue-700"
                : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
            }`}
          >
            <span>Ready to start</span>
            <span className="text-xs px-1.5 py-0.2 rounded-full bg-slate-100 text-slate-600">
              {readyCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveFilter("IN_PROGRESS")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
              activeFilter === "IN_PROGRESS"
                ? "bg-blue-50 text-blue-700"
                : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
            }`}
          >
            <span>In progress</span>
            <span className="text-xs px-1.5 py-0.2 rounded-full bg-slate-100 text-slate-600">
              {inProgressCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveFilter("COMPLETED")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
              activeFilter === "COMPLETED"
                ? "bg-blue-50 text-blue-700"
                : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
            }`}
          >
            <span>Completed</span>
            <span className="text-xs px-1.5 py-0.2 rounded-full bg-slate-100 text-slate-600">
              {completedCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveFilter("DRAFTS")}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
              activeFilter === "DRAFTS"
                ? "bg-blue-50 text-blue-700"
                : "text-slate-600 hover:text-slate-900 hover:bg-slate-50"
            }`}
          >
            <span>Drafts</span>
            <span className="text-xs px-1.5 py-0.2 rounded-full bg-slate-100 text-slate-600">
              {draftCount}
            </span>
          </button>
        </div>

        {/* Clear drafts as secondary action link */}
        {draftCount > 0 && (
          <button
            type="button"
            onClick={() => setShowClearDraftsModal(true)}
            className="text-xs text-slate-500 hover:text-red-600 transition-colors font-medium"
          >
            Clear drafts ({draftCount})
          </button>
        )}
      </div>

      {filteredAssessments.length === 0 ? (
        <div className="mt-8">
          <EmptyState
            icon={<ClipboardList className="h-6 w-6 text-slate-400" />}
            title="No assessments found"
            description={
              activeFilter === "ALL"
                ? "You haven't created any assessments yet. Get started by selecting an area from our catalog."
                : `No assessments currently in the "${activeFilter.toLowerCase().replace(/_/g, " ")}" category.`
            }
            actionLabel={activeFilter === "ALL" ? "Create assessment" : undefined}
          />
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredAssessments.map((a) => {
            const timeFormatted = formatTimeLimit(a.timeLimitSeconds);
            const expLevel = a.experienceLevel ? getExperienceLabel(a.experienceLevel) : getDifficultyLabel(a.difficulty);
            const statusLabel = getStatusLabel(a.status);
            const flowLabel = getFlowLabel(a.flow);

            return (
              <Card
                key={a.id}
                className="flex flex-col justify-between bg-white border border-slate-200 rounded-xl transition-all hover:shadow-sm"
              >
                <CardHeader className="p-5 pb-3">
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="rounded-md bg-blue-50 border border-blue-100 px-2.5 py-0.5 text-xs font-medium text-blue-700">
                      {flowLabel}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-slate-400">
                        {formatDate(a.createdAt)}
                      </span>
                      <button
                        type="button"
                        aria-label={`Delete assessment ${a.jobTitle?.name || a.areaOfInterest.name}`}
                        onClick={() => setDeleteTargetId(a.id)}
                        className="text-slate-400 hover:text-red-600 p-1 rounded transition-colors"
                        title="Delete assessment"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <CardTitle className="text-base font-semibold text-slate-900 line-clamp-1">
                    {a.jobTitle?.name || a.areaOfInterest.name}
                  </CardTitle>
                  <CardDescription className="text-xs text-slate-500 mt-0.5">
                    {a.category.name} → {a.areaOfInterest.name}
                  </CardDescription>
                </CardHeader>

                <CardContent className="p-5 pt-0">
                  <div className="flex items-center justify-between text-xs text-slate-500 mb-4 border-t border-slate-100 pt-3">
                    <span>
                      {a.requestedCount} questions · {timeFormatted} · {expLevel}
                    </span>
                    <span
                      className={`font-medium px-2 py-0.5 rounded-md text-xs ${
                        a.status === "COMPLETED"
                          ? "bg-slate-100 text-slate-800"
                          : a.status === "IN_PROGRESS"
                          ? "bg-blue-50 text-blue-700 border border-blue-200"
                          : a.status === "PREVIEW" || a.status === "GENERATED"
                          ? "bg-blue-50 text-blue-700 border border-blue-100"
                          : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {statusLabel}
                    </span>
                  </div>

                  <div className="flex items-center justify-end">
                    {(() => {
                      if (a.status === "COMPLETED") {
                        return (
                          <Link href={`/assessments/${a.id}/result`} prefetch={false} className="w-full sm:w-auto">
                            <Button
                              variant="secondary"
                              size="sm"
                              className="h-10 px-4 rounded-lg text-xs font-medium w-full sm:w-auto gap-1.5 text-blue-700 border-blue-200 hover:bg-blue-50"
                            >
                              <span>View result ({Math.round(Number(a.percentage || 0))}%)</span>
                              <ArrowRight className="h-3.5 w-3.5" />
                            </Button>
                          </Link>
                        );
                      }
                      if (a.status === "IN_PROGRESS") {
                        return (
                          <Link href={`/assessments/${a.id}/take`} prefetch={false} className="w-full sm:w-auto">
                            <Button
                              size="sm"
                              className="h-10 px-4 rounded-lg text-xs font-medium w-full sm:w-auto gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
                            >
                              <span>Resume test</span>
                              <ArrowRight className="h-3.5 w-3.5" />
                            </Button>
                          </Link>
                        );
                      }
                      if (a.status === "PREVIEW") {
                        return (
                          <Link href={`/assessments/${a.id}/preview`} prefetch={false} className="w-full sm:w-auto">
                            <Button
                              size="sm"
                              className="h-10 px-4 rounded-lg text-xs font-medium w-full sm:w-auto gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
                            >
                              <span>Preview questions</span>
                              <ArrowRight className="h-3.5 w-3.5" />
                            </Button>
                          </Link>
                        );
                      }
                      if (a.status === "GENERATED") {
                        return (
                          <Link href={`/assessments/${a.id}/take`} prefetch={false} className="w-full sm:w-auto">
                            <Button
                              size="sm"
                              className="h-10 px-4 rounded-lg text-xs font-medium w-full sm:w-auto gap-1.5 bg-blue-600 hover:bg-blue-700 text-white"
                            >
                              <span>Start test</span>
                              <ArrowRight className="h-3.5 w-3.5" />
                            </Button>
                          </Link>
                        );
                      }
                      if (a.status === "ABANDONED") {
                        return (
                          <Button
                            variant="secondary"
                            size="sm"
                            disabled
                            className="h-10 px-4 rounded-lg text-xs font-medium w-full sm:w-auto opacity-60 text-slate-500"
                          >
                            <span>Abandoned</span>
                          </Button>
                        );
                      }
                      // CONFIGURING
                      const targetUrl =
                        a.flow === "GENERAL"
                          ? `/assessments/${a.id}/generate`
                          : `/assessments/${a.id}/jd`;
                      return (
                        <Link href={targetUrl} prefetch={false} className="w-full sm:w-auto">
                          <Button
                            variant="secondary"
                            size="sm"
                            className="h-10 px-4 rounded-lg text-xs font-medium w-full sm:w-auto gap-1.5 text-slate-700 border-slate-200 hover:bg-slate-50"
                          >
                            <span>Continue setup</span>
                            <ArrowRight className="h-3.5 w-3.5" />
                          </Button>
                        </Link>
                      );
                    })()}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Delete Single Assessment Confirmation Modal */}
      {deleteTargetId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center gap-3 text-red-600">
              <div className="p-2 rounded-full bg-red-50 border border-red-200">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <h3 className="text-lg font-semibold text-slate-900">Confirm deletion</h3>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Delete this assessment? This cannot be undone.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setDeleteTargetId(null)}
                disabled={isDeleting}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="bg-red-600 hover:bg-red-700 text-white"
                onClick={() => handleDeleteAssessment(deleteTargetId)}
                disabled={isDeleting}
              >
                {isDeleting ? (
                  <span className="flex items-center gap-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Deleting...
                  </span>
                ) : (
                  "Delete"
                )}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Clear Drafts Confirmation Modal */}
      {showClearDraftsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-sm p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center gap-3 text-red-600">
              <div className="p-2 rounded-full bg-red-50 border border-red-200">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <h3 className="text-lg font-semibold text-slate-900">Clear drafts</h3>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed">
              Delete all unfinished draft assessments? This cannot be undone.
            </p>
            <div className="flex items-center justify-end gap-3 pt-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setShowClearDraftsModal(false)}
                disabled={isDeleting}
              >
                Cancel
              </Button>
              <Button
                size="sm"
                className="bg-red-600 hover:bg-red-700 text-white"
                onClick={handleClearDrafts}
                disabled={isDeleting}
              >
                {isDeleting ? (
                  <span className="flex items-center gap-1.5">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Deleting...
                  </span>
                ) : (
                  "Delete all drafts"
                )}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
