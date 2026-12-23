"use client";

import * as React from "react";
import { ChevronDown, ChevronRight, HelpCircle } from "lucide-react";

export interface HowThisWorksProps {
  title?: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}

export function HowThisWorks({
  title = "How this works",
  children,
  defaultOpen = false,
}: HowThisWorksProps) {
  const [open, setOpen] = React.useState(defaultOpen);

  return (
    <div className="rounded-card border border-border bg-white">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-semibold text-slate-800 hover:bg-surface transition-colors"
      >
        <span className="inline-flex items-center gap-2">
          <HelpCircle className="h-4 w-4 text-blue-600" aria-hidden="true" />
          {title}
        </span>
        {open ? (
          <ChevronDown className="h-4 w-4 text-slate-500" aria-hidden="true" />
        ) : (
          <ChevronRight className="h-4 w-4 text-slate-500" aria-hidden="true" />
        )}
      </button>
      {open && (
        <div className="border-t border-border bg-surface/60 px-4 py-3 text-xs leading-relaxed text-slate-700 space-y-1.5">
          {children}
        </div>
      )}
    </div>
  );
}
