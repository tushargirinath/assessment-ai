"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Save, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/admin/PageHeader";
import { useToast } from "@/components/admin/Toast";
import type {
  AdminQuestionLinkAreaDTO,
  AdminQuestionLinkJobTitleDTO,
  AdminQuestionLinkSkillDTO,
  QuestionDifficulty,
} from "@/lib/admin/dto/questions";
import type { GeneratedMcqDraftCandidate } from "@/lib/admin/services/questionAi";

export interface GenerateQuestionsClientProps {
  filterOptions: {
    skills: AdminQuestionLinkSkillDTO[];
    areas: AdminQuestionLinkAreaDTO[];
    jobTitles: AdminQuestionLinkJobTitleDTO[];
  };
  initialBudget: {
    usedToday: number;
    dailyLimit: number;
    remainingToday: number;
    resetAt: string;
  };
}

export function GenerateQuestionsClient({
  filterOptions,
  initialBudget,
}: GenerateQuestionsClientProps) {
  const router = useRouter();
  const { toast } = useToast();

  const [count, setCount] = React.useState(5);
  const [difficulty, setDifficulty] =
    React.useState<QuestionDifficulty>("MEDIUM");
  const [skillIds, setSkillIds] = React.useState<string[]>([]);
  const [areaId, setAreaId] = React.useState("");
  const [jobTitleId, setJobTitleId] = React.useState("");
  const [focusNote, setFocusNote] = React.useState("");
  const [skillSearch, setSkillSearch] = React.useState("");

  const [budget, setBudget] = React.useState(initialBudget);
  const [generating, setGenerating] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [drafts, setDrafts] = React.useState<GeneratedMcqDraftCandidate[]>([]);
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set());
  const [droppedCount, setDroppedCount] = React.useState(0);

  function toggleSkill(id: string) {
    setSkillIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 5) {
        toast({ variant: "error", title: "Select at most 5 skills." });
        return prev;
      }
      return [...prev, id];
    });
  }

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    if (skillIds.length === 0) {
      toast({ variant: "error", title: "Select at least 1 skill." });
      return;
    }
    setGenerating(true);
    try {
      const res = await fetch("/api/admin/questions/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          count,
          difficulty,
          skillIds,
          areaId: areaId || undefined,
          jobTitleId: jobTitleId || undefined,
          focusNote: focusNote.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast({ variant: "error", title: json.error || "Failed to generate drafts",
        });
        return;
      }
      setDrafts(json.drafts ?? []);
      setDroppedCount(json.droppedCount ?? 0);
      if (json.budget) setBudget(json.budget);
      setSelectedIds(
        new Set(
          (json.drafts ?? []).map((d: GeneratedMcqDraftCandidate) => d.tempId)
        )
      );
      toast({ variant: "success", title: `Generated ${(json.drafts ?? []).length} valid draft(s). Review before saving.`,
      });
    } catch {
      toast({ variant: "error", title: "Network error generating drafts" });
    } finally {
      setGenerating(false);
    }
  }

  async function handleSaveSelected() {
    const chosen = drafts.filter((d) => selectedIds.has(d.tempId));
    if (chosen.length === 0) {
      toast({ variant: "error", title: "Select at least one draft to save." });
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/admin/questions/generate/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          drafts: chosen.map((d) => ({
            questionText: d.questionText,
            difficulty: d.difficulty,
            explanation: d.explanation,
            options: d.options,
            skillIds: d.skillIds,
            areaIds: d.areaIds,
            jobTitleIds: d.jobTitleIds,
            origin: "AI",
          })),
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        toast({ variant: "error", title: json.error || "Failed to save drafts" });
        return;
      }
      toast({ variant: "success", title: `Saved ${json.saved.length} draft(s) to the Question library.`,
      });
      router.push("/admin/questions?needsReview=true");
    } catch {
      toast({ variant: "error", title: "Network error saving drafts" });
    } finally {
      setSaving(false);
    }
  }

  const filteredSkills = filterOptions.skills.filter((s) =>
    s.name.toLowerCase().includes(skillSearch.trim().toLowerCase())
  );

  return (
    <div className="space-y-6">
      <div className="text-xs text-slate-500">
        <Link href="/admin/questions" className="hover:underline">
          Question library
        </Link>{" "}
        / Generate MCQs with AI
      </div>

      <PageHeader
        title="Generate MCQ drafts with AI"
        description={`Admin AI requests remaining today: ${budget.remainingToday}/${budget.dailyLimit}`}
      />

      <form
        onSubmit={handleGenerate}
        className="rounded-card border border-border bg-white p-6 space-y-4"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="text-sm font-medium text-slate-800">
              Count (1-10)
            </label>
            <input
              type="number"
              min={1}
              max={10}
              value={count}
              onChange={(e) => setCount(Number(e.target.value))}
              className="mt-1.5 w-full rounded-md border border-border px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="text-sm font-medium text-slate-800">
              Difficulty
            </label>
            <select
              value={difficulty}
              onChange={(e) =>
                setDifficulty(e.target.value as QuestionDifficulty)
              }
              className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2 text-sm"
            >
              <option value="EASY">Easy</option>
              <option value="MEDIUM">Medium</option>
              <option value="HARD">Hard</option>
            </select>
          </div>
          <div>
            <label className="text-sm font-medium text-slate-800">
              Focus note (optional, max 200 chars)
            </label>
            <input
              type="text"
              maxLength={200}
              value={focusNote}
              onChange={(e) => setFocusNote(e.target.value)}
              placeholder="e.g. async error handling"
              className="mt-1.5 w-full rounded-md border border-border px-3 py-2 text-sm"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="text-sm font-medium text-slate-800">
              Optional area context
            </label>
            <select
              value={areaId}
              onChange={(e) => setAreaId(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2 text-sm"
            >
              <option value="">None</option>
              {filterOptions.areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-sm font-medium text-slate-800">
              Optional job title context
            </label>
            <select
              value={jobTitleId}
              onChange={(e) => setJobTitleId(e.target.value)}
              className="mt-1.5 w-full rounded-md border border-border bg-white px-3 py-2 text-sm"
            >
              <option value="">None</option>
              {filterOptions.jobTitles.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-2 rounded-md border border-border p-4">
          <span className="text-sm font-medium text-slate-800">
            Skills ({skillIds.length}/5, at least 1 required)
          </span>
          <input
            type="text"
            value={skillSearch}
            onChange={(e) => setSkillSearch(e.target.value)}
            placeholder="Filter skills..."
            className="w-full rounded border border-border px-2.5 py-1.5 text-xs"
          />
          <div className="max-h-36 overflow-y-auto space-y-1">
            {filteredSkills.slice(0, 60).map((s) => (
              <label
                key={s.id}
                className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer"
              >
                <input
                  type="checkbox"
                  checked={skillIds.includes(s.id)}
                  onChange={() => toggleSkill(s.id)}
                />
                <span>{s.name}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="flex justify-end">
          <Button type="submit" disabled={generating}>
            <Sparkles className="mr-1.5 h-4 w-4" />
            {generating ? "Generating..." : "Generate drafts"}
          </Button>
        </div>
      </form>

      {drafts.length > 0 && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-blue-200 bg-blue-50 p-4">
            <div className="text-sm text-blue-900">
              <strong>AI-generated drafts (unsaved).</strong> Review each
              question before saving. {droppedCount > 0 ? `(${droppedCount} invalid or duplicate item(s) dropped)` : ""}
            </div>
            <Button onClick={handleSaveSelected} disabled={saving}>
              <Save className="mr-1.5 h-4 w-4" />
              {saving
                ? "Saving..."
                : `Save ${selectedIds.size} selected as Draft`}
            </Button>
          </div>

          {drafts.map((d) => {
            const isSelected = selectedIds.has(d.tempId);
            return (
              <div
                key={d.tempId}
                className="rounded-card border border-border bg-white p-5 space-y-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() =>
                        setSelectedIds((prev) => {
                          const next = new Set(prev);
                          if (next.has(d.tempId)) next.delete(d.tempId);
                          else next.add(d.tempId);
                          return next;
                        })
                      }
                    />
                    <span>Include in save</span>
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setDrafts((prev) =>
                        prev.filter((x) => x.tempId !== d.tempId)
                      )
                    }
                    className="text-xs text-red-600 hover:underline inline-flex items-center gap-1"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Discard
                  </button>
                </div>

                <textarea
                  value={d.questionText}
                  rows={2}
                  maxLength={1000}
                  onChange={(e) =>
                    setDrafts((prev) =>
                      prev.map((x) =>
                        x.tempId === d.tempId
                          ? { ...x, questionText: e.target.value }
                          : x
                      )
                    )
                  }
                  className="w-full rounded border border-border px-3 py-2 text-sm"
                />

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {d.options.map((o, idx) => (
                    <div
                      key={o.optionKey}
                      className={`flex items-center gap-2 rounded border px-2.5 py-1.5 text-xs ${
                        o.isCorrect
                          ? "border-blue-300 bg-blue-50"
                          : "border-slate-200"
                      }`}
                    >
                      <span className="font-semibold">{o.optionKey}.</span>
                      <span className="flex-1 break-words">{o.text}</span>
                      {o.isCorrect && (
                        <Check className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                      )}
                      {!o.isCorrect && (
                        <button
                          type="button"
                          onClick={() =>
                            setDrafts((prev) =>
                              prev.map((x) =>
                                x.tempId === d.tempId
                                  ? {
                                      ...x,
                                      options: x.options.map((opt, i) => ({
                                        ...opt,
                                        isCorrect: i === idx,
                                      })),
                                    }
                                  : x
                              )
                            )
                          }
                          className="text-[11px] text-blue-600 hover:underline"
                        >
                          Set correct
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
