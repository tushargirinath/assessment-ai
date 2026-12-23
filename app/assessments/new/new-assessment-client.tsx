"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { TopBar } from "@/components/layout/top-bar";
import { Stepper, SETUP_STEPS, GENERAL_SETUP_STEPS } from "@/components/ui/stepper";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorState } from "@/components/ui/error-state";
import { SkillsCombobox } from "@/components/assessment/skills-combobox";
import {
  CategoryDTO,
  AreaOfInterestDTO,
  JobTitleDTO,
  SkillDTO,
} from "@/lib/dto/catalog.dto";
import {
  DIFFICULTIES,
  EXPERIENCE_LEVELS,
  QUESTION_LIMITS,
  Difficulty,
  ExperienceLevel,
  AssessmentMode,
} from "@/lib/constants";
import {
  getDifficultyLabel,
  getExperienceLabel,
  getFlowLabel,
} from "@/lib/labels";
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Code,
  FileQuestion,
  Loader2,
} from "lucide-react";

// Client-side in-memory cache for area job titles to make step navigation instant
const areaJobTitlesCache = new Map<string, JobTitleDTO[]>();

function prefetchAreaJobTitles(slug: string) {
  if (areaJobTitlesCache.has(slug)) return;
  fetch(`/api/catalog/areas/${slug}`)
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (data?.area?.jobTitles) {
        areaJobTitlesCache.set(slug, data.area.jobTitles);
      }
    })
    .catch(() => {});
}

interface NewAssessmentClientProps {
  userEmail?: string | null;
  codingRequiresLibrary?: boolean;
}

