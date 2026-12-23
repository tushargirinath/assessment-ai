"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";

export interface SectionCardProps {
  id?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

export function SectionCard({
  id,
  title,
  description,
  actions,
  children,
  className = "",
}: SectionCardProps) {
  return (
    <section
      id={id}
      className={`rounded-card border border-border bg-white p-6 shadow-xs ${className}`}
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-border pb-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          {description && (
            <p className="mt-0.5 text-xs text-slate-600">{description}</p>
          )}
        </div>
        {actions && <div className="flex items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export interface StickySaveBarProps {
  dirty: boolean;
  saving?: boolean;
  saveLabel?: string;
  onCancel?: () => void;
  onSave?: () => void;
  statusText?: string;
}

export function StickySaveBar({
  dirty,
  saving = false,
  saveLabel = "Save changes",
  onCancel,
  onSave,
  statusText,
}: StickySaveBarProps) {
  React.useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  if (!dirty && !saving) return null;

  return (
    <div className="sticky bottom-0 z-20 -mx-4 border-t border-border bg-white/95 px-6 py-3 backdrop-blur-sm sm:-mx-6 lg:-mx-8">
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3">
        <span className="text-xs font-medium text-slate-700">
          {statusText ?? "You have unsaved changes."}
        </span>
        <div className="flex items-center gap-2">
          {onCancel && (
            <Button
              type="button"
              variant="secondary"
              disabled={saving}
              onClick={onCancel}
            >
              Discard
            </Button>
          )}
          <Button
            type={onSave ? "button" : "submit"}
            disabled={saving}
            onClick={onSave}
          >
            {saving ? "Saving..." : saveLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
