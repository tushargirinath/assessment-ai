"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import {
  AlertOctagon,
  AlertTriangle,
  Archive,
  CheckCircle2,
  Copy,
  Globe,
  GlobeLock,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/admin/PageHeader";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { ConfirmDialog } from "@/components/admin/ConfirmDialog";
import { useToast } from "@/components/admin/Toast";
import { EXPERIENCE_BAND_LABELS } from "@/lib/labels";
import type { AdminPermissionsSummary } from "@/lib/admin/permissions";
import type {
  AdminJdAuditEntryDTO,
  AdminJdOrigin,
  AdminJdReadinessDTO,
  AdminJdSkillChipDTO,
  AdminJdSuggestSkillsResult,
  AdminJobDescriptionDTO,
  ExperienceBand,
} from "@/lib/admin/dto/jobDescriptions";
import type { AdminSkillDTO } from "@/lib/admin/dto/skills";

const JdEditorFormSchema = z.object({
  title: z
    .string()
    .trim()
    .min(2, "Title must be at least 2 characters")
    .max(120, "Title must be at most 120 characters")
    .refine((v) => !/[<>]/.test(v), "Title cannot contain HTML"),
  experienceBand: z.enum(["0-2", "2-5", "5+"]),
  content: z
    .string()
    .trim()
    .min(100, "Content must be at least 100 characters")
    .max(8000, "Content must be at most 8000 characters")
    .refine((v) => !/<[^>]*>/.test(v), "Content cannot contain HTML tags")
    .refine(
      (v) => !/\[([^\]]+)\]\((https?:\/\/|mailto:|\/)[^)]+\)/i.test(v),
      "Content cannot contain markdown links"
    ),
});

type JdEditorValues = z.infer<typeof JdEditorFormSchema>;

