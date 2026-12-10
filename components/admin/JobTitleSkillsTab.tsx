"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, Plus, Search, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { useToast } from "@/components/admin/Toast";
import type {
  AdminJobTitleSkillDTO,
  AdminJobTitleSkillsResult,
  AdminSkillDTO,
} from "@/lib/admin/dto/skills";

export interface JobTitleSkillsTabProps {
  jobTitleId: string;
  jobTitlePublishStatus: "DRAFT" | "LIVE";
  initialSkills: AdminJobTitleSkillsResult;
  canEdit: boolean;
  onJobTitleUpdated?: () => void;
}

export function JobTitleSkillsTab({
  jobTitleId,
  jobTitlePublishStatus,
  initialSkills,
  canEdit,
  onJobTitleUpdated,
}: JobTitleSkillsTabProps) {
  const { toast } = useToast();

  const [items, setItems] = React.useState<AdminJobTitleSkillDTO[]>(
    initialSkills.items
  );
  const [warnings, setWarnings] = React.useState<string[]>(
    initialSkills.warnings
  );
  const latestUpdatedAtRef = React.useRef<string | null>(
    initialSkills.jobTitleUpdatedAt
  );
  const queueRef = React.useRef<Promise<void>>(Promise.resolve());

  const [weightDrafts, setWeightDrafts] = React.useState<Record<string, string>>(
    () => {
      const m: Record<string, string> = {};
      for (const item of initialSkills.items) m[item.skillId] = item.weight;
      return m;
    }
  );
  const [weightErrors, setWeightErrors] = React.useState<Record<string, string>>(
    {}
  );

  // Add Skills Modal
  const [addOpen, setAddOpen] = React.useState(false);
  const [skillQuery, setSkillQuery] = React.useState("");
  const [searchResults, setSearchResults] = React.useState<AdminSkillDTO[]>([]);
  const [searching, setSearching] = React.useState(false);
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
  const [adding, setAdding] = React.useState(false);

  React.useEffect(() => {
    setItems(initialSkills.items);
    setWarnings(initialSkills.warnings);
    latestUpdatedAtRef.current = initialSkills.jobTitleUpdatedAt;
    const m: Record<string, string> = {};
    for (const item of initialSkills.items) m[item.skillId] = item.weight;
    setWeightDrafts(m);
  }, [initialSkills]);

  const applyServerResult = React.useCallback(
    (data: AdminJobTitleSkillsResult) => {
      setItems(data.items);
      setWarnings(data.warnings);
      latestUpdatedAtRef.current = data.jobTitleUpdatedAt;
      const m: Record<string, string> = {};
      for (const item of data.items) m[item.skillId] = item.weight;
      setWeightDrafts(m);
      onJobTitleUpdated?.();
    },
    [onJobTitleUpdated]
  );

  /**
   * Queues mutations one at a time per job title and always reads the latest
   * jobTitleUpdatedAt from latestUpdatedAtRef, so rapid consecutive edits by
   * one admin never conflict with themselves.
   */
  const enqueueMutation = React.useCallback(
    (task: (expectedUpdatedAt: string | null) => Promise<void>) => {
      const next = queueRef.current.then(() =>
        task(latestUpdatedAtRef.current)
      );
      queueRef.current = next.catch(() => undefined);
      return next;
    },
    []
  );

  const handleToggleCore = (item: AdminJobTitleSkillDTO) => {
    if (!canEdit) return;
    void enqueueMutation(async (expectedUpdatedAt) => {
      const res = await fetch(
        `/api/admin/job-titles/${jobTitleId}/skills/${item.skillId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            isCore: !item.isCore,
            expectedUpdatedAt,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 409 && data.latest) {
          applyServerResult(data.latest);
        }
        toast({
          title: "Update failed",
          description: data.error || "Unable to update skill.",
          variant: "error",
        });
        return;
      }
      applyServerResult(data);
    });
  };

  const handleCommitWeight = (item: AdminJobTitleSkillDTO) => {
    if (!canEdit) return;
    const raw = (weightDrafts[item.skillId] ?? item.weight).trim();
    if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
      setWeightErrors((prev) => ({
        ...prev,
        [item.skillId]: "0.1 to 5.0 (max 2 decimals)",
      }));
      return;
    }
    const num = Number(raw);
    if (!Number.isFinite(num) || num < 0.1 || num > 5.0) {
      setWeightErrors((prev) => ({
        ...prev,
        [item.skillId]: "Must be between 0.1 and 5.0",
      }));
      return;
    }
    setWeightErrors((prev) => {
      const copy = { ...prev };
      delete copy[item.skillId];
      return copy;
    });

    if (num.toFixed(2) === item.weight) return;

    void enqueueMutation(async (expectedUpdatedAt) => {
      const res = await fetch(
        `/api/admin/job-titles/${jobTitleId}/skills/${item.skillId}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            weight: num.toFixed(2),
            expectedUpdatedAt,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 409 && data.latest) {
          applyServerResult(data.latest);
        }
        toast({
          title: "Weight update failed",
          description: data.error || "Unable to update weight.",
          variant: "error",
        });
        return;
      }
      applyServerResult(data);
    });
  };

  const handleRemoveSkill = (item: AdminJobTitleSkillDTO) => {
    if (!canEdit) return;
    void enqueueMutation(async (expectedUpdatedAt) => {
      const res = await fetch(
        `/api/admin/job-titles/${jobTitleId}/skills/${item.skillId}`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expectedUpdatedAt }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 409 && data.latest) {
          applyServerResult(data.latest);
        }
        toast({
          title: "Remove failed",
          description: data.error || "Unable to remove skill.",
          variant: "error",
        });
        return;
      }
      applyServerResult(data);
      toast({ title: "Removed", description: `${item.skillName} removed.` });
    });
  };

  React.useEffect(() => {
    if (!addOpen) return;
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const sp = new URLSearchParams({
          includeArchived: "true",
          pageSize: "50",
        });
        if (skillQuery.trim()) sp.set("search", skillQuery.trim());
        const res = await fetch(`/api/admin/skills?${sp.toString()}`);
        if (res.ok) {
          const data = await res.json();
          setSearchResults(data.items ?? []);
        }
      } finally {
        setSearching(false);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [addOpen, skillQuery]);

  const handleAddSelected = async () => {
    if (!canEdit || selectedIds.length === 0) return;
    setAdding(true);
    try {
      await enqueueMutation(async (expectedUpdatedAt) => {
        const res = await fetch(`/api/admin/job-titles/${jobTitleId}/skills`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            skillIds: selectedIds,
            expectedUpdatedAt,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          if (res.status === 409 && data.latest) {
            applyServerResult(data.latest);
          }
          toast({
            title: "Add skills failed",
            description: data.error || "Unable to add skills.",
            variant: "error",
          });
          return;
        }
        applyServerResult(data);
        setSelectedIds([]);
        setAddOpen(false);
        toast({ title: "Skills added", description: "Job title skills updated." });
      });
    } finally {
      setAdding(false);
    }
  };

  const existingIds = new Set(items.map((i) => i.skillId));
  const selectedDraftCount = searchResults.filter(
    (s) => selectedIds.includes(s.id) && s.publishStatus === "DRAFT"
  ).length;
  const editDisabledReason =
    "You can only edit skills on draft job titles that you created.";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-white p-4 shadow-card">
        <div>
          <h2 className="text-sm font-semibold text-text">
            Assigned skills ({items.length} / 40)
          </h2>
          <p className="text-xs text-text-muted">
            Ordered by core status, weight, and skill name. Changes take effect immediately.
          </p>
        </div>
        <Button
          size="sm"
          disabled={!canEdit || items.length >= 40}
          title={
            !canEdit
              ? editDisabledReason
              : items.length >= 40
              ? "Maximum 40 skills reached"
              : "Add skills"
          }
          onClick={() => {
            setSelectedIds([]);
            setSkillQuery("");
            setAddOpen(true);
          }}
          className="gap-1.5"
        >
          <Plus className="h-4 w-4" />
          Add skills
        </Button>
      </div>

      {warnings.length > 0 && (
        <div className="space-y-1.5 rounded-card border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
          {warnings.map((w, idx) => (
            <div key={idx} className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{w}</span>
            </div>
          ))}
        </div>
      )}

      <div className="overflow-hidden rounded-card border border-border bg-white shadow-card">
        {items.length === 0 ? (
          <div className="p-6 text-sm text-text-muted">
            No skills assigned to this job title yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-surface-muted/60 text-xs font-medium text-text-muted">
                <tr>
                  <th className="px-4 py-3">Skill</th>
                  <th className="px-4 py-3">Group</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Core</th>
                  <th className="px-4 py-3">Weight (0.1–5.0)</th>
                  <th className="px-4 py-3 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {items.map((item) => (
                  <tr key={item.skillId} className="hover:bg-blue-50/20">
                    <td className="px-4 py-3">
                      <Link
                        href={`/admin/skills/${item.skillId}`}
                        className="font-medium text-text hover:text-brand-600"
                      >
                        {item.skillName}
                      </Link>
                      {jobTitlePublishStatus === "LIVE" &&
                        item.skillPublishStatus === "DRAFT" && (
                          <p className="mt-0.5 text-[11px] text-amber-800">
                            Candidates cannot see this skill until it is Live.
                          </p>
                        )}
                    </td>
                    <td className="px-4 py-3 text-xs text-text-muted">
                      {item.skillGroupName ?? "—"}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge
                        publishStatus={item.skillPublishStatus}
                        active={item.skillActive}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        checked={item.isCore}
                        disabled={!canEdit}
                        title={!canEdit ? editDisabledReason : "Toggle core skill"}
                        onChange={() => handleToggleCore(item)}
                        className="h-4 w-4 rounded border-border text-brand-600 disabled:opacity-50"
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={weightDrafts[item.skillId] ?? item.weight}
                          disabled={!canEdit}
                          title={!canEdit ? editDisabledReason : "Weight 0.1 to 5.0"}
                          onChange={(e) =>
                            setWeightDrafts((prev) => ({
                              ...prev,
                              [item.skillId]: e.target.value,
                            }))
                          }
                          onBlur={() => handleCommitWeight(item)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              handleCommitWeight(item);
                            }
                          }}
                          className="w-20 rounded-input border border-border bg-white px-2 py-1 text-xs text-text disabled:bg-slate-50"
                        />
                        {weightErrors[item.skillId] && (
                          <span className="text-[11px] text-red-600">
                            {weightErrors[item.skillId]}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={!canEdit}
                        title={!canEdit ? editDisabledReason : "Remove skill"}
                        onClick={() => handleRemoveSkill(item)}
                        className="h-7 px-2 text-red-600 hover:bg-red-50 disabled:opacity-40"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add Skills Multi-Select Modal */}
      {addOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-skills-title"
        >
          <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-card border border-border bg-white p-6 shadow-lg">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3
                id="add-skills-title"
                className="text-base font-semibold text-text"
              >
                Add skills to job title
              </h3>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="rounded-md p-1 text-text-muted hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="relative mt-3">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-text-muted" />
              <input
                type="text"
                value={skillQuery}
                onChange={(e) => setSkillQuery(e.target.value)}
                placeholder="Search skills (including Draft)..."
                className="w-full rounded-input border border-border bg-white py-2 pl-9 pr-3 text-sm text-text focus:border-brand-600 focus:outline-none"
              />
            </div>

            {selectedDraftCount > 0 && (
              <div className="mt-2 rounded-card border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
                {selectedDraftCount} selected skill(s) are Draft — candidates cannot see them until they are Live.
              </div>
            )}

            <div className="mt-3 flex-1 overflow-y-auto divide-y divide-border/60 border border-border rounded-card">
              {searching ? (
                <div className="p-4 text-center text-xs text-text-muted">
                  Searching skills...
                </div>
              ) : searchResults.length === 0 ? (
                <div className="p-4 text-center text-xs text-text-muted">
                  No matching skills found.
                </div>
              ) : (
                searchResults.map((s) => {
                  const alreadyAdded = existingIds.has(s.id);
                  const disabled = !s.active || alreadyAdded;
                  const checked = selectedIds.includes(s.id);
                  return (
                    <label
                      key={s.id}
                      className={`flex items-center justify-between gap-3 px-3 py-2.5 text-xs ${
                        disabled
                          ? "bg-slate-50 text-text-muted cursor-not-allowed"
                          : "cursor-pointer hover:bg-blue-50/40"
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <input
                          type="checkbox"
                          disabled={disabled}
                          checked={alreadyAdded || checked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedIds((prev) => [...prev, s.id]);
                            } else {
                              setSelectedIds((prev) =>
                                prev.filter((id) => id !== s.id)
                              );
                            }
                          }}
                          className="h-4 w-4 rounded border-border text-brand-600"
                        />
                        <div>
                          <span className="font-medium text-text">{s.name}</span>
                          {s.groupName && (
                            <span className="ml-2 text-text-muted">
                              ({s.groupName})
                            </span>
                          )}
                          {!s.active && (
                            <span className="ml-2 text-red-600">
                              Archived (cannot add)
                            </span>
                          )}
                          {alreadyAdded && (
                            <span className="ml-2 text-text-muted">Added</span>
                          )}
                        </div>
                      </div>
                      <StatusBadge
                        publishStatus={s.publishStatus}
                        active={s.active}
                      />
                    </label>
                  );
                })
              )}
            </div>

            <div className="mt-4 flex items-center justify-between border-t border-border pt-3">
              <span className="text-xs text-text-muted">
                {selectedIds.length} selected
              </span>
              <div className="flex items-center gap-2">
                <Button
                  variant="secondary"
                  onClick={() => setAddOpen(false)}
                  disabled={adding}
                >
                  Cancel
                </Button>
                <Button
                  onClick={handleAddSelected}
                  disabled={adding || selectedIds.length === 0}
                >
                  {adding ? "Adding..." : "Add selected"}
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
