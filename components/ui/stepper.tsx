import * as React from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export interface Step {
  id: string | number;
  label: string;
}

export interface StepperProps {
  steps: Step[];
  currentStepIndex: number;
  className?: string;
}

export const SETUP_STEPS: Step[] = [
  { id: "area", label: "Area" },
  { id: "role", label: "Role" },
  { id: "setup", label: "Setup" },
  { id: "jd", label: "Job description" },
  { id: "skills", label: "Skills" },
  { id: "generate", label: "Generate" },
];

export const GENERAL_SETUP_STEPS: Step[] = [
  { id: "area", label: "Area" },
  { id: "setup", label: "Setup" },
  { id: "generate", label: "Generate" },
];

export function Stepper({ steps, currentStepIndex, className }: StepperProps) {
  return (
    <nav aria-label="Progress" className={cn("w-full py-3", className)}>
      <ol className="flex items-center flex-wrap gap-y-3 sm:space-x-6">
        {steps.map((step, index) => {
          const isCompleted = index < currentStepIndex;
          const isActive = index === currentStepIndex;
          const isPending = index > currentStepIndex;

          return (
            <li key={step.id} className="relative flex items-center">
              <div className="flex items-center space-x-2.5">
                <span
                  className={cn(
                    "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-medium transition-colors",
                    isCompleted && "bg-blue-50 text-blue-700 border border-blue-200",
                    isActive && "bg-blue-600 text-white font-semibold ring-2 ring-blue-100",
                    isPending && "border border-slate-200 bg-white text-slate-400"
                  )}
                >
                  {isCompleted ? (
                    <Check className="h-3.5 w-3.5 text-blue-700" />
                  ) : (
                    <span>{index + 1}</span>
                  )}
                </span>
                <span
                  className={cn(
                    "text-xs sm:text-sm font-medium",
                    isActive && "text-blue-700 font-semibold",
                    isCompleted && "text-slate-700",
                    isPending && "text-slate-400"
                  )}
                >
                  {step.label}
                </span>
              </div>
              {index < steps.length - 1 && (
                <div
                  className={cn(
                    "hidden sm:block sm:w-8 md:w-12 sm:h-0.5 sm:ml-4",
                    index < currentStepIndex ? "bg-blue-600" : "bg-slate-200"
                  )}
                />
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