export function NewAssessmentClient({
  userEmail,
  codingRequiresLibrary = true,
}: NewAssessmentClientProps) {
  const router = useRouter();

  // Catalog state
  const [categories, setCategories] = React.useState<CategoryDTO[]>([]);
  const [loadingCatalog, setLoadingCatalog] = React.useState(true);
  const [catalogError, setCatalogError] = React.useState<string | null>(null);

  // Selection state
  const [selectedCategory, setSelectedCategory] = React.useState<CategoryDTO | null>(null);
  const [selectedArea, setSelectedArea] = React.useState<AreaOfInterestDTO | null>(null);
  const [jobTitles, setJobTitles] = React.useState<JobTitleDTO[]>([]);
  const [loadingJobTitles, setLoadingJobTitles] = React.useState(false);
  const [selectedJobTitle, setSelectedJobTitle] = React.useState<JobTitleDTO | null>(null);
  const [codingAvailableForRole, setCodingAvailableForRole] = React.useState<boolean | null>(null);

  // Flow & Form state
  const [isCustom, setIsCustom] = React.useState(false);
  const [difficulty, setDifficulty] = React.useState<Difficulty>("MEDIUM");
  const [experienceLevel, setExperienceLevel] = React.useState<ExperienceLevel>("MID");
  const [mode, setMode] = React.useState<AssessmentMode>("MCQ");
  const [requestedCount, setRequestedCount] = React.useState<number>(QUESTION_LIMITS.MCQ.default);
  const [previewEnabled, setPreviewEnabled] = React.useState<boolean>(true);
  const [selectedSkills, setSelectedSkills] = React.useState<SkillDTO[]>([]);
  const [timerMode, setTimerMode] = React.useState<"RECOMMENDED" | "CUSTOM" | "OFF">("RECOMMENDED");
  const [customMinutes, setCustomMinutes] = React.useState<number>(30);
  const [availability, setAvailability] = React.useState<{
    availableLibraryCount: number;
    neededAiCount: number;
    canFulfillFromLibraryOnly: boolean;
  } | null>(null);
  const [runnerReady, setRunnerReady] = React.useState<boolean>(true);

  React.useEffect(() => {
    // Warm up the AI service in the background when a signed-in user opens the setup screen
    fetch("/api/ai/warmup", { method: "POST" }).catch(() => {});
    fetch("/api/runner/health")
      .then((res) => (res.ok ? res.json() : { ready: false }))
      .then((data) => {
        const isReady = Boolean(data?.ready);
        setRunnerReady(isReady);
        if (!isReady) {
          setMode("MCQ");
        }
      })
      .catch(() => {
        setRunnerReady(false);
        setMode("MCQ");
      });
  }, []);

  const isGeneral = selectedArea?.assessmentClassification === "GENERAL";

  const activeFlow = isGeneral
    ? "GENERAL"
    : isCustom
    ? "BASIC_SKILLS_MCQ"
    : selectedJobTitle?.assessmentFlow || "BASIC_MCQ";

  // Probe library availability to inform user of needed AI questions
  React.useEffect(() => {
    if (!selectedCategory || !selectedArea) return;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch("/api/assessments/availability", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            flow: activeFlow,
            categoryId: selectedCategory.id,
            areaOfInterestId: selectedArea.id,
            jobTitleId: selectedJobTitle?.id || null,
            difficulty,
            experienceLevel: isGeneral ? null : experienceLevel,
            requestedCount,
            mode,
            skillIds: selectedSkills.map((s) => s.id),
          }),
        });
        if (res.ok) {
          const data = await res.json();
          setAvailability(data);
        }
      } catch {
        // probe network fallback
      }
    }, 250);

    return () => clearTimeout(timer);
  }, [
    selectedCategory,
    selectedArea,
    selectedJobTitle,
    difficulty,
    experienceLevel,
    requestedCount,
    mode,
    selectedSkills,
    activeFlow,
    isGeneral,
  ]);

  const computedTimeLimitSeconds = React.useMemo(() => {
    if (timerMode === "OFF") return null;
    if (timerMode === "CUSTOM") return Math.min(18000, Math.max(300, customMinutes * 60));
    if (mode === "CODING") {
      return Math.min(18000, Math.max(300, requestedCount * 30 * 60));
    } else {
      return Math.min(18000, Math.max(300, requestedCount * 60));
    }
  }, [timerMode, customMinutes, mode, requestedCount]);

  const recommendedMins = React.useMemo(() => {
    if (mode === "CODING") {
      return Math.round(Math.min(300, Math.max(5, requestedCount * 30)));
    }
    return Math.round(Math.min(300, Math.max(5, requestedCount)));
  }, [mode, requestedCount]);

  // Submitting state
  const [submitting, setSubmitting] = React.useState(false);
  const [submitError, setSubmitError] = React.useState<string | null>(null);

  // Fetch initial catalog with prefetching
  React.useEffect(() => {
    async function loadCatalog() {
      try {
        setLoadingCatalog(true);
        const res = await fetch("/api/catalog/categories");
        if (!res.ok) throw new Error("Failed to load assessment catalog");
        const data = await res.json();
        const loadedCategories: CategoryDTO[] = data.categories || [];
        setCategories(loadedCategories);

        if (loadedCategories.length > 0) {
          for (const area of loadedCategories[0].areas) {
            if (area.assessmentClassification === "ROLE_BASED") {
              prefetchAreaJobTitles(area.slug);
            }
          }
        }
      } catch (err: any) {
        setCatalogError(err?.message || "Failed to load catalog");
      } finally {
        setLoadingCatalog(false);
      }
    }
    loadCatalog();
  }, []);

  // Fetch or retrieve cached job titles when a role-based area is selected
  React.useEffect(() => {
    if (selectedArea && selectedArea.assessmentClassification === "ROLE_BASED") {
      const cached = areaJobTitlesCache.get(selectedArea.slug);
      if (cached) {
        setJobTitles(cached);
        setLoadingJobTitles(false);
        return;
      }

      async function loadJobTitles() {
        try {
          setLoadingJobTitles(true);
          const res = await fetch(`/api/catalog/areas/${selectedArea!.slug}`);
          if (!res.ok) throw new Error("Failed to load job titles");
          const data = await res.json();
          const titles = data.area?.jobTitles || [];
          areaJobTitlesCache.set(selectedArea!.slug, titles);
          setJobTitles(titles);
        } catch (err: any) {
          console.error(err);
        } finally {
          setLoadingJobTitles(false);
        }
      }
      loadJobTitles();
    } else {
      setJobTitles([]);
    }
  }, [selectedArea]);

  // Adjust requested count when mode toggles
  React.useEffect(() => {
    if (mode === "CODING") {
      if (requestedCount > QUESTION_LIMITS.CODING.max) {
        setRequestedCount(QUESTION_LIMITS.CODING.default);
      }
    } else {
      if (requestedCount < QUESTION_LIMITS.MCQ.min) {
        setRequestedCount(QUESTION_LIMITS.MCQ.default);
      }
    }
  }, [mode, requestedCount]);

  // Wizard step computation
  const currentStepIndex = !selectedArea
    ? 0
    : isGeneral
    ? 1
    : !selectedJobTitle
    ? 1
    : 2;

  const currentStepNumber = !selectedArea ? 1 : isGeneral ? 2 : !selectedJobTitle ? 2 : 3;

  function handleSelectArea(cat: CategoryDTO, area: AreaOfInterestDTO) {
    setSelectedCategory(cat);
    setSelectedArea(area);
    setSelectedJobTitle(null);
    setIsCustom(false);
    setSelectedSkills([]);
    setSubmitError(null);

    if (area.assessmentClassification === "GENERAL") {
      setRequestedCount(QUESTION_LIMITS.MCQ.default);
      setMode("MCQ");
    }
  }

  function handleSelectJobTitle(jt: JobTitleDTO) {
    setSelectedJobTitle(jt);
    setIsCustom(false);
    setSelectedSkills([]);
    setSubmitError(null);
    setCodingAvailableForRole(null);

    if (jt.supportsCodingMode) {
      fetch(`/api/catalog/job-titles/${encodeURIComponent(jt.slug)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          const avail = Boolean(data?.jobTitle?.codingAvailable);
          setCodingAvailableForRole(avail);
          if (codingRequiresLibrary && !avail) {
            setMode("MCQ");
            setRequestedCount(QUESTION_LIMITS.MCQ.default);
          }
        })
        .catch(() => {
          // Keep current state on transient lookup error; server validates on submit
        });
    }

    if (jt.assessmentFlow === "CODING" && runnerReady && (!codingRequiresLibrary || jt.codingAvailable !== false)) {
      setMode("CODING");
      setRequestedCount(QUESTION_LIMITS.CODING.default);
    } else {
      setMode("MCQ");
      setRequestedCount(QUESTION_LIMITS.MCQ.default);
    }
  }

  function handleBack() {
    setSubmitError(null);
    if (currentStepIndex === 2) {
      if (isCustom) {
        setIsCustom(false);
      } else {
        setSelectedJobTitle(null);
      }
    } else if (currentStepIndex === 1) {
      setSelectedArea(null);
      setSelectedJobTitle(null);
      setIsCustom(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    setSubmitting(true);

    try {
      const payload = {
        categoryId: selectedCategory!.id,
        areaOfInterestId: selectedArea!.id,
        jobTitleId: selectedJobTitle?.id || null,
        isCustom,
        difficulty,
        experienceLevel: isGeneral ? null : experienceLevel,
        requestedCount,
        previewEnabled,
        mode,
        timeLimitSeconds: computedTimeLimitSeconds,
        skillIds: selectedSkills.map((s) => s.id),
      };

      const res = await fetch("/api/assessments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to create assessment");
      }

      const created = data.assessment;
      if (created.flow === "GENERAL") {
        router.push(`/assessments/${created.id}/generate`);
      } else {
        router.push(`/assessments/${created.id}/jd`);
      }
    } catch (err: any) {
      setSubmitError(err?.message || "An unexpected error occurred");
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-background font-sans">
      <TopBar userEmail={userEmail} />

      <main className="flex-1 mx-auto max-w-[1280px] w-full px-4 sm:px-6 lg:px-8 py-8">
        {/* Global Standard Step Indicator */}
        <div className="mb-8 border-b border-slate-200 pb-4">
          <Stepper
            steps={isGeneral ? GENERAL_SETUP_STEPS : SETUP_STEPS}
            currentStepIndex={currentStepIndex}
          />
        </div>

        {/* STEP 1: Select Category & Area */}
        {currentStepIndex === 0 && (
          <div className="space-y-8">
            <div>
              <span className="text-xs font-semibold text-blue-600 block mb-1">
                Step 1 of 6 · Area
              </span>
              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
                Choose an area of interest
              </h1>
              <p className="mt-1 text-sm text-slate-500">
                Select a domain to begin your assessment. General aptitude evaluates core reasoning, while role-based tracks assess domain skills.
              </p>
            </div>

            {loadingCatalog ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {[1, 2, 3, 4, 5, 6].map((i) => (
                  <Skeleton key={i} className="h-44 rounded-xl" />
                ))}
              </div>
            ) : catalogError ? (
              <ErrorState
                title="Could not load catalog"
                description={catalogError}
                onRetry={() => window.location.reload()}
              />
            ) : (
              <div className="space-y-10">
                {categories.map((category) => (
                  <div key={category.id} className="space-y-4">
                    <div className="border-b border-slate-200 pb-2 flex items-center justify-between">
                      <h2 className="text-base font-semibold text-slate-900">
                        {category.name} ({category.areas.length})
                      </h2>
                      {category.description && (
                        <p className="text-xs text-slate-500 hidden sm:block">
                          {category.description}
                        </p>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                      {category.areas.map((area) => {
                        const isGeneralArea = area.assessmentClassification === "GENERAL";
                        return (
                          <Card
                            key={area.id}
                            onMouseEnter={() => {
                              if (!isGeneralArea) {
                                prefetchAreaJobTitles(area.slug);
                              }
                            }}
                            onClick={() => handleSelectArea(category, area)}
                            className="bg-white border border-slate-200 rounded-xl p-5 hover:border-blue-500 hover:shadow-sm transition-all cursor-pointer flex flex-col justify-between"
                          >
                            <CardHeader className="p-0 pb-3">
                              <div className="flex items-center justify-between gap-2 mb-2">
                                <span
                                  className={`text-xs font-medium px-2 py-0.5 rounded-md ${
                                    isGeneralArea
                                      ? "bg-slate-100 text-slate-700"
                                      : "bg-blue-50 text-blue-700"
                                  }`}
                                >
                                  {isGeneralArea
                                    ? "General aptitude (no specific role)"
                                    : "Role-based"}
                                </span>
                              </div>
                              <CardTitle className="text-base font-semibold text-slate-900">
                                {area.name}
                              </CardTitle>
                              {area.description && (
                                <CardDescription className="text-xs text-slate-500 line-clamp-2 mt-1 leading-relaxed">
                                  {area.description}
                                </CardDescription>
                              )}
                            </CardHeader>
                            <CardContent className="p-0 pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-medium text-blue-600">
                              <span>Select area</span>
                              <ChevronRight className="h-4 w-4 text-slate-400 group-hover:text-blue-600" />
                            </CardContent>
                          </Card>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* STEP 2: Select Job Title (Role-Based only) */}
        {currentStepIndex === 1 && !isGeneral && (
          <div className="space-y-6">
            <div>
              <button
                type="button"
                onClick={handleBack}
                className="inline-flex items-center text-xs font-medium text-blue-600 hover:text-blue-700 mb-2"
              >
                <ArrowLeft className="h-3.5 w-3.5 mr-1" />
                Back to areas
              </button>
              <span className="text-xs font-semibold text-blue-600 block mb-1">
                Step 2 of 6 · Role
              </span>
              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
                Select a role in {selectedArea?.name}
              </h1>
              <p className="mt-1 text-sm text-slate-500">
                Choose the specific role you would like to be assessed for.
              </p>
            </div>

            {loadingJobTitles ? (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {[1, 2, 3].map((i) => (
                  <Skeleton key={i} className="h-44 rounded-xl" />
                ))}
              </div>
            ) : jobTitles.length === 0 ? (
              <Card className="rounded-xl border border-slate-200">
                <CardContent className="py-12 text-center text-slate-500 text-sm">
                  No active roles available for this area yet.
                </CardContent>
              </Card>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {jobTitles.map((jt) => (
                  <Card
                    key={jt.id}
                    onClick={() => handleSelectJobTitle(jt)}
                    className="bg-white border border-slate-200 rounded-xl p-5 hover:border-blue-500 hover:shadow-sm transition-all cursor-pointer flex flex-col justify-between"
                  >
                    <CardHeader className="p-0 pb-3">
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <span className="text-xs font-medium px-2 py-0.5 rounded-md bg-blue-50 text-blue-700">
                          {jt.assessmentFlow === "CODING" ? "Coding" : "Role-based MCQ"}
                        </span>
                        {jt.supportsCodingMode && (
                          <span className="text-xs text-slate-500 flex items-center gap-1">
                            <Code className="h-3 w-3" /> Coding option
                          </span>
                        )}
                      </div>
                      <CardTitle className="text-base font-semibold text-slate-900">{jt.name}</CardTitle>
                      {jt.description && (
                        <CardDescription className="text-xs text-slate-500 line-clamp-2 mt-1 leading-relaxed">
                          {jt.description}
                        </CardDescription>
                      )}
                    </CardHeader>
                    <CardContent className="p-0 pt-3 border-t border-slate-100 flex items-center justify-between text-xs font-medium text-blue-600">
                      <span>Configure role</span>
                      <ChevronRight className="h-4 w-4 text-slate-400" />
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}

        {/* STEP 3: Configure Assessment Parameters */}
        {((isGeneral && currentStepIndex === 1) || (!isGeneral && currentStepIndex === 2)) && (
          <div className="space-y-6">
            <div>
              <button
                type="button"
                onClick={handleBack}
                className="inline-flex items-center text-xs font-medium text-blue-600 hover:text-blue-700 mb-2"
              >
                <ArrowLeft className="h-3.5 w-3.5 mr-1" />
                {isGeneral ? "Back to areas" : "Back to roles"}
              </button>
              <span className="text-xs font-semibold text-blue-600 block mb-1">
                Step {currentStepNumber} of {isGeneral ? 3 : 6} · Setup
              </span>
              <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
                Configure assessment
              </h1>
              <p className="mt-1 text-sm text-slate-500">
                {isGeneral
                  ? `General assessment: ${selectedArea?.name}`
                  : `Role: ${selectedJobTitle?.name} (${selectedArea?.name})`}
              </p>
            </div>

            {submitError && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-800">
                {submitError}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
              {/* Form Card (col-span-8) */}
              <div className="lg:col-span-8">
                <Card className="border border-slate-200 rounded-xl bg-white shadow-none">
                  <CardContent className="p-6">
                    <form onSubmit={handleSubmit} className="space-y-6">
                      {/* Mode Selector (Coding vs MCQ) */}
                      {!isGeneral && selectedJobTitle?.supportsCodingMode && (
                        <div className="space-y-2">
                          <label className="block text-sm font-medium text-slate-700">
                            Assessment mode
                          </label>
                          {codingRequiresLibrary && codingAvailableForRole === false ? (
                            <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                              <span className="font-medium text-slate-800">Multiple choice (MCQ)</span> — Coding challenges for this role are not available yet.
                            </div>
                          ) : (
                            <>
                              <div className="grid grid-cols-2 gap-3">
                                <button
                                  type="button"
                                  onClick={() => setMode("MCQ")}
                                  className={`flex items-center justify-center gap-2 p-3 rounded-lg border text-sm font-medium transition-all ${
                                    mode === "MCQ"
                                      ? "border-blue-600 bg-blue-50 text-blue-700 ring-1 ring-blue-600"
                                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                                  }`}
                                >
                                  <FileQuestion className="h-4 w-4" />
                                  <span>Multiple choice (MCQ)</span>
                                </button>

                                <button
                                  type="button"
                                  disabled={!runnerReady}
                                  onClick={() => {
                                    if (runnerReady) setMode("CODING");
                                  }}
                                  className={`flex items-center justify-center gap-2 p-3 rounded-lg border text-sm font-medium transition-all ${
                                    !runnerReady
                                      ? "border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed opacity-70"
                                      : mode === "CODING"
                                      ? "border-blue-600 bg-blue-50 text-blue-700 ring-1 ring-blue-600"
                                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                                  }`}
                                >
                                  <Code className="h-4 w-4" />
                                  <span>Coding assessment</span>
                                </button>
                              </div>
                              {!runnerReady && (
                                <p className="text-xs text-slate-500">
                                  Coding assessments are not available right now.
                                </p>
                              )}
                            </>
                          )}
                        </div>
                      )}

                      {/* 3-column row: Difficulty, Experience Level, Question Count */}
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        {/* Difficulty */}
                        <div className="space-y-1.5">
                          <label className="block text-sm font-medium text-slate-700">
                            Difficulty
                          </label>
                          <Select
                            value={difficulty}
                            onChange={(e) => setDifficulty(e.target.value as Difficulty)}
                            options={DIFFICULTIES.map((d) => ({
                              value: d,
                              label: getDifficultyLabel(d),
                            }))}
                          />
                        </div>

                        {/* Experience Level (Role-based only) */}
                        {!isGeneral ? (
                          <div className="space-y-1.5">
                            <label className="block text-sm font-medium text-slate-700">
                              Experience level
                            </label>
                            <Select
                              value={experienceLevel}
                              onChange={(e) =>
                                setExperienceLevel(e.target.value as ExperienceLevel)
                              }
                              options={EXPERIENCE_LEVELS.map((el) => ({
                                value: el,
                                label: getExperienceLabel(el),
                              }))}
                            />
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            <label className="block text-sm font-medium text-slate-700">
                              Track type
                            </label>
                            <div className="h-10 px-3 flex items-center rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-600">
                              General reasoning
                            </div>
                          </div>
                        )}

                        {/* Question Count */}
                        <div className="space-y-1.5">
                          <label className="block text-sm font-medium text-slate-700">
                            Questions ({mode === "CODING" ? "1-10" : "5-50"})
                          </label>
                          <Input
                            type="number"
                            min={
                              mode === "CODING"
                                ? QUESTION_LIMITS.CODING.min
                                : QUESTION_LIMITS.MCQ.min
                            }
                            max={
                              mode === "CODING"
                                ? QUESTION_LIMITS.CODING.max
                                : QUESTION_LIMITS.MCQ.max
                            }
                            value={requestedCount}
                            onChange={(e) => {
                              const maxLimit =
                                mode === "CODING"
                                  ? QUESTION_LIMITS.CODING.max
                                  : QUESTION_LIMITS.MCQ.max;
                              const parsed = parseInt(e.target.value, 10);
                              if (isNaN(parsed)) {
                                setRequestedCount(0);
                              } else {
                                setRequestedCount(Math.min(maxLimit, Math.max(0, parsed)));
                              }
                            }}
                            required
                          />
                        </div>
                      </div>

                      {/* Quota-aware availability banner */}
                      {availability && (
                        <div className="rounded-lg p-3 text-xs border border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-slate-600">
                            {availability.neededAiCount === 0 ? (
                              <span className="text-emerald-700 font-medium flex items-center gap-1.5">
                                <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" />
                                All {requestedCount} questions available from library (Zero AI calls required)
                              </span>
                            ) : (
                              <>
                                AI questions needed:{" "}
                                <strong className="text-blue-700 font-semibold">
                                  {availability.neededAiCount}
                                </strong>{" "}
                                ({availability.availableLibraryCount} available from library)
                              </>
                            )}
                          </span>
                          {availability.availableLibraryCount > 0 && availability.neededAiCount > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                const target = Math.min(
                                  mode === "CODING" ? QUESTION_LIMITS.CODING.max : QUESTION_LIMITS.MCQ.max,
                                  availability.availableLibraryCount
                                );
                                setRequestedCount(target);
                              }}
                              className="text-blue-600 hover:text-blue-800 font-medium underline text-xs transition-colors"
                            >
                              Use only library questions ({availability.availableLibraryCount} available)
                            </button>
                          )}
                        </div>
                      )}

                      {/* Time Limit Segmented Control */}
                      <div className="space-y-2">
                        <label className="block text-sm font-medium text-slate-700">
                          Time limit
                        </label>

                        <div className="grid grid-cols-3 gap-2">
                          <button
                            type="button"
                            onClick={() => setTimerMode("OFF")}
                            className={`h-10 rounded-lg border text-xs font-medium transition-all ${
                              timerMode === "OFF"
                                ? "border-blue-600 bg-blue-50 text-blue-700 font-semibold ring-1 ring-blue-600"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            Off
                          </button>
                          <button
                            type="button"
                            onClick={() => setTimerMode("RECOMMENDED")}
                            className={`h-10 rounded-lg border text-xs font-medium transition-all ${
                              timerMode === "RECOMMENDED"
                                ? "border-blue-600 bg-blue-50 text-blue-700 font-semibold ring-1 ring-blue-600"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            Recommended ({recommendedMins} mins)
                          </button>
                          <button
                            type="button"
                            onClick={() => setTimerMode("CUSTOM")}
                            className={`h-10 rounded-lg border text-xs font-medium transition-all ${
                              timerMode === "CUSTOM"
                                ? "border-blue-600 bg-blue-50 text-blue-700 font-semibold ring-1 ring-blue-600"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            Custom
                          </button>
                        </div>

                        {timerMode === "CUSTOM" && (
                          <div className="pt-2 flex items-center gap-3">
                            <Input
                              type="number"
                              min={5}
                              max={300}
                              value={customMinutes}
                              onChange={(e) =>
                                setCustomMinutes(
                                  Math.max(5, Math.min(300, parseInt(e.target.value, 10) || 5))
                                )
                              }
                              className="w-28 text-xs font-mono"
                            />
                            <span className="text-xs text-slate-500">minutes (5 – 300 minutes)</span>
                          </div>
                        )}
                      </div>

                      {/* Optional Focus Skills */}
                      {(activeFlow === "BASIC_SKILLS_MCQ" ||
                        activeFlow === "CODING" ||
                        isCustom) && (
                        <div className="space-y-2">
                          <label className="block text-sm font-medium text-slate-700">
                            Optional focus skills
                          </label>
                          <SkillsCombobox
                            jobTitleId={selectedJobTitle?.id}
                            selectedSkills={selectedSkills}
                            onChange={setSelectedSkills}
                          />
                        </div>
                      )}

                      {/* Enable Question Review Toggle Switch */}
                      <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/50 p-4">
                        <div>
                          <span className="text-sm font-medium text-slate-900 block">
                            Enable question review before starting
                          </span>
                          <span className="text-xs text-slate-500 block mt-0.5">
                            Lets you review, swap or edit questions before candidates see them.
                          </span>
                        </div>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={previewEnabled}
                          onClick={() => setPreviewEnabled(!previewEnabled)}
                          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                            previewEnabled ? "bg-blue-600" : "bg-slate-300"
                          }`}
                        >
                          <span
                            className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                              previewEnabled ? "translate-x-5" : "translate-x-0"
                            }`}
                          />
                        </button>
                      </div>

                      {/* Actions */}
                      <div className="pt-4 flex flex-col sm:flex-row gap-3">
                        {!isGeneral &&
                          selectedJobTitle?.assessmentFlow === "BASIC_MCQ" &&
                          !isCustom && (
                            <Button
                              type="button"
                              variant="secondary"
                              onClick={() => setIsCustom(true)}
                              className="h-11 px-4 rounded-lg text-sm font-medium w-full sm:w-auto text-slate-700 border-slate-200"
                            >
                              Create your own assessment
                            </Button>
                          )}

                        <Button
                          type="submit"
                          disabled={submitting}
                          className="h-11 px-6 rounded-lg text-sm font-medium w-full sm:flex-1 bg-blue-600 hover:bg-blue-700 text-white shadow-none transition-all"
                        >
                          {submitting ? (
                            <span className="inline-flex items-center justify-center gap-2">
                              <Loader2 className="h-4 w-4 animate-spin text-white" />
                              Saving configuration...
                            </span>
                          ) : isGeneral ? (
                            "Generate assessment"
                          ) : (
                            "Continue to Job description"
                          )}
                        </Button>
                      </div>
                    </form>
                  </CardContent>
                </Card>
              </div>

              {/* Sticky Summary Card (col-span-4) */}
              <div className="lg:col-span-4 sticky top-24 space-y-4">
                <Card className="border border-slate-200 rounded-xl bg-white shadow-none overflow-hidden">
                  <CardHeader className="bg-slate-50 border-b border-slate-200 p-4 pb-3">
                    <CardTitle className="text-xs font-semibold uppercase tracking-wider text-slate-700">
                      Assessment summary
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="p-4 space-y-3 text-xs">
                    <div className="flex justify-between items-center py-1 border-b border-slate-100">
                      <span className="text-slate-500">Domain</span>
                      <span className="font-medium text-slate-900">{selectedArea?.name}</span>
                    </div>

                    {!isGeneral && selectedJobTitle && (
                      <div className="flex justify-between items-center py-1 border-b border-slate-100">
                        <span className="text-slate-500">Role</span>
                        <span className="font-medium text-slate-900">{selectedJobTitle.name}</span>
                      </div>
                    )}

                    <div className="flex justify-between items-center py-1 border-b border-slate-100">
                      <span className="text-slate-500">Mode</span>
                      <span className="font-medium text-blue-700">
                        {mode === "CODING" ? "Coding assessment" : "Multiple choice (MCQ)"}
                      </span>
                    </div>

                    <div className="flex justify-between items-center py-1 border-b border-slate-100">
                      <span className="text-slate-500">Difficulty</span>
                      <span className="font-medium text-slate-900">{getDifficultyLabel(difficulty)}</span>
                    </div>

                    {!isGeneral && (
                      <div className="flex justify-between items-center py-1 border-b border-slate-100">
                        <span className="text-slate-500">Experience level</span>
                        <span className="font-medium text-slate-900">{getExperienceLabel(experienceLevel)}</span>
                      </div>
                    )}

                    <div className="flex justify-between items-center py-1 border-b border-slate-100">
                      <span className="text-slate-500">Questions</span>
                      <span className="font-medium text-slate-900">{requestedCount} questions</span>
                    </div>

                    <div className="flex justify-between items-center py-1">
                      <span className="text-slate-500">Time limit</span>
                      <span className="font-medium text-slate-900">
                        {timerMode === "OFF"
                          ? "No limit"
                          : `${Math.round((computedTimeLimitSeconds || 0) / 60)} minutes`}
                      </span>
                    </div>
                  </CardContent>
                </Card>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
