"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, Plus, X, Layers, Sparkles } from "lucide-react";
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Stepper, SETUP_STEPS } from "@/components/ui/stepper";
import { getFlowLabel, getDifficultyLabel, getExperienceLabel } from "@/lib/labels";

export interface SkillItem {
  id: string;
  name: string;
  origin: "JD" | "JOB_TITLE" | "USER_SELECTED" | "CUSTOM";
  description?: string | null;
}

interface SkillsClientProps {
  assessmentId: string;
  flow: string;
  mode: string;
  difficulty: string;
  experienceLevel: string | null;
  requestedCount: number;
  jobTitleName: string;
  areaName: string;
  categoryName: string;
  initialSkills: SkillItem[];
  jobDescriptionTitle?: string | null;
  jobDescriptionContent?: string | null;
  usedFallback?: boolean;
}

export function SkillsClient({
  assessmentId,
  flow,
  mode,
  difficulty,
  experienceLevel,
  requestedCount,
  jobTitleName,
  areaName,
  categoryName,
  initialSkills,
  jobDescriptionTitle,
  jobDescriptionContent,
  usedFallback,
}: SkillsClientProps) {
  const [selectedSkills, setSelectedSkills] = useState<SkillItem[]>(initialSkills);
  const [customSkillInput, setCustomSkillInput] = useState("");

  const handleAddCustomSkill = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customSkillInput.trim();
    if (!trimmed) return;

    if (selectedSkills.some((s) => s.name.toLowerCase() === trimmed.toLowerCase())) {
      setCustomSkillInput("");
      return;
    }

    const newSkill: SkillItem = {
      id: `custom-${Date.now()}`,
      name: trimmed,
      origin: "CUSTOM",
    };

    setSelectedSkills((prev) => [...prev, newSkill]);
    setCustomSkillInput("");
  };

  const handleRemoveSkill = (skillId: string) => {
    setSelectedSkills((prev) => prev.filter((s) => s.id !== skillId));
  };

  const handleAddBackSkill = (skill: SkillItem) => {
    if (!selectedSkills.some((s) => s.id === skill.id)) {
      setSelectedSkills((prev) => [...prev, skill]);
    }
  };

  const unselectedSuggestedSkills = initialSkills.filter(
    (s) => !selectedSkills.some((sel) => sel.id === s.id)
  );

  return (
    <div className="space-y-6">
      {/* Step Indicator */}
      <div className="border-b border-slate-200 pb-4">
        <Stepper steps={SETUP_STEPS} currentStepIndex={4} />
      </div>

      <div>
        <Link
          href={`/assessments/${assessmentId}/jd`}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 mb-2"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to job description
        </Link>
        <span className="text-xs font-semibold text-blue-600 block mb-1">
          Step 5 of 6 · Skills
        </span>
        <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
          Review and select skills
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Customize the skills that will be assessed for {jobTitleName}.
        </p>
      </div>

      {/* Role Context Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-none">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium px-2 py-0.5 rounded-md bg-blue-50 text-blue-700">
                {getFlowLabel(flow)}
              </span>
              <span className="text-slate-300">•</span>
              <span className="text-xs text-slate-500">{categoryName} → {areaName}</span>
            </div>
            <p className="text-base font-semibold text-slate-900 mt-1">{jobTitleName}</p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="rounded-md bg-slate-50 border border-slate-200 px-2.5 py-1 text-slate-700">
              Level: {getExperienceLabel(experienceLevel) || "All levels"}
            </span>
            <span className="rounded-md bg-slate-50 border border-slate-200 px-2.5 py-1 text-slate-700">
              Difficulty: {getDifficultyLabel(difficulty)}
            </span>
            <span className="rounded-md bg-slate-50 border border-slate-200 px-2.5 py-1 text-slate-700">
              {requestedCount} questions
            </span>
          </div>
        </div>
      </div>

      {/* Fallback Notice */}
      {usedFallback && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 text-xs text-blue-900 space-y-1">
          <p className="font-semibold text-blue-900">Benchmark role skills applied</p>
          <p className="text-blue-800 leading-relaxed">
            Standard core skills for this role have been provided to ensure balanced test coverage. You can adjust them below.
          </p>
        </div>
      )}

      {/* Two-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Column (col-span-6): Extracted & Suggested Skills */}
        <div className="lg:col-span-6 space-y-4">
          <Card className="rounded-xl border border-slate-200 bg-white shadow-none">
            <CardHeader className="p-5 pb-3 border-b border-slate-200">
              <CardTitle className="text-base font-semibold text-slate-900 flex items-center justify-between">
                <span>Extracted and suggested skills</span>
                <span className="text-xs font-normal text-slate-500">
                  {initialSkills.length} available
                </span>
              </CardTitle>
              <CardDescription className="text-xs text-slate-500">
                Skills extracted from your job description or recommended for {jobTitleName}. Click to include.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-5 space-y-3">
              <div className="space-y-2">
                {initialSkills.map((skill) => {
                  const isSelected = selectedSkills.some((s) => s.id === skill.id);
                  const originLabel =
                    skill.origin === "JD"
                      ? "Job description"
                      : skill.origin === "USER_SELECTED"
                      ? "Your selection"
                      : "Core benchmark";

                  return (
                    <div
                      key={skill.id}
                      onClick={() => {
                        if (!isSelected) handleAddBackSkill(skill);
                      }}
                      className={`flex items-center justify-between p-3 rounded-lg border text-xs transition-colors ${
                        isSelected
                          ? "border-slate-100 bg-slate-50 opacity-60 cursor-default"
                          : "border-slate-200 bg-white hover:border-blue-500 hover:bg-blue-50/30 cursor-pointer"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-slate-900">{skill.name}</span>
                        <span className="px-1.5 py-0.5 rounded text-[11px] bg-slate-100 text-slate-600">
                          {originLabel}
                        </span>
                      </div>
                      {isSelected ? (
                        <span className="text-xs text-slate-400 flex items-center gap-1">
                          <Check className="h-3.5 w-3.5 text-blue-600" /> Selected
                        </span>
                      ) : (
                        <span className="text-xs text-blue-600 font-medium flex items-center gap-1">
                          <Plus className="h-3.5 w-3.5" /> Add
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Add custom skill input */}
              <form onSubmit={handleAddCustomSkill} className="pt-3 border-t border-slate-100 flex items-center gap-2">
                <Input
                  value={customSkillInput}
                  onChange={(e) => setCustomSkillInput(e.target.value)}
                  placeholder="Add custom skill..."
                  className="h-10 text-xs flex-1 rounded-lg border-slate-200"
                />
                <Button
                  type="submit"
                  disabled={!customSkillInput.trim()}
                  className="h-10 px-4 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white"
                >
                  <Plus className="h-3.5 w-3.5 mr-1" />
                  Add
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>

        {/* Right Column (col-span-6): Selected Skills with Count Badge */}
        <div className="lg:col-span-6 space-y-4">
          <Card className="rounded-xl border border-slate-200 bg-white shadow-none">
            <CardHeader className="p-5 pb-3 border-b border-slate-200">
              <div className="flex items-center justify-between">
                <CardTitle className="text-base font-semibold text-slate-900">
                  Selected skills
                </CardTitle>
                {/* Count badge */}
                <span className="rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-xs font-semibold text-blue-700">
                  {selectedSkills.length} skills selected (recommended: 3-6)
                </span>
              </div>
              <CardDescription className="text-xs text-slate-500">
                Questions will be proportionally balanced across these skills.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-5 space-y-2">
              {selectedSkills.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-400">
                  No skills currently selected. Click a skill on the left to include it.
                </div>
              ) : (
                selectedSkills.map((skill) => (
                  <div
                    key={skill.id}
                    className="flex items-center justify-between p-3 rounded-lg border border-slate-200 bg-white text-xs hover:border-slate-300 transition-colors"
                  >
                    <span className="font-medium text-slate-900">{skill.name}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveSkill(skill.id)}
                      className="text-slate-400 hover:text-red-600 p-1 rounded transition-colors"
                      title="Remove skill"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Sticky Bottom Action Bar */}
      <div className="sticky bottom-0 z-10 bg-white/95 backdrop-blur-sm border-t border-slate-200 py-4 mt-8 flex items-center justify-between">
        <Link href={`/assessments/${assessmentId}/jd`}>
          <Button variant="secondary" className="h-11 px-5 rounded-lg text-sm font-medium border-slate-200 text-slate-700">
            Back
          </Button>
        </Link>

        <Link href={`/assessments/${assessmentId}/generate`}>
          <Button
            disabled={selectedSkills.length === 0}
            className="h-11 px-6 rounded-lg text-sm font-medium bg-blue-600 hover:bg-blue-700 text-white min-w-36 shadow-none"
          >
            Continue
            <ArrowRight className="h-4 w-4 ml-2" />
          </Button>
        </Link>
      </div>
    </div>
  );
}
