import { AlertCircle, CheckCircle2, CircleDot } from "lucide-react";
import { ADMIN_COVERAGE_LABELS } from "@/lib/labels";

export interface ReadinessBadgeProps {
  state: "READY" | "USABLE" | "NOT_READY" | string;
}

export function ReadinessBadge({ state }: ReadinessBadgeProps) {
  const label = ADMIN_COVERAGE_LABELS[state] ?? state;

  if (state === "READY") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-600 px-2.5 py-0.5 text-xs font-medium text-white">
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }

  if (state === "USABLE") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-blue-700">
        <CircleDot className="h-3 w-3" aria-hidden="true" />
        <span>{label}</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
      <AlertCircle className="h-3 w-3 text-slate-500" aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
