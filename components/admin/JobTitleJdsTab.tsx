"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Copy, Plus, Sparkles, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { useToast } from "@/components/admin/Toast";
import type { AdminPermissionsSummary } from "@/lib/admin/permissions";
import type {
  AdminJobDescriptionDTO,
  AdminJobDescriptionListGroup,
} from "@/lib/admin/dto/jobDescriptions";

export interface JobTitleJdsTabProps {
  jobTitleId: string;
  initialGroups: AdminJobDescriptionListGroup[];
  permissions: AdminPermissionsSummary;
}

export function JobTitleJdsTab({
  jobTitleId,
  initialGroups,
  permissions,
}: JobTitleJdsTabProps) {
  const router = useRouter();
  const { toast } = useToast();
  const [groups, setGroups] = React.useState(initialGroups);
  const [showArchived, setShowArchived] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  const reload = React.useCallback(
    async (archived = showArchived) => {
      const sp = new URLSearchParams();
      if (archived) sp.set("includeArchived", "true");
      const res = await fetch(
        `/api/admin/job-titles/${jobTitleId}/job-descriptions?${sp.toString()}`
      );
      if (res.ok) {
        const data = await res.json();
        setGroups(data.groups ?? []);
      }
    },
    [jobTitleId, showArchived]
  );

  const handleSetDefault = async (jd: AdminJobDescriptionDTO) => {
    setBusyId(jd.id);
    try {
      const res = await fetch(`/api/admin/job-descriptions/${jd.id}/default`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ expectedUpdatedAt: jd.updatedAt }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({
          title: "Could not set default",
          description: data.error || "Please try again.",
          variant: "error",
        });
        return;
      }
      toast({ title: "Default updated", description: `${jd.title} is now the default JD.` });
      await reload();
    } finally {
      setBusyId(null);
    }
  };

  const handleDuplicate = async (jd: AdminJobDescriptionDTO) => {
    setBusyId(jd.id);
    try {
      const res = await fetch(`/api/admin/job-descriptions/${jd.id}/duplicate`, {
        method: "POST",
      });
      const data = await res.json();
      if (!res.ok) {
        toast({
          title: "Duplicate failed",
          description: data.error || "Please try again.",
          variant: "error",
        });
        return;
      }
      toast({ title: "Duplicated", description: "Created a draft copy." });
      router.push(`/admin/job-titles/${jobTitleId}/job-descriptions/${data.jd.id}`);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-white p-4 shadow-card">
        <div className="flex items-center gap-4">
          <h2 className="text-sm font-semibold text-text">
            Library job descriptions
          </h2>
          <label className="flex cursor-pointer select-none items-center gap-2 text-xs text-text-muted">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => {
                setShowArchived(e.target.checked);
                void reload(e.target.checked);
              }}
              className="h-4 w-4 rounded border-border text-brand-600"
            />
            Show archived
          </label>
        </div>

        {permissions.create && (
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/admin/imports?kind=JOB_DESCRIPTION&jobTitleId=${encodeURIComponent(jobTitleId)}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-input border border-border bg-white px-3 text-xs font-medium text-text hover:bg-slate-50"
            >
              Import
            </Link>
            <Link
              href={`/admin/job-titles/${jobTitleId}/job-descriptions/new?mode=manual`}
              className="inline-flex h-8 items-center gap-1.5 rounded-input border border-border bg-white px-3 text-xs font-medium text-text hover:bg-slate-50"
            >
              <Plus className="h-3.5 w-3.5" />
              Write by hand
            </Link>
            {permissions.aiGenerate && (
              <Link
                href={`/admin/job-titles/${jobTitleId}/job-descriptions/new?mode=ai`}
                className="inline-flex h-8 items-center gap-1.5 rounded-input bg-brand-600 px-3 text-xs font-medium text-white hover:bg-brand-700"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Generate with AI
              </Link>
            )}
          </div>
        )}
      </div>

      {groups.map((group) => (
        <div
          key={group.band}
          className="rounded-card border border-border bg-white shadow-card"
        >
          <div className="border-b border-border bg-surface-muted/50 px-5 py-3 flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-text-muted">
              {group.bandLabel} ({group.items.length})
            </h3>
          </div>

          {group.items.length === 0 ? (
            <div className="px-5 py-4 text-xs text-text-muted">
              No job descriptions in this experience band yet.
            </div>
          ) : (
            <div className="divide-y divide-border/70">
              {group.items.map((jd) => (
                <div
                  key={jd.id}
                  className="flex flex-wrap items-start justify-between gap-4 px-5 py-4 hover:bg-blue-50/20"
                >
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/admin/job-titles/${jobTitleId}/job-descriptions/${jd.id}`}
                        className="text-sm font-semibold text-text hover:text-brand-600"
                      >
                        {jd.title}
                      </Link>
                      <StatusBadge
                        publishStatus={jd.publishStatus}
                        active={jd.active}
                      />
                      {jd.isDefault && (
                        <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-brand-700">
                          <Star className="h-3 w-3 fill-current" />
                          Default
                        </span>
                      )}
                      <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] text-text-muted">
                        {jd.originLabel}
                      </span>
                    </div>

                    {jd.skills.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {jd.skills.slice(0, 6).map((s) => (
                          <span
                            key={s.id}
                            className={`rounded-full border px-2 py-0.5 text-[11px] ${
                              s.publishStatus === "LIVE" && s.active
                                ? "border-slate-200 bg-white text-text"
                                : "border-amber-200 bg-amber-50 text-amber-800"
                            }`}
                          >
                            {s.name}
                          </span>
                        ))}
                        {jd.skills.length > 6 && (
                          <span className="text-[11px] text-text-muted">
                            +{jd.skills.length - 6} more
                          </span>
                        )}
                      </div>
                    )}

                    <p className="text-xs text-text-muted">
                      Updated{" "}
                      {jd.updatedAt
                        ? new Date(jd.updatedAt).toLocaleDateString()
                        : new Date(jd.createdAt).toLocaleDateString()}{" "}
                      · Used in {jd.assessmentsUsedCount} assessment(s)
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Link
                      href={`/admin/job-titles/${jobTitleId}/job-descriptions/${jd.id}`}
                      className="inline-flex h-7 items-center rounded-input border border-border bg-white px-2.5 text-xs font-medium text-text hover:bg-slate-50"
                    >
                      Open
                    </Link>
                    {permissions.publish &&
                      jd.active &&
                      jd.publishStatus === "LIVE" &&
                      !jd.isDefault && (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busyId === jd.id}
                          onClick={() => handleSetDefault(jd)}
                          className="h-7 px-2.5 text-xs"
                        >
                          Set default
                        </Button>
                      )}
                    {permissions.create && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyId === jd.id}
                        onClick={() => handleDuplicate(jd)}
                        className="h-7 px-2 text-xs gap-1"
                        title="Duplicate as draft"
                      >
                        <Copy className="h-3.5 w-3.5" />
                        Duplicate
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
