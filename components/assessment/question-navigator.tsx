"use client";

import { useMemo } from "react";
import { Check, Star, Circle, Flag } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface QuestionStatusItem {
  id: string;
  sequence: number;
}

interface QuestionNavigatorProps {
  questions: QuestionStatusItem[];
  currentIndex: number;
  answers: Record<string, any>;
  markedMap: Record<string, boolean>;
  visitedSet: Set<string>;
  onSelectIndex: (index: number) => void;
  onReviewSubmit?: () => void;
  isCoding?: boolean;
}

export function QuestionNavigator({
  questions,
  currentIndex,
  answers,
  markedMap,
  visitedSet,
  onSelectIndex,
  onReviewSubmit,
  isCoding = false,
}: QuestionNavigatorProps) {
  const stats = useMemo(() => {
    let answered = 0;
    let marked = 0;
    let notVisited = 0;
    let notAnswered = 0;

    for (let i = 0; i < questions.length; i++) {
      const q = questions[i];
      const isAns = Boolean(answers[q.id]);
      const isM = Boolean(markedMap[q.id]);
      const isVis = visitedSet.has(q.id) || i === currentIndex || isAns || isM;

      if (isAns) answered++;
      if (isM) marked++;
      if (!isVis) {
        notVisited++;
      } else if (!isAns) {
        notAnswered++;
      }
    }

    return { answered, marked, notVisited, notAnswered, total: questions.length };
  }, [questions, answers, markedMap, visitedSet, currentIndex]);

  return (
    <div className="bg-white rounded-xl border border-border p-4 shadow-sm space-y-4">
      <div className="flex items-center justify-between border-b border-border pb-3">
        <h3 className="text-sm font-semibold text-slate-900">Question Navigator</h3>
        <span className="text-xs font-mono text-slate-500">
          {stats.answered}/{stats.total} Answered
        </span>
      </div>

      {/* Grid of questions */}
      <div className="grid grid-cols-5 gap-2">
        {questions.map((q, idx) => {
          const isCurrent = idx === currentIndex;
          const isAns = Boolean(answers[q.id]);
          const isMarked = Boolean(markedMap[q.id]);
          const isVisited = visitedSet.has(q.id) || isCurrent || isAns || isMarked;

          // Determine button style according to strict rules
          let baseStyle = "bg-slate-100 text-slate-400 border-slate-200"; // not visited
          let icon = null;

          if (isMarked) {
            baseStyle = "bg-amber-100 text-amber-900 border-amber-300";
            icon = <Star className="h-2.5 w-2.5 fill-amber-500 text-amber-600 shrink-0" />;
          } else if (isAns) {
            baseStyle = "bg-emerald-100 text-emerald-900 border-emerald-300";
            icon = <Check className="h-3 w-3 text-emerald-700 stroke-[3] shrink-0" />;
          } else if (isVisited) {
            baseStyle = "bg-white text-slate-700 border-slate-300";
            icon = <Circle className="h-1.5 w-1.5 fill-slate-400 text-slate-400 shrink-0" />;
          }

          return (
            <button
              key={q.id}
              type="button"
              aria-label={`Go to Question ${idx + 1}`}
              onClick={() => onSelectIndex(idx)}
              className={`relative flex flex-col items-center justify-center h-10 rounded-lg border text-xs font-semibold transition-all ${baseStyle} ${
                isCurrent ? "ring-2 ring-blue-600 ring-offset-1 font-bold z-10" : "hover:opacity-90"
              }`}
            >
              <span>{idx + 1}</span>
              {/* If marked AND answered, show yellow background with a small green indicator dot */}
              {isMarked && isAns && (
                <span
                  title="Answered and Marked"
                  className="absolute top-1 right-1 h-2 w-2 rounded-full bg-emerald-500 ring-1 ring-white"
                />
              )}
              {icon && <span className="text-[9px] -mt-0.5">{icon}</span>}
            </button>
          );
        })}
      </div>

      {/* Accessible Legend */}
      <div className="pt-3 border-t border-border space-y-2 text-[11px] text-slate-600">
        <div className="text-[10px] uppercase font-bold text-slate-400 tracking-wider">Legend</div>
        <div className="grid grid-cols-2 gap-2">
          <div className="flex items-center gap-1.5">
            <span className="flex items-center justify-center h-4 w-4 rounded bg-emerald-100 border border-emerald-300 text-emerald-800 text-[10px] font-bold">
              ✓
            </span>
            <span>Answered ({stats.answered})</span>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="flex items-center justify-center h-4 w-4 rounded bg-amber-100 border border-amber-300 text-amber-800 text-[10px] font-bold">
              ★
            </span>
            <span>Marked ({stats.marked})</span>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="flex items-center justify-center h-4 w-4 rounded bg-white border border-slate-300 text-slate-700 text-[10px] font-bold">
              •
            </span>
            <span>Not answered ({stats.notAnswered})</span>
          </div>

          <div className="flex items-center gap-1.5">
            <span className="flex items-center justify-center h-4 w-4 rounded bg-slate-100 border border-slate-200 text-slate-400 text-[10px]">
              -
            </span>
            <span>Not visited ({stats.notVisited})</span>
          </div>
        </div>
      </div>

      {/* Action button */}
      {onReviewSubmit && (
        <div className="pt-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={onReviewSubmit}
            className="w-full text-xs font-semibold text-blue-700 border-blue-200 hover:bg-blue-50"
          >
            Review & Submit
          </Button>
        </div>
      )}
    </div>
  );
}
