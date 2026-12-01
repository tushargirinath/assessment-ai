"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { ArrowLeft, Sparkles, FileText, Upload, Check, AlertCircle, Loader2 } from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Stepper, SETUP_STEPS } from "@/components/ui/stepper";
import { JobDescriptionDTO } from "@/lib/dto/jd.dto";
import { getFlowLabel, getExperienceLabel } from "@/lib/labels";

interface AssessmentSummary {
  id: string;
  flow: string;
  mode: string;
  categoryName: string;
  areaName: string;
  jobTitleName: string;
  experienceLevel: string | null;
  requestedCount: number;
}

interface JdClientProps {
  assessment: AssessmentSummary;
  initialJds: JobDescriptionDTO[];
  defaultJdId: string | null;
}

type TabType = "LIBRARY" | "GENERATE" | "PASTE";

export function JdClient({ assessment, initialJds, defaultJdId }: JdClientProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<TabType>(initialJds.length > 0 ? "LIBRARY" : "GENERATE");
  const [selectedJdId, setSelectedJdId] = useState<string | null>(defaultJdId || (initialJds[0]?.id ?? null));
  const [pastedText, setPastedText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedLibraryJd = initialJds.find((j) => j.id === selectedJdId);

  const handleFinalize = async () => {
    setError(null);
    setSubmitting(true);

    try {
      let payload: any;
      if (activeTab === "LIBRARY") {
        if (!selectedJdId) {
          setError("Please select a job description from the library.");
          setSubmitting(false);
          return;
        }
        payload = { existingJdId: selectedJdId };
      } else if (activeTab === "GENERATE") {
        payload = { generate: true };
      } else if (activeTab === "PASTE") {
        if (pastedText.trim().length < 50) {
          setError("Pasted job description must be at least 50 characters.");
          setSubmitting(false);
          return;
        }
        if (pastedText.trim().length > 10000) {
          setError("Pasted job description cannot exceed 10,000 characters.");
          setSubmitting(false);
          return;
        }
        payload = { pastedText: pastedText.trim() };
      }

      const res = await fetch(`/api/assessments/${assessment.id}/jd`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      let data: any = {};
      try {
        const text = await res.text();
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { error: `Server error (${res.status})` };
      }

      if (!res.ok) {
        throw new Error(data.error || `Failed to finalize job description (status ${res.status})`);
      }

      router.push(`/assessments/${assessment.id}/skills`);
    } catch (err: any) {
      setError(err.message || "An unexpected error occurred. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Step Indicator */}
      <div className="border-b border-slate-200 pb-4">
        <Stepper steps={SETUP_STEPS} currentStepIndex={3} />
      </div>

      <div>
        <Link
          href="/assessments"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 mb-2"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to assessments
        </Link>
        <span className="text-xs font-semibold text-blue-600 block mb-1">
          Step 4 of 6 · Job description
        </span>
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
          Job description for {assessment.jobTitleName}
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Choose a library description, generate one with AI, or paste your own requirements to map core skills.
        </p>
      </div>

      {/* Role Context Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium px-2 py-0.5 rounded-md bg-blue-50 text-blue-700">
                {getFlowLabel(assessment.flow)}
              </span>
              <span className="text-slate-300">•</span>
              <span className="text-xs text-slate-500">{assessment.categoryName} → {assessment.areaName}</span>
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="rounded-md bg-slate-50 border border-slate-200 px-2.5 py-1 text-slate-700">
              Level: {getExperienceLabel(assessment.experienceLevel) || "All levels"}
            </span>
            <span className="rounded-md bg-slate-50 border border-slate-200 px-2.5 py-1 text-slate-700">
              Mode: {assessment.mode === "CODING" ? "Coding" : "Multiple choice"}
            </span>
            <span className="rounded-md bg-slate-50 border border-slate-200 px-2.5 py-1 text-slate-700">
              {assessment.requestedCount} questions
            </span>
          </div>
        </div>
      </div>

      {/* Error alert banner */}
      {error && (
        <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <AlertCircle className="h-5 w-5 text-red-600 shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-medium">Error finalizing job description</p>
            <p className="mt-1 text-red-700">{error}</p>
          </div>
        </div>
      )}

      {/* Mode / Tab Selector with clean solid pill styling */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <button
          type="button"
          onClick={() => setActiveTab("LIBRARY")}
          className={`flex items-center justify-center gap-2.5 rounded-xl border p-3.5 text-sm font-medium transition-all ${
            activeTab === "LIBRARY"
              ? "border-blue-600 bg-blue-50 text-blue-700 ring-1 ring-blue-600 font-semibold"
              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          <FileText className="h-4 w-4" />
          <span>From library ({initialJds.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("GENERATE")}
          className={`flex items-center justify-center gap-2.5 rounded-xl border p-3.5 text-sm font-medium transition-all ${
            activeTab === "GENERATE"
              ? "border-blue-600 bg-blue-50 text-blue-700 ring-1 ring-blue-600 font-semibold"
              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          <Sparkles className="h-4 w-4" />
          <span>Generate with AI</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab("PASTE")}
          className={`flex items-center justify-center gap-2.5 rounded-xl border p-3.5 text-sm font-medium transition-all ${
            activeTab === "PASTE"
              ? "border-blue-600 bg-blue-50 text-blue-700 ring-1 ring-blue-600 font-semibold"
              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          <Upload className="h-4 w-4" />
          <span>Paste your own</span>
        </button>
      </div>

      {/* Tab 1: Library JDs */}
      {activeTab === "LIBRARY" && (
        <div className="space-y-4">
          {initialJds.length === 0 ? (
            <Card className="rounded-xl border border-slate-200 bg-white shadow-none">
              <CardContent className="py-12 text-center">
                <FileText className="h-10 w-10 text-slate-400 mx-auto mb-3" />
                <h3 className="text-base font-semibold text-slate-900">No library descriptions available</h3>
                <p className="text-sm text-slate-500 max-w-md mx-auto mt-1 mb-6">
                  There are no pre-seeded library job descriptions for this role. You can generate one with AI or paste your own.
                </p>
                <Button onClick={() => setActiveTab("GENERATE")} className="bg-blue-600 hover:bg-blue-700 text-white">
                  <Sparkles className="h-4 w-4 mr-2" />
                  Generate with AI
                </Button>
              </CardContent>
            </Card>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-start">
              {/* Left Column: List of JDs */}
              <div className="md:col-span-5 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Available job descriptions
                </h3>
                {initialJds.map((jd) => {
                  const isSelected = jd.id === selectedJdId;
                  return (
                    <div
                      key={jd.id}
                      onClick={() => setSelectedJdId(jd.id)}
                      className={`cursor-pointer rounded-xl border p-4 transition-all ${
                        isSelected
                          ? "border-blue-600 bg-blue-50 ring-1 ring-blue-600"
                          : "border-slate-200 bg-white hover:border-slate-300"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-sm text-slate-900">{jd.title}</span>
                            {jd.isDefault && (
                              <span className="rounded bg-blue-100 text-blue-700 text-[10px] font-semibold px-1.5 py-0.5">
                                Default
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-500 mt-1">
                            Level: {getExperienceLabel(jd.experienceLevel) || "All levels"} • {jd.skills.length} skills tagged
                          </p>
                        </div>
                        {isSelected && <Check className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Right Column: Preview of Selected JD */}
              <div className="md:col-span-7">
                {selectedLibraryJd ? (
                  <Card className="rounded-xl border border-slate-200 bg-white shadow-none">
                    <CardHeader className="border-b border-slate-200 p-4 pb-3">
                      <CardTitle className="text-base font-semibold text-slate-900">{selectedLibraryJd.title}</CardTitle>
                      <CardDescription className="text-xs text-slate-500">
                        Level: {getExperienceLabel(selectedLibraryJd.experienceLevel) || "All levels"}
                      </CardDescription>
                    </CardHeader>
                    <CardContent className="p-4 space-y-4">
                      {selectedLibraryJd.skills.length > 0 && (
                        <div>
                          <p className="text-xs font-medium text-slate-500 mb-2">
                            Associated skills ({selectedLibraryJd.skills.length})
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {selectedLibraryJd.skills.map((s) => (
                              <span
                                key={s.id}
                                className="inline-flex items-center rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700"
                              >
                                {s.name}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      <div>
                        <p className="text-xs font-medium text-slate-500 mb-2">
                          Description preview
                        </p>
                        {/* 400px max height with formatted Inter text */}
                        <div className="max-h-[400px] overflow-y-auto rounded-xl border border-slate-200 bg-white p-4 font-sans text-sm text-slate-800 leading-relaxed whitespace-pre-line">
                          {selectedLibraryJd.content}
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                ) : (
                  <Card className="rounded-xl border border-slate-200 bg-white shadow-none">
                    <CardContent className="py-12 text-center text-slate-500 text-sm">
                      Select a job description to preview its content and skills.
                    </CardContent>
                  </Card>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Generate with AI */}
      {activeTab === "GENERATE" && (
        <Card className="rounded-xl border border-slate-200 bg-white shadow-none">
          <CardHeader className="p-5 pb-3 border-b border-slate-200">
            <CardTitle className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-blue-600" />
              Generate targeted job description with AI
            </CardTitle>
            <CardDescription className="text-xs text-slate-500">
              AI will synthesize a comprehensive role description tailored to your assessment parameters, and automatically map canonical skills.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-5 space-y-4">
            <div className="rounded-xl border border-blue-100 bg-blue-50/50 p-4 text-xs text-slate-700 space-y-2">
              <p className="font-semibold text-blue-900">Generation context:</p>
              <ul className="list-disc pl-5 space-y-1 text-slate-600">
                <li>Role title: <strong className="text-slate-900">{assessment.jobTitleName}</strong></li>
                <li>Domain: <strong className="text-slate-900">{assessment.categoryName} → {assessment.areaName}</strong></li>
                <li>Target level: <strong className="text-slate-900">{getExperienceLabel(assessment.experienceLevel) || "Mid-level"}</strong></li>
                <li>Canonical skills from our verified catalog will be automatically extracted.</li>
              </ul>
            </div>

            <p className="text-xs text-slate-500">
              Clicking &ldquo;Continue&rdquo; below will generate the description and proceed to skills selection.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Tab 3: Paste Custom JD */}
      {activeTab === "PASTE" && (
        <Card className="rounded-xl border border-slate-200 bg-white shadow-none">
          <CardHeader className="p-5 pb-3 border-b border-slate-200">
            <CardTitle className="text-base font-semibold text-slate-900">
              Paste your own job description
            </CardTitle>
            <CardDescription className="text-xs text-slate-500">
              Paste any real-world job posting text. Canonical skills will be deterministically matched and extracted against our catalog.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-5 space-y-4">
            <div className="space-y-2">
              <div className="flex justify-between text-xs text-slate-500">
                <label htmlFor="pasted-jd" className="font-medium text-slate-700">
                  Job description text
                </label>
                <span className={pastedText.length < 50 || pastedText.length > 10000 ? "text-amber-600 font-semibold" : "text-slate-500"}>
                  {pastedText.length} / 10,000 characters (min 50)
                </span>
              </div>
              <textarea
                id="pasted-jd"
                rows={10}
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder="Paste the job requirements, responsibilities, and required qualifications here..."
                className="w-full rounded-xl border border-slate-200 bg-white p-4 font-sans text-sm text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 leading-relaxed"
              />
            </div>
          </CardContent>
        </Card>
      )}

      {/* Action Bar Sticky at Bottom */}
      <div className="sticky bottom-0 z-10 bg-white/95 backdrop-blur-sm border-t border-slate-200 py-4 mt-8 flex items-center justify-between">
        <Link href="/assessments">
          <Button variant="secondary" disabled={submitting} className="h-11 px-5 rounded-lg text-sm font-medium border-slate-200 text-slate-700">
            Back
          </Button>
        </Link>

        <Button
          onClick={handleFinalize}
          disabled={submitting || (activeTab === "LIBRARY" && !selectedJdId) || (activeTab === "PASTE" && pastedText.trim().length < 50)}
          className="h-11 px-6 rounded-lg text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white min-w-36 shadow-none"
        >
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 mr-2 animate-spin" />
              Processing...
            </>
          ) : (
            "Continue"
          )}
        </Button>
      </div>
    </div>
  );
}