function FormattedPlainTextPreview({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let bulletBuffer: string[] = [];

  const flushBullets = (keyPrefix: string) => {
    if (bulletBuffer.length === 0) return;
    blocks.push(
      <ul key={`${keyPrefix}-ul`} className="list-disc pl-5 space-y-1 text-sm text-text">
        {bulletBuffer.map((b, idx) => (
          <li key={idx}>{b}</li>
        ))}
      </ul>
    );
    bulletBuffer = [];
  };

  lines.forEach((rawLine, idx) => {
    const line = rawLine.trim();
    if (!line) {
      flushBullets(`b-${idx}`);
      return;
    }
    if (/^[-*•]\s+/.test(line)) {
      bulletBuffer.push(line.replace(/^[-*•]\s+/, ""));
      return;
    }
    flushBullets(`b-${idx}`);
    if (line.length <= 60 && line.endsWith(":")) {
      blocks.push(
        <h4 key={`h-${idx}`} className="pt-2 text-xs font-semibold uppercase tracking-wide text-text-muted">
          {line}
        </h4>
      );
    } else {
      blocks.push(
        <p key={`p-${idx}`} className="text-sm text-text leading-relaxed">
          {line}
        </p>
      );
    }
  });
  flushBullets("end");

  if (blocks.length === 0) {
    return <p className="text-xs text-text-muted">Nothing to preview yet.</p>;
  }
  return <div className="space-y-2">{blocks}</div>;
}

export interface AdminAiBudgetDTO {
  usedToday: number;
  dailyLimit: number;
  remainingToday: number;
  rateLimitPer10Min: number;
  resetAt: string;
}

export interface JobDescriptionEditorProps {
  jobTitle: {
    id: string;
    name: string;
    areaId: string;
    areaName: string;
    categoryId: string;
    categoryName: string;
  };
  initialJd?: AdminJobDescriptionDTO | null;
  initialReadiness?: AdminJdReadinessDTO | null;
  initialAudit?: AdminJdAuditEntryDTO[];
  initialBudget: AdminAiBudgetDTO;
  initialMode?: "manual" | "ai";
  permissions: AdminPermissionsSummary;
  adminUserId: string;
}

export function JobDescriptionEditor({
  jobTitle,
  initialJd = null,
  initialReadiness = null,
  initialAudit = [],
  initialBudget,
  initialMode = "manual",
  permissions,
  adminUserId,
}: JobDescriptionEditorProps) {
  const router = useRouter();
  const { toast } = useToast();
  const isNew = !initialJd;

  const [jd, setJd] = React.useState<AdminJobDescriptionDTO | null>(initialJd);
  const [readiness, setReadiness] = React.useState<AdminJdReadinessDTO | null>(
    initialReadiness
  );
  const [audit, setAudit] = React.useState<AdminJdAuditEntryDTO[]>(initialAudit);
  const [budget, setBudget] = React.useState<AdminAiBudgetDTO>(initialBudget);
  const [origin, setOrigin] = React.useState<AdminJdOrigin>(
    initialJd?.origin ?? (initialMode === "ai" ? "AI" : "MANUAL")
  );
  const [aiBanner, setAiBanner] = React.useState(
    initialJd?.origin === "AI"
  );
  const [showPreview, setShowPreview] = React.useState(false);

  // AI Generate state (for /new)
  const [createTab, setCreateTab] = React.useState<"manual" | "ai">(initialMode);
  const [focusNote, setFocusNote] = React.useState("");
  const [generating, setGenerating] = React.useState(false);

  // Skills sequential queue
  const [skills, setSkills] = React.useState<AdminJdSkillChipDTO[]>(
    initialJd?.skills ?? []
  );
  const latestUpdatedAtRef = React.useRef<string | null>(
    initialJd?.updatedAt ?? null
  );
  const queueRef = React.useRef<Promise<void>>(Promise.resolve());

  // Add skills modal
  const [addSkillsOpen, setAddSkillsOpen] = React.useState(false);
  const [skillSearch, setSkillSearch] = React.useState("");
  const [skillResults, setSkillResults] = React.useState<AdminSkillDTO[]>([]);
  const [selectedSkillIds, setSelectedSkillIds] = React.useState<string[]>([]);
  const [searchingSkills, setSearchingSkills] = React.useState(false);

  // Suggest skills panel
  const [suggesting, setSuggesting] = React.useState(false);
  const [suggestions, setSuggestions] =
    React.useState<AdminJdSuggestSkillsResult | null>(null);
  const [checkedSuggestions, setCheckedSuggestions] = React.useState<string[]>([]);
  const [creatingProposal, setCreatingProposal] = React.useState<string | null>(
    null
  );

  // Confirmations
  const [pendingLiveEdit, setPendingLiveEdit] =
    React.useState<JdEditorValues | null>(null);
  const [confirmStatus, setConfirmStatus] = React.useState<
    "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "RESTORE" | "DELETE" | null
  >(null);
  const [statusLoading, setStatusLoading] = React.useState(false);

  const canEdit = isNew
    ? permissions.create
    : Boolean(
        jd &&
          jd.active &&
          (permissions.editAny ||
            (permissions.editOwnDraft &&
              jd.publishStatus === "DRAFT" &&
              jd.createdBy === adminUserId))
      );

  const canDelete = Boolean(
    jd &&
      canEdit &&
      jd.publishStatus === "DRAFT" &&
      jd.publishedAt === null &&
      jd.assessmentsUsedCount === 0
  );

  const defaultBand: ExperienceBand = initialJd?.experienceBand ?? "2-5";
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<JdEditorValues>({
    resolver: zodResolver(JdEditorFormSchema),
    defaultValues: {
      title:
        initialJd?.title ??
        `${jobTitle.name} - ${EXPERIENCE_BAND_LABELS[defaultBand]}`,
      experienceBand: defaultBand,
      content: initialJd?.content ?? "",
    },
  });

  const watchedContent = watch("content");
  const watchedBand = watch("experienceBand");

  const reloadDetail = React.useCallback(async () => {
    if (!jd) return;
    const res = await fetch(`/api/admin/job-descriptions/${jd.id}`);
    if (res.ok) {
      const data = await res.json();
      setJd(data.jd);
      setReadiness(data.readiness);
      setAudit(data.audit ?? []);
      setSkills(data.jd.skills);
      latestUpdatedAtRef.current = data.jd.updatedAt;
      reset({
        title: data.jd.title,
        experienceBand: data.jd.experienceBand,
        content: data.jd.content,
      });
    }
  }, [jd, reset]);

  const enqueueSkillOp = React.useCallback(
    (task: (expectedUpdatedAt: string | null) => Promise<void>) => {
      const next = queueRef.current.then(() =>
        task(latestUpdatedAtRef.current)
      );
      queueRef.current = next.catch(() => undefined);
      return next;
    },
    []
  );

  const handleGenerateWithAi = async () => {
    setGenerating(true);
    try {
      const res = await fetch("/api/admin/job-descriptions/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobTitleId: jobTitle.id,
          experienceBand: watchedBand,
          focusNote: focusNote.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({
          title: "AI generation failed",
          description: data.error || "Please try again or write by hand.",
          variant: "error",
        });
        return;
      }
      setValue("title", data.title, { shouldValidate: true });
      setValue("content", data.content, { shouldValidate: true });
      setOrigin("AI");
      setAiBanner(true);
      if (data.budget) setBudget(data.budget);
      toast({
        title: "Draft generated",
        description: "Review the text carefully before saving.",
      });
    } finally {
      setGenerating(false);
    }
  };

  const performSave = async (values: JdEditorValues) => {
    if (isNew) {
      const res = await fetch(
        `/api/admin/job-titles/${jobTitle.id}/job-descriptions`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: values.title,
            experienceBand: values.experienceBand,
            content: values.content,
            origin,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        toast({
          title: "Save failed",
          description: data.error || "Unable to create job description.",
          variant: "error",
        });
        return;
      }
      toast({ title: "Saved", description: "Draft job description created." });
      router.push(
        `/admin/job-titles/${jobTitle.id}/job-descriptions/${data.jd.id}`
      );
      return;
    }

    const res = await fetch(`/api/admin/job-descriptions/${jd!.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: values.title,
        experienceBand: values.experienceBand,
        content: values.content,
        expectedUpdatedAt: latestUpdatedAtRef.current,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast({
        title: "Save failed",
        description: data.error || "Unable to save job description.",
        variant: "error",
      });
      return;
    }
    toast({ title: "Saved", description: "Job description updated." });
    await reloadDetail();
  };

  const onSubmitForm = async (values: JdEditorValues) => {
    if (!isNew && jd!.publishStatus === "LIVE") {
      setPendingLiveEdit(values);
      return;
    }
    await performSave(values);
  };

  // Add skills search
  React.useEffect(() => {
    if (!addSkillsOpen) return;
    const timer = setTimeout(async () => {
      setSearchingSkills(true);
      try {
        const sp = new URLSearchParams({
          includeArchived: "true",
          pageSize: "50",
        });
        if (skillSearch.trim()) sp.set("search", skillSearch.trim());
        const res = await fetch(`/api/admin/skills?${sp.toString()}`);
        if (res.ok) {
          const data = await res.json();
          setSkillResults(data.items ?? []);
        }
      } finally {
        setSearchingSkills(false);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [addSkillsOpen, skillSearch]);

  const attachSkillIds = async (ids: string[]) => {
    if (!jd || ids.length === 0) return;
    await enqueueSkillOp(async (expectedUpdatedAt) => {
      const res = await fetch(`/api/admin/job-descriptions/${jd.id}/skills`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skillIds: ids, expectedUpdatedAt }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 409 && data.latest) {
          setSkills(data.latest.skills);
          latestUpdatedAtRef.current = data.latest.updatedAt;
        }
        toast({
          title: "Attach skills failed",
          description: data.error || "Unable to attach skills.",
          variant: "error",
        });
        return;
      }
      setSkills(data.skills);
      latestUpdatedAtRef.current = data.updatedAt;
      toast({ title: "Skills attached", description: "JD skills updated." });
      void reloadDetail();
    });
  };

  const handleRemoveSkill = async (skillId: string) => {
    if (!jd || !canEdit) return;
    await enqueueSkillOp(async (expectedUpdatedAt) => {
      const res = await fetch(
        `/api/admin/job-descriptions/${jd.id}/skills/${skillId}`,
        {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ expectedUpdatedAt }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        if (res.status === 409 && data.latest) {
          setSkills(data.latest.skills);
          latestUpdatedAtRef.current = data.latest.updatedAt;
        }
        toast({
          title: "Remove failed",
          description: data.error || "Unable to remove skill.",
          variant: "error",
        });
        return;
      }
      setSkills(data.skills);
      latestUpdatedAtRef.current = data.updatedAt;
      void reloadDetail();
    });
  };

  const handleSuggestSkills = async () => {
    if (!jd) return;
    setSuggesting(true);
    try {
      const res = await fetch(
        `/api/admin/job-descriptions/${jd.id}/skills/suggest`,
        { method: "POST" }
      );
      const data: AdminJdSuggestSkillsResult & { error?: string } =
        await res.json();
      if (!res.ok) {
        toast({
          title: "Skill suggestion failed",
          description: data.error || "Unable to suggest skills.",
          variant: "error",
        });
        return;
      }
      setSuggestions(data);
      setCheckedSuggestions(data.matchedSkills.map((s) => s.id));
      if (data.budget) setBudget(data.budget);
    } finally {
      setSuggesting(false);
    }
  };

  const handleCreateProposedSkill = async (name: string) => {
    setCreatingProposal(name);
    try {
      const res = await fetch("/api/admin/skills", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({
          title: "Create skill failed",
          description: data.error || "Unable to create draft skill.",
          variant: "error",
        });
        return;
      }
      toast({
        title: "Draft skill created",
        description: `"${data.skill.name}" created as Draft and attached.`,
      });
      await attachSkillIds([data.skill.id]);
      setSuggestions((prev) =>
        prev
          ? {
              ...prev,
              proposedSkills: prev.proposedSkills.filter((p) => p.name !== name),
            }
          : null
      );
    } finally {
      setCreatingProposal(null);
    }
  };

  const handleSetDefault = async () => {
    if (!jd) return;
    const res = await fetch(`/api/admin/job-descriptions/${jd.id}/default`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expectedUpdatedAt: latestUpdatedAtRef.current }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast({ title: "Failed", description: data.error, variant: "error" });
      return;
    }
    toast({ title: "Default set", description: "This JD is now the default." });
    await reloadDetail();
  };

  const handleDuplicate = async () => {
    if (!jd) return;
    const res = await fetch(`/api/admin/job-descriptions/${jd.id}/duplicate`, {
      method: "POST",
    });
    const data = await res.json();
    if (!res.ok) {
      toast({ title: "Duplicate failed", description: data.error, variant: "error" });
      return;
    }
    toast({ title: "Duplicated", description: "Created a draft copy." });
    router.push(`/admin/job-titles/${jobTitle.id}/job-descriptions/${data.jd.id}`);
  };

  const handleConfirmStatus = async () => {
    if (!jd || !confirmStatus) return;
    setStatusLoading(true);
    try {
      if (confirmStatus === "DELETE") {
        const res = await fetch(`/api/admin/job-descriptions/${jd.id}`, {
          method: "DELETE",
        });
        const data = await res.json();
        if (!res.ok) {
          toast({ title: "Delete failed", description: data.error, variant: "error" });
          return;
        }
        toast({ title: "Deleted", description: "Job description deleted." });
        router.push(`/admin/job-titles/${jobTitle.id}`);
        return;
      }

      const res = await fetch(`/api/admin/job-descriptions/${jd.id}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: confirmStatus,
          expectedUpdatedAt: latestUpdatedAtRef.current,
          confirmName:
            (confirmStatus === "UNPUBLISH" || confirmStatus === "ARCHIVE") &&
            jd.publishStatus === "LIVE"
              ? jd.title
              : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({ title: "Action failed", description: data.error, variant: "error" });
        return;
      }
      toast({ title: "Updated", description: "Status updated." });
      setConfirmStatus(null);
      await reloadDetail();
    } finally {
      setStatusLoading(false);
    }
  };

  const existingSkillIds = new Set(skills.map((s) => s.id));

  return (
    <div className="space-y-6">
      <PageHeader
        title={isNew ? `New job description (${jobTitle.name})` : jd!.title}
        description={
          isNew
            ? "Create a library job description for this role."
            : `${jd!.experienceBandLabel} · ${jd!.originLabel} · Used in ${jd!.assessmentsUsedCount} assessment(s)`
        }
        breadcrumbs={[
          { label: "Categories", href: "/admin/categories" },
          {
            label: jobTitle.categoryName,
            href: `/admin/categories/${jobTitle.categoryId}`,
          },
          {
            label: jobTitle.areaName,
            href: `/admin/areas/${jobTitle.areaId}`,
          },
          {
            label: jobTitle.name,
            href: `/admin/job-titles/${jobTitle.id}`,
          },
          { label: isNew ? "New JD" : jd!.title },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
              Admin AI remaining today: {budget.remainingToday} / {budget.dailyLimit}
            </span>
            {!isNew && jd && (
              <>
                <StatusBadge
                  publishStatus={jd.publishStatus}
                  active={jd.active}
                />
                {jd.isDefault && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">
                    <Star className="h-3 w-3 fill-current" />
                    Default
                  </span>
                )}
                {permissions.publish &&
                  jd.active &&
                  jd.publishStatus === "LIVE" &&
                  !jd.isDefault && (
                    <Button size="sm" variant="secondary" onClick={handleSetDefault}>
                      Set as default
                    </Button>
                  )}
                {permissions.create && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={handleDuplicate}
                    className="gap-1.5"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Duplicate as draft
                  </Button>
                )}
                {permissions.publish &&
                  jd.active &&
                  jd.publishStatus === "DRAFT" && (
                    <Button
                      size="sm"
                      onClick={() => setConfirmStatus("PUBLISH")}
                      className="gap-1.5"
                    >
                      <Globe className="h-3.5 w-3.5" />
                      Publish
                    </Button>
                  )}
                {permissions.unpublish &&
                  jd.active &&
                  jd.publishStatus === "LIVE" && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setConfirmStatus("UNPUBLISH")}
                      className="gap-1.5"
                    >
                      <GlobeLock className="h-3.5 w-3.5" />
                      Unpublish
                    </Button>
                  )}
                {permissions.archive && jd.active && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setConfirmStatus("ARCHIVE")}
                    className="gap-1.5 text-red-600 border-red-200 hover:bg-red-50"
                  >
                    <Archive className="h-3.5 w-3.5" />
                    Archive
                  </Button>
                )}
                {permissions.archive && !jd.active && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setConfirmStatus("RESTORE")}
                    className="gap-1.5"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Restore
                  </Button>
                )}
                {canDelete && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setConfirmStatus("DELETE")}
                    className="gap-1.5 text-red-600 border-red-200 hover:bg-red-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </Button>
                )}
              </>
            )}
          </div>
        }
      />

      {aiBanner && (
        <div className="rounded-card border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-brand-800">
          AI-generated draft. Review before saving.
        </div>
      )}

      {/* AI Generation Panel (on /new) */}
      {isNew && permissions.aiGenerate && (
        <div className="rounded-card border border-border bg-white p-5 shadow-card space-y-3">
          <div className="flex items-center gap-2 border-b border-border pb-3">
            <button
              type="button"
              onClick={() => setCreateTab("manual")}
              className={`rounded-input px-3 py-1.5 text-xs font-medium ${
                createTab === "manual"
                  ? "bg-brand-600 text-white"
                  : "bg-slate-100 text-text-muted"
              }`}
            >
              Write by hand
            </button>
            <button
              type="button"
              onClick={() => setCreateTab("ai")}
              className={`inline-flex items-center gap-1.5 rounded-input px-3 py-1.5 text-xs font-medium ${
                createTab === "ai"
                  ? "bg-brand-600 text-white"
                  : "bg-slate-100 text-text-muted"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
              Generate with AI
            </button>
          </div>

          {createTab === "ai" && (
            <div className="space-y-3 pt-1">
              <p className="text-xs text-text-muted">
                Generate a draft for <strong>{jobTitle.name}</strong> in the selected experience band without saving automatically.
              </p>
              <div className="flex flex-wrap items-end gap-3">
                <div className="flex-1 min-w-[240px]">
                  <label className="mb-1 block text-xs font-medium text-text">
                    Optional focus note (max 200 characters)
                  </label>
                  <input
                    type="text"
                    maxLength={200}
                    value={focusNote}
                    onChange={(e) => setFocusNote(e.target.value)}
                    placeholder="e.g., distributed systems, microservices, high-throughput APIs"
                    className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text"
                  />
                </div>
                <Button
                  type="button"
                  onClick={handleGenerateWithAi}
                  disabled={generating || budget.remainingToday <= 0}
                  className="gap-1.5"
                >
                  <Sparkles className="h-4 w-4" />
                  {generating ? "Generating..." : "Generate draft"}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Main Editor */}
        <div className="lg:col-span-2 rounded-card border border-border bg-white p-5 shadow-card space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-text">
              Job description details
            </h2>
            <button
              type="button"
              onClick={() => setShowPreview((p) => !p)}
              className="text-xs font-medium text-brand-600 hover:underline"
            >
              {showPreview ? "Hide preview" : "Show formatted preview"}
            </button>
          </div>

          <form onSubmit={handleSubmit(onSubmitForm)} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-text">
                  Title
                </label>
                <input
                  type="text"
                  disabled={!canEdit}
                  {...register("title")}
                  className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text disabled:bg-slate-50"
                />
                {errors.title && (
                  <p className="mt-1 text-xs text-red-600">
                    {errors.title.message}
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-text">
                  Experience band
                </label>
                <select
                  disabled={!canEdit}
                  {...register("experienceBand")}
                  className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text disabled:bg-slate-50"
                >
                  <option value="0-2">0 to 2 years</option>
                  <option value="2-5">2 to 5 years</option>
                  <option value="5+">5+ years</option>
                </select>
              </div>
            </div>

            {showPreview ? (
              <div className="rounded-card border border-border bg-surface-muted/40 p-4">
                <FormattedPlainTextPreview text={watchedContent} />
              </div>
            ) : (
              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="text-xs font-medium text-text">
                    Content (plain text)
                  </label>
                  <span className="text-xs text-text-muted">
                    {watchedContent.trim().length} / 8000 characters
                  </span>
                </div>
                <textarea
                  rows={14}
                  disabled={!canEdit}
                  {...register("content")}
                  placeholder="Write plain text responsibilities and requirements (100–8000 characters)..."
                  className="w-full rounded-input border border-border bg-white px-3 py-2 text-sm text-text font-sans disabled:bg-slate-50"
                />
                {errors.content && (
                  <p className="mt-1 text-xs text-red-600">
                    {errors.content.message}
                  </p>
                )}
              </div>
            )}

            {canEdit && (
              <div className="flex justify-end border-t border-border pt-3">
                <Button type="submit" disabled={isSubmitting}>
                  {isSubmitting
                    ? "Saving..."
                    : isNew
                    ? "Create draft JD"
                    : "Save changes"}
                </Button>
              </div>
            )}
          </form>
        </div>

        {/* Right Column: Skills + Readiness */}
        <div className="space-y-4">
          {!isNew && jd && (
            <div className="rounded-card border border-border bg-white p-5 shadow-card space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-text">
                  JD skills ({skills.length} / 30)
                </h2>
                {canEdit && (
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={skills.length >= 30}
                      onClick={() => {
                        setSelectedSkillIds([]);
                        setSkillSearch("");
                        setAddSkillsOpen(true);
                      }}
                      className="h-7 px-2 text-xs gap-1"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add
                    </Button>
                    {permissions.aiGenerate && (
                      <Button
                        size="sm"
                        disabled={suggesting || budget.remainingToday <= 0}
                        onClick={handleSuggestSkills}
                        className="h-7 px-2 text-xs gap-1"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        {suggesting ? "Analyzing..." : "Suggest"}
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {skills.length === 0 ? (
                <p className="text-xs text-text-muted">
                  No skills attached yet. Candidates will fall back to the job title&apos;s core skills.
                </p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {skills.map((s) => (
                    <span
                      key={s.id}
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs ${
                        s.publishStatus === "LIVE" && s.active
                          ? "border-slate-200 bg-slate-50 text-text"
                          : "border-amber-200 bg-amber-50 text-amber-900"
                      }`}
                    >
                      <Link
                        href={`/admin/skills/${s.id}`}
                        className="hover:underline"
                      >
                        {s.name}
                      </Link>
                      {s.publishStatus === "DRAFT" && (
                        <span className="text-[10px] font-medium">(Draft)</span>
                      )}
                      {canEdit && (
                        <button
                          type="button"
                          onClick={() => handleRemoveSkill(s.id)}
                          aria-label={`Remove ${s.name}`}
                          className="ml-0.5 rounded-full p-0.5 hover:bg-slate-200"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              )}

              {skills.some((s) => s.publishStatus === "DRAFT") && (
                <p className="text-[11px] text-amber-800">
                  Draft skills are hidden from candidates until those skills are Live.
                </p>
              )}

              {/* Three-group Suggest Skills Panel */}
              {suggestions && (
                <div className="space-y-3 border-t border-border pt-3 text-xs">
                  <div>
                    <p className="font-semibold text-text">
                      Matched skills ({suggestions.matchedSkills.length})
                    </p>
                    {suggestions.matchedSkills.length === 0 ? (
                      <p className="text-text-muted">None matched deterministically.</p>
                    ) : (
                      <div className="mt-1 space-y-1">
                        {suggestions.matchedSkills.map((s) => (
                          <label key={s.id} className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checkedSuggestions.includes(s.id)}
                              onChange={(e) => {
                                setCheckedSuggestions((prev) =>
                                  e.target.checked
                                    ? [...prev, s.id]
                                    : prev.filter((id) => id !== s.id)
                                );
                              }}
                            />
                            <span>{s.name}</span>
                            {s.publishStatus === "DRAFT" && (
                              <span className="text-amber-800">(Draft)</span>
                            )}
                          </label>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <p className="font-semibold text-text">
                      Possible matches from AI ({suggestions.aiMatchedSkills.length})
                    </p>
                    {suggestions.aiMatchedSkills.length === 0 ? (
                      <p className="text-text-muted">None.</p>
                    ) : (
                      <div className="mt-1 space-y-1">
                        {suggestions.aiMatchedSkills.map((s) => (
                          <label key={s.id} className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checkedSuggestions.includes(s.id)}
                              onChange={(e) => {
                                setCheckedSuggestions((prev) =>
                                  e.target.checked
                                    ? [...prev, s.id]
                                    : prev.filter((id) => id !== s.id)
                                );
                              }}
                            />
                            <span>{s.name}</span>
                            {s.publishStatus === "DRAFT" && (
                              <span className="text-amber-800">(Draft)</span>
                            )}
                          </label>
                        ))}
                      </div>
                    )}
                  </div>

                  {checkedSuggestions.length > 0 && (
                    <Button
                      size="sm"
                      onClick={() => {
                        void attachSkillIds(checkedSuggestions);
                      }}
                      className="w-full h-7 text-xs"
                    >
                      Attach {checkedSuggestions.length} selected skill(s)
                    </Button>
                  )}

                  <div>
                    <p className="font-semibold text-text">
                      Proposed new skills ({suggestions.proposedSkills.length})
                    </p>
                    {suggestions.proposedSkills.length === 0 ? (
                      <p className="text-text-muted">No new skill proposals.</p>
                    ) : (
                      <div className="mt-1 space-y-2">
                        {suggestions.proposedSkills.map((p) => (
                          <div
                            key={p.name}
                            className="flex items-start justify-between gap-2 rounded-card border border-border bg-surface-muted/50 p-2"
                          >
                            <div>
                              <p className="font-medium text-text">{p.name}</p>
                              <p className="text-text-muted">{p.reason}</p>
                            </div>
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={creatingProposal === p.name}
                              onClick={() => handleCreateProposedSkill(p.name)}
                              className="h-7 shrink-0 px-2 text-[11px]"
                            >
                              {creatingProposal === p.name
                                ? "Creating..."
                                : "Create as draft skill"}
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {readiness && (
            <div className="rounded-card border border-border bg-white p-5 shadow-card space-y-2">
              <h2 className="text-sm font-semibold text-text">Readiness</h2>
              {readiness.issues.length === 0 ? (
                <div className="flex items-start gap-2 rounded-card border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>Ready to publish.</span>
                </div>
              ) : (
                readiness.issues.map((issue) => (
                  <div
                    key={issue.code}
                    className={`flex items-start gap-2 rounded-card border p-3 text-xs ${
                      issue.severity === "BLOCKER"
                        ? "border-red-200 bg-red-50 text-red-800"
                        : "border-amber-200 bg-amber-50 text-amber-900"
                    }`}
                  >
                    {issue.severity === "BLOCKER" ? (
                      <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    )}
                    <div>
                      <span className="font-semibold">
                        {issue.severity === "BLOCKER" ? "Blocker" : "Warning"}:
                      </span>{" "}
                      {issue.message}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {!isNew && permissions.viewAudit && (
        <div className="rounded-card border border-border bg-white shadow-card">
          <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
            <h2 className="text-sm font-semibold text-text">Activity</h2>
            {jd?.id && (
              <Link
                href={`/admin/audit?entityType=JOB_DESCRIPTION&entityId=${encodeURIComponent(jd.id)}`}
                className="text-xs font-medium text-brand-600 hover:underline"
              >
                View in audit log
              </Link>
            )}
          </div>
          {audit.length === 0 ? (
            <div className="p-6 text-sm text-text-muted">
              No recorded activity yet.
            </div>
          ) : (
            <div className="divide-y divide-border/70">
              {audit.map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between gap-3 px-5 py-3 text-xs"
                >
                  <div>
                    <span className="font-medium text-text">{entry.action}</span>{" "}
                    <span className="text-text-muted">by {entry.adminLabel}</span>
                  </div>
                  <span className="text-text-muted">
                    {new Date(entry.createdAt).toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Add Skills Modal */}
      {addSkillsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-card border border-border bg-white p-6 shadow-lg">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <h3 className="text-base font-semibold text-text">
                Add skills to job description
              </h3>
              <button
                type="button"
                onClick={() => setAddSkillsOpen(false)}
                className="rounded-md p-1 text-text-muted hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="relative mt-3">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-text-muted" />
              <input
                type="text"
                value={skillSearch}
                onChange={(e) => setSkillSearch(e.target.value)}
                placeholder="Search skills..."
                className="w-full rounded-input border border-border bg-white py-2 pl-9 pr-3 text-sm"
              />
            </div>
            <div className="mt-3 flex-1 overflow-y-auto divide-y divide-border/60 rounded-card border border-border">
              {searchingSkills ? (
                <div className="p-4 text-center text-xs text-text-muted">
                  Searching...
                </div>
              ) : (
                skillResults.map((s) => {
                  const already = existingSkillIds.has(s.id);
                  const disabled = !s.active || already;
                  const checked = selectedSkillIds.includes(s.id);
                  return (
                    <label
                      key={s.id}
                      className={`flex items-center justify-between gap-2 px-3 py-2 text-xs ${
                        disabled
                          ? "bg-slate-50 text-text-muted cursor-not-allowed"
                          : "cursor-pointer hover:bg-blue-50/40"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          disabled={disabled}
                          checked={already || checked}
                          onChange={(e) => {
                            setSelectedSkillIds((prev) =>
                              e.target.checked
                                ? [...prev, s.id]
                                : prev.filter((id) => id !== s.id)
                            );
                          }}
                        />
                        <span>{s.name}</span>
                        {!s.active && (
                          <span className="text-red-600">Archived</span>
                        )}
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
            <div className="mt-4 flex justify-end gap-2 border-t border-border pt-3">
              <Button variant="secondary" onClick={() => setAddSkillsOpen(false)}>
                Cancel
              </Button>
              <Button
                disabled={selectedSkillIds.length === 0}
                onClick={async () => {
                  await attachSkillIds(selectedSkillIds);
                  setAddSkillsOpen(false);
                }}
              >
                Attach {selectedSkillIds.length} skill(s)
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Live Edit Confirmation */}
      <ConfirmDialog
        open={Boolean(pendingLiveEdit)}
        title="Save changes to Live job description"
        description="Existing assessments keep their own copy of the JD text. Only future assessments will see these changes."
        confirmLabel="Save changes"
        onConfirm={async () => {
          if (!pendingLiveEdit) return;
          const values = pendingLiveEdit;
          setPendingLiveEdit(null);
          await performSave(values);
        }}
        onCancel={() => setPendingLiveEdit(null)}
      />

      {/* Status / Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(confirmStatus)}
        title={
          confirmStatus
            ? `${confirmStatus.charAt(0)}${confirmStatus
                .slice(1)
                .toLowerCase()} job description`
            : ""
        }
        description={
          confirmStatus === "PUBLISH" && readiness && !readiness.canPublish
            ? "Publishing is blocked by the readiness issue below."
            : jd?.isDefault &&
              (confirmStatus === "UNPUBLISH" || confirmStatus === "ARCHIVE")
            ? "This is currently the default JD for this job title. Proceeding will clear the default flag."
            : "Confirm this action."
        }
        destructive={confirmStatus === "ARCHIVE" || confirmStatus === "DELETE"}
        loading={
          statusLoading ||
          (confirmStatus === "PUBLISH" && Boolean(readiness && !readiness.canPublish))
        }
        confirmTextMatch={
          (confirmStatus === "UNPUBLISH" || confirmStatus === "ARCHIVE") &&
          jd?.publishStatus === "LIVE"
            ? jd.title
            : undefined
        }
        onConfirm={handleConfirmStatus}
        onCancel={() => setConfirmStatus(null)}
      />
    </div>
  );
}
