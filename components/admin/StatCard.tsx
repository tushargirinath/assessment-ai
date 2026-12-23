import * as React from "react";
import { Card, CardContent } from "@/components/ui/card";

export interface StatCardProps {
  label: string;
  value: number | string;
  helper?: string;
  badges?: Array<{ label: string; status: "LIVE" | "DRAFT" }>;
  icon: React.ReactNode;
}

export function StatCard({
  label,
  value,
  helper,
  badges,
  icon,
}: StatCardProps) {
  return (
    <Card className="border-border bg-white">
      <CardContent className="p-5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-text-muted">{label}</span>
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-brand-100 bg-brand-50">
            {icon}
          </div>
        </div>
        <div className="mt-3 text-2xl font-semibold text-text tabular-nums">
          {value}
        </div>
        {helper && <p className="mt-1 text-xs text-text-muted">{helper}</p>}
        {badges && (
          <div className="mt-2.5 flex flex-wrap gap-2">
            {badges.map((b) => (
              <span
                key={b.label}
                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                  b.status === "LIVE"
                    ? "border-blue-200 bg-blue-50 text-blue-700"
                    : "border-slate-200 bg-slate-100 text-slate-700"
                }`}
              >
                {b.label}
              </span>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
