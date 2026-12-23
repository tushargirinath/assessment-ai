"use client";

import * as React from "react";
import { AlertTriangle, X } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  /** When set, the user must type this exact string to enable the confirm button. */
  confirmTextMatch?: string;
  whatChanges?: string;
  whatDoesNotChange?: string;
  howToUndo?: string;
  children?: React.ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  destructive = false,
  loading = false,
  confirmTextMatch,
  whatChanges,
  whatDoesNotChange,
  howToUndo,
  children,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [typedText, setTypedText] = React.useState("");

  React.useEffect(() => {
    if (!open) {
      setTypedText("");
    }
  }, [open]);

  if (!open) return null;

  const requiresMatch = Boolean(confirmTextMatch && confirmTextMatch.length > 0);
  const matchSatisfied = !requiresMatch || typedText.trim() === confirmTextMatch;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="w-full max-w-md rounded-card border border-border bg-white p-6 shadow-lg">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-9 w-9 items-center justify-center rounded-full border ${
                destructive
                  ? "bg-red-50 border-red-200 text-red-600"
                  : "bg-blue-50 border-blue-200 text-blue-600"
              }`}
            >
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            </div>
            <h2 id="confirm-dialog-title" className="text-base font-semibold text-text">
              {title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={loading}
            className="rounded-md p-1 text-text-muted hover:bg-slate-100 hover:text-text"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-3 text-sm text-text-muted leading-relaxed">{description}</p>

        {(whatChanges || whatDoesNotChange || howToUndo) && (
          <div className="mt-3 space-y-1.5 rounded-input border border-border bg-surface p-3 text-xs text-slate-700">
            {whatChanges && (
              <div>
                <span className="font-semibold text-slate-900">What changes: </span>
                {whatChanges}
              </div>
            )}
            {whatDoesNotChange && (
              <div>
                <span className="font-semibold text-slate-900">What stays unchanged: </span>
                {whatDoesNotChange}
              </div>
            )}
            {howToUndo && (
              <div>
                <span className="font-semibold text-slate-900">How to undo: </span>
                {howToUndo}
              </div>
            )}
          </div>
        )}

        {children && <div className="mt-4">{children}</div>}

        {requiresMatch && (
          <div className="mt-4 space-y-1.5">
            <label
              htmlFor="confirm-name-input"
              className="block text-xs font-medium text-text"
            >
              Type <span className="font-semibold text-text">{confirmTextMatch}</span> to confirm:
            </label>
            <input
              id="confirm-name-input"
              type="text"
              value={typedText}
              onChange={(e) => setTypedText(e.target.value)}
              placeholder={confirmTextMatch}
              className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20"
            />
          </div>
        )}

        <div className="mt-6 flex justify-end gap-2.5">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onCancel}
            disabled={loading}
          >
            {cancelLabel}
          </Button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={loading || !matchSatisfied}
            className={`inline-flex items-center justify-center rounded-input px-4 py-2 text-sm font-medium text-white transition-colors focus:outline-none focus:ring-2 focus:ring-offset-1 disabled:opacity-50 ${
              destructive
                ? "bg-[#DC2626] hover:bg-red-700 focus:ring-red-600"
                : "bg-brand-600 hover:bg-brand-700 focus:ring-brand-600"
            }`}
          >
            {loading ? "Working..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
