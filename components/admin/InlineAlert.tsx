import * as React from "react";
import { AlertCircle, AlertTriangle, Info } from "lucide-react";

export interface InlineAlertProps {
  variant?: "info" | "warning" | "error";
  title?: string;
  children: React.ReactNode;
  className?: string;
}

export function InlineAlert({
  variant = "info",
  title,
  children,
  className = "",
}: InlineAlertProps) {
  const styles =
    variant === "error"
      ? "border-red-200 bg-red-50/60 text-red-800"
      : variant === "warning"
      ? "border-blue-200 bg-surface text-slate-800"
      : "border-blue-200 bg-blue-50 text-slate-800";

  const Icon =
    variant === "error"
      ? AlertCircle
      : variant === "warning"
      ? AlertTriangle
      : Info;

  const iconColor =
    variant === "error" ? "text-red-600" : "text-blue-600";

  return (
    <div
      role={variant === "error" ? "alert" : "status"}
      className={`flex items-start gap-3 rounded-card border p-4 text-sm ${styles} ${className}`}
    >
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1">
        {title && <div className="font-semibold text-slate-900">{title}</div>}
        <div className="text-xs leading-relaxed">{children}</div>
      </div>
    </div>
  );
}
