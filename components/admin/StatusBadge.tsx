import { Archive, CheckCircle2, FileEdit } from "lucide-react";

export interface StatusBadgeProps {
  publishStatus: string;
  active?: boolean;
}

export function StatusBadge({ publishStatus, active = true }: StatusBadgeProps) {
  if (!active) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-xs font-medium text-slate-500">
        <Archive className="h-3 w-3" aria-hidden="true" />
        <span>Archived</span>
      </span>
    );
  }

  if (publishStatus === "LIVE") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-xs font-medium text-blue-700">
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        <span>Live</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-xs font-medium text-slate-700">
      <FileEdit className="h-3 w-3" aria-hidden="true" />
      <span>Draft</span>
    </span>
  );
}
