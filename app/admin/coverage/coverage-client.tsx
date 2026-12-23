"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  MinusCircle,
  Rocket,
  X,
} from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import { HowThisWorks } from "@/components/admin/HowThisWorks";
import { StatusBadge } from "@/components/admin/StatusBadge";
import { Button } from "@/components/ui/button";
import { FLOW_LABELS } from "@/lib/labels";
import {
  COVERAGE_STATE_LABELS,
  estimateLibrarySharePct,
  type CoverageState,
  type CoverageThresholds,
} from "@/lib/admin/coverage/definitions";
import type {
  AiDependencyDTO,
  AreaCoverageRowDTO,
  RoleCoverageDetailDTO,
  RoleCoverageRowDTO,
  SkillCoverageRowDTO,
} from "@/lib/admin/services/coverage";

type TabId = "roles" | "areas" | "skills" | "ai";

function ReadinessBadge({ state }: { state: CoverageState }) {
  const Icon =
    state === "READY"
      ? CheckCircle2
      : state === "USABLE"
        ? MinusCircle
        : AlertCircle;
  const cls =
    state === "READY"
      ? "bg-blue-50 border-blue-200 text-blue-800"
      : state === "USABLE"
        ? "bg-slate-100 border-slate-300 text-slate-800"
        : "bg-slate-50 border-slate-200 text-slate-600";

  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${cls}`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      <span>{COVERAGE_STATE_LABELS[state]}</span>
    </span>
  );
}

function DifficultyBar({
  label,
  count,
  min,
  target,
}: {
  label: string;
  count: number;
  min: number;
  target: number;
}) {
  const pct = Math.min(100, Math.round((count / Math.max(target, 1)) * 100));
  const minPct = Math.min(100, Math.round((min / Math.max(target, 1)) * 100));
  return (
    <div className="flex items-center gap-1.5 text-[11px]">
      <span className="w-3 font-medium text-slate-600">{label}</span>
      <div className="relative h-2 w-16 overflow-hidden rounded bg-slate-200">
        <div
          className="h-full bg-blue-600"
          style={{ width: `${pct}%` }}
        />
        <div
          className="absolute top-0 bottom-0 w-px bg-slate-500"
          style={{ left: `${minPct}%` }}
          title={`Minimum ${min}, Target ${target}`}
        />
      </div>
      <span className="w-6 text-right tabular-nums text-slate-700">{count}</span>
    </div>
  );
}

function LibraryShareMiniRow({
  label,
  availableCount,
}: {
  label: string;
  availableCount: number;
}) {
  const pct10 = estimateLibrarySharePct(availableCount, 10);
  const pct20 = estimateLibrarySharePct(availableCount, 20);
  return (
    <div className="flex items-center gap-1.5 text-[10px] text-slate-600">
      <span className="w-3 font-medium">{label}</span>
      <div
        className="h-1.5 w-10 overflow-hidden rounded bg-slate-200"
        title={`N=10: ${pct10}%, N=20: ${pct20}%`}
      >
        <div className="h-full bg-blue-600" style={{ width: `${pct10}%` }} />
      </div>
      <span className="tabular-nums">
        {pct10}% / {pct20}%
      </span>
    </div>
  );
}

export function CoverageClient({
  initialTab,
  thresholds,
  canPublish,
  initialRoles,
  initialAreas,
  initialSkills,
  initialAi,
  categories,
  areas,
  initialFilters,
}: {
  initialTab: TabId;
  thresholds: CoverageThresholds;
  canPublish: boolean;
  initialRoles: {
    items: RoleCoverageRowDTO[];
    totalCount: number;
    page: number;
    pageSize: number;
  };
  initialAreas: AreaCoverageRowDTO[];
  initialSkills: {
    items: SkillCoverageRowDTO[];
    totalCount: number;
    page: number;
    pageSize: number;
  };
  initialAi: AiDependencyDTO;
  categories: Array<{ id: string; name: string }>;
  areas: Array<{
    id: string;
    name: string;
    categoryId: string;
    assessmentClassification: string;
  }>;
  initialFilters: {
    status: "ALL" | "DRAFT" | "LIVE" | "ARCHIVED";
    readiness: "ALL" | "READY" | "USABLE" | "NOT_READY";
    onlyGaps: boolean;
    onlyZero: boolean;
    usedByLiveRoles: boolean;
  };
}) {
  const router = useRouter();
  const [tab, setTab] = useState<TabId>(initialTab);

  // Roles state
  const [rolesData, setRolesData] = useState(initialRoles);
  const [roleFilters, setRoleFilters] = useState({
    categoryId: "",
    areaId: "",
    flow: "ALL",
    status: initialFilters.status,
    readiness: initialFilters.readiness,
    onlyGaps: initialFilters.onlyGaps,
    search: "",
    sort: "readiness",
    page: 1,
  });
  const [rolesLoading, setRolesLoading] = useState(false);

  // Skills state
  const [skillsData, setSkillsData] = useState(initialSkills);
  const [skillFilters, setSkillFilters] = useState({
    areaId: "",
    status: "ALL",
    kind: "ALL",
    onlyZero: initialFilters.onlyZero,
    usedByLiveRoles: initialFilters.usedByLiveRoles,
    search: "",
    page: 1,
  });
  const [skillsLoading, setSkillsLoading] = useState(false);

  // AI state
  const [aiData, setAiData] = useState(initialAi);
  const [aiLoading, setAiLoading] = useState(false);

  // Role detail drawer & publish package dialog
  const [drawerRole, setDrawerRole] = useState<RoleCoverageDetailDTO | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);
  const [publishTarget, setPublishTarget] = useState<RoleCoverageDetailDTO | null>(null);
  const [confirmName, setConfirmName] = useState("");
  const [forcePublish, setForcePublish] = useState(false);
  const [confirmForce, setConfirmForce] = useState("");
  const [publishing, setPublishing] = useState(false);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  function switchTab(next: TabId) {
    setTab(next);
    const params = new URLSearchParams(window.location.search);
    params.set("tab", next);
    router.replace(`/admin/coverage?${params.toString()}`);
  }

  async function loadRoles(next = roleFilters) {
    setRolesLoading(true);
    try {
      const qs = new URLSearchParams();
      if (next.categoryId) qs.set("categoryId", next.categoryId);
      if (next.areaId) qs.set("areaId", next.areaId);
      if (next.flow !== "ALL") qs.set("flow", next.flow);
      if (next.status !== "ALL") qs.set("status", next.status);
      if (next.readiness !== "ALL") qs.set("readiness", next.readiness);
      if (next.onlyGaps) qs.set("onlyGaps", "true");
      if (next.search.trim()) qs.set("search", next.search.trim());
      qs.set("sort", next.sort);
      qs.set("page", String(next.page));
      const res = await fetch(`/api/admin/coverage/roles?${qs.toString()}`, {
        cache: "no-store",
      });
      if (res.ok) setRolesData(await res.json());
    } finally {
      setRolesLoading(false);
    }
  }

  async function loadSkills(next = skillFilters) {
    setSkillsLoading(true);
    try {
      const qs = new URLSearchParams();
      if (next.areaId) qs.set("areaId", next.areaId);
      if (next.status !== "ALL") qs.set("status", next.status);
      if (next.kind !== "ALL") qs.set("kind", next.kind);
      if (next.onlyZero) qs.set("onlyZero", "true");
      if (next.usedByLiveRoles) qs.set("usedByLiveRoles", "true");
      if (next.search.trim()) qs.set("search", next.search.trim());
      qs.set("page", String(next.page));
      const res = await fetch(`/api/admin/coverage/skills?${qs.toString()}`, {
        cache: "no-store",
      });
      if (res.ok) setSkillsData(await res.json());
    } finally {
      setSkillsLoading(false);
    }
  }

  async function loadAi(windowDays: number) {
    setAiLoading(true);
    try {
      const res = await fetch(
        `/api/admin/coverage/ai-dependency?windowDays=${windowDays}`,
        { cache: "no-store" }
      );
      if (res.ok) setAiData(await res.json());
    } finally {
      setAiLoading(false);
    }
  }

  async function openRoleDetail(roleId: string, openPublish = false) {
    setDrawerLoading(true);
    setBanner(null);
    try {
      const res = await fetch(`/api/admin/coverage/roles/${encodeURIComponent(roleId)}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Unable to load role coverage");
      if (openPublish) {
        setPublishTarget(data);
        setConfirmName("");
        setForcePublish(false);
        setConfirmForce("");
      } else {
        setDrawerRole(data);
      }
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Unable to load role",
      });
    } finally {
      setDrawerLoading(false);
    }
  }

  async function handlePublishPackage(e: React.FormEvent) {
    e.preventDefault();
    if (!publishTarget) return;
    setPublishing(true);
    setBanner(null);
    try {
      const res = await fetch(
        `/api/admin/coverage/roles/${encodeURIComponent(publishTarget.id)}/publish-package`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            expectedUpdatedAt: publishTarget.updatedAt,
            confirmName: confirmName.trim(),
            force: forcePublish,
            confirmForce: forcePublish ? confirmForce.trim() : undefined,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Unable to publish role package");
      }
      setBanner({
        type: "ok",
        text: `Published ${publishTarget.name} (${data.publishedSkillIds?.length ?? 0} skills updated to Live).`,
      });
      setPublishTarget(null);
      setDrawerRole(null);
      await loadRoles();
    } catch (err) {
      setBanner({
        type: "err",
        text: err instanceof Error ? err.message : "Publish failed",
      });
    } finally {
      setPublishing(false);
    }
  }

  const gapExportScope = tab === "areas" ? "areas" : tab === "skills" ? "skills" : "roles";
  const gapExportUrl = `/api/admin/coverage/gaps.csv?scope=${gapExportScope}`;

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Coverage" }]}
        title="Library coverage"
        description={`Track question readiness across roles, topic areas, and skills. Target: ${thresholds.targetPerDifficulty} per difficulty (minimum ${thresholds.minPerDifficulty}); Coding minimum ${thresholds.minCoding}. Candidate 30-day repeat exclusions are per user and do not reduce library coverage.`}
        actions={
          tab !== "ai" ? (
            <a href={gapExportUrl}>
              <Button variant="secondary" size="sm" className="gap-1.5">
                <Download className="h-4 w-4" />
                Download gap report
              </Button>
            </a>
          ) : undefined
        }
      />

      {banner && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm ${banner.type === "ok"
              ? "border-blue-200 bg-blue-50 text-blue-800"
              : "border-red-200 bg-red-50 text-red-700"
            }`}
        >
          {banner.text}
        </div>
      )}

      <HowThisWorks title="How coverage and readiness work">
        <p>
          <strong>Ready:</strong> Meets minimum eligible library questions across Easy, Medium, and Hard difficulties.
        </p>
        <p>
          <strong>Usable:</strong> Meets the minimum total and Medium question thresholds, but one or more difficulties are below target.
        </p>
        <p>
          <strong>Not ready:</strong> Below the minimum library threshold; assessments will rely heavily on AI generation. Note: candidate 30-day history exclusions are per-user and are not subtracted from library coverage counts.
        </p>
      </HowThisWorks>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-border pb-2">
        {(
          [
            ["roles", "Job titles"],
            ["areas", "Topic areas"],
            ["skills", "Skills"],
            ["ai", "AI dependency"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => switchTab(id)}
            className={`rounded-lg px-3.5 py-1.5 text-sm font-medium transition-colors ${tab === id
                ? "bg-blue-600 text-white"
                : "text-slate-600 hover:bg-slate-100"
              }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* ROLES TAB */}
      {tab === "roles" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 rounded-xl border border-border bg-white p-3.5">
            <select
              value={roleFilters.categoryId}
              onChange={(e) => {
                const n = { ...roleFilters, categoryId: e.target.value, areaId: "", page: 1 };
                setRoleFilters(n);
                void loadRoles(n);
              }}
              className="rounded-lg border border-border px-2.5 py-1.5 text-sm"
            >
              <option value="">All categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>

            <select
              value={roleFilters.areaId}
              onChange={(e) => {
                const n = { ...roleFilters, areaId: e.target.value, page: 1 };
                setRoleFilters(n);
                void loadRoles(n);
              }}
              className="rounded-lg border border-border px-2.5 py-1.5 text-sm"
            >
              <option value="">All areas</option>
              {areas
                .filter((a) => !roleFilters.categoryId || a.categoryId === roleFilters.categoryId)
                .map((a) => (
                  <option key={a.id} value={a.id}>{a.name}</option>
                ))}
            </select>

            <select
              value={roleFilters.flow}
              onChange={(e) => {
                const n = { ...roleFilters, flow: e.target.value, page: 1 };
                setRoleFilters(n);
                void loadRoles(n);
              }}
              className="rounded-lg border border-border px-2.5 py-1.5 text-sm"
            >
              <option value="ALL">All flows</option>
              <option value="BASIC_MCQ">Role-based MCQ</option>
              <option value="BASIC_SKILLS_MCQ">Skills-focused MCQ</option>
              <option value="CODING">Coding</option>
            </select>

            <select
              value={roleFilters.status}
              onChange={(e) => {
                const n = {
                  ...roleFilters,
                  status: e.target.value as typeof roleFilters.status,
                  page: 1,
                };
                setRoleFilters(n);
                void loadRoles(n);
              }}
              className="rounded-lg border border-border px-2.5 py-1.5 text-sm"
            >
              <option value="ALL">Active (Draft + Live)</option>
              <option value="LIVE">Live only</option>
              <option value="DRAFT">Draft only</option>
              <option value="ARCHIVED">Archived</option>
            </select>

            <select
              value={roleFilters.readiness}
              onChange={(e) => {
                const n = {
                  ...roleFilters,
                  readiness: e.target.value as typeof roleFilters.readiness,
                  page: 1,
                };
                setRoleFilters(n);
                void loadRoles(n);
              }}
              className="rounded-lg border border-border px-2.5 py-1.5 text-sm"
            >
              <option value="ALL">All states</option>
              <option value="READY">Ready</option>
              <option value="USABLE">Usable</option>
              <option value="NOT_READY">Not ready</option>
            </select>

            <select
              value={roleFilters.sort}
              onChange={(e) => {
                const n = { ...roleFilters, sort: e.target.value, page: 1 };
                setRoleFilters(n);
                void loadRoles(n);
              }}
              className="rounded-lg border border-border px-2.5 py-1.5 text-sm"
            >
              <option value="readiness">Sort: Readiness</option>
              <option value="name">Sort: Name</option>
              <option value="total">Sort: Total questions</option>
            </select>

            <input
              type="search"
              value={roleFilters.search}
              onChange={(e) => {
                const n = { ...roleFilters, search: e.target.value, page: 1 };
                setRoleFilters(n);
                void loadRoles(n);
              }}
              placeholder="Search role..."
              className="rounded-lg border border-border px-2.5 py-1.5 text-sm"
            />
          </div>

          <div className="overflow-x-auto rounded-xl border border-border bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-slate-50 text-xs font-medium text-text-muted">
                <tr>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Flow & Status</th>
                  <th className="px-4 py-3">Readiness</th>
                  <th className="px-4 py-3">Relevant MCQs (E / M / H)</th>
                  <th className="px-4 py-3">Area fallback</th>
                  <th className="px-4 py-3">Coding / Skills</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rolesLoading ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-text-muted">
                      Loading roles...
                    </td>
                  </tr>
                ) : rolesData.items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-text-muted">
                      No roles match the current filters.
                    </td>
                  </tr>
                ) : (
                  rolesData.items.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3">
                        <div className="font-medium text-text">{r.name}</div>
                        <div className="text-xs text-text-muted">{r.areaName}</div>
                      </td>
                      <td className="px-4 py-3 space-y-1">
                        <div className="text-xs text-slate-700">
                          {FLOW_LABELS[r.assessmentFlow as keyof typeof FLOW_LABELS] ??
                            r.assessmentFlow}
                        </div>
                        <StatusBadge publishStatus={r.publishStatus} active={r.active} />
                      </td>
                      <td className="px-4 py-3 space-y-1">
                        <ReadinessBadge state={r.state} />
                        {r.assessmentFlow === "CODING" && r.codingState && (
                          <div className="text-[11px] text-slate-600 space-y-0.5">
                            <div>MCQ: {COVERAGE_STATE_LABELS[r.mcqState]}</div>
                            <div>Coding: {COVERAGE_STATE_LABELS[r.codingState]}</div>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 space-y-1">
                        <DifficultyBar
                          label="E"
                          count={r.relevantMcq.easy}
                          min={thresholds.minPerDifficulty}
                          target={thresholds.targetPerDifficulty}
                        />
                        <DifficultyBar
                          label="M"
                          count={r.relevantMcq.medium}
                          min={thresholds.minMedium}
                          target={thresholds.targetPerDifficulty}
                        />
                        <DifficultyBar
                          label="H"
                          count={r.relevantMcq.hard}
                          min={thresholds.minPerDifficulty}
                          target={thresholds.targetPerDifficulty}
                        />
                      </td>
                      <td className="px-4 py-3 text-xs text-text-muted space-y-1">
                        <div className="font-medium text-slate-700">
                          +{r.areaFallbackOnlyMcq.total} fallback ({r.availableMcq.total} avail)
                        </div>
                        <div className="space-y-0.5" title="Estimated library share for N=10 / N=20 requested MCQs">
                          <div className="text-[10px] text-slate-500">Est. share (N=10 / 20)</div>
                          <LibraryShareMiniRow label="E" availableCount={r.availableMcq.easy} />
                          <LibraryShareMiniRow label="M" availableCount={r.availableMcq.medium} />
                          <LibraryShareMiniRow label="H" availableCount={r.availableMcq.hard} />
                        </div>
                        <div className="text-[10px]">
                          may include questions from other roles in the same area
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-text-muted space-y-0.5">
                        {r.assessmentFlow === "CODING" && (
                          <div className="space-y-0.5">
                            <div className="font-medium text-slate-800">
                              Coding (E/M/H): {r.relevantCoding.easy} / {r.relevantCoding.medium} / {r.relevantCoding.hard}
                            </div>
                            <div className="text-[11px] text-slate-600">
                              {r.roleSpecificCodingCount} role-specific · {r.genericLanguageCodingCount} generic language
                            </div>
                          </div>
                        )}
                        <div>
                          Skills: {r.liveSkillsCount} live
                          {r.draftSkillsCount > 0 ? `, ${r.draftSkillsCount} draft` : ""}
                        </div>
                        {r.waitingDraftMcqCount > 0 && (
                          <div>{r.waitingDraftMcqCount} MCQs behind draft skills</div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right space-y-1">
                        <div className="flex justify-end gap-2 text-xs">
                          <button
                            type="button"
                            onClick={() => openRoleDetail(r.id, false)}
                            className="text-brand-600 hover:underline font-medium"
                          >
                            Checklist
                          </button>
                          <Link
                            href={`/admin/questions?jobTitleId=${encodeURIComponent(r.id)}`}
                            className="text-slate-700 hover:underline"
                          >
                            Library
                          </Link>
                          <Link
                            href={`/admin/questions/new?jobTitleId=${encodeURIComponent(r.id)}`}
                            className="text-slate-700 hover:underline"
                          >
                            Add
                          </Link>
                        </div>
                        {canPublish && (r.publishStatus === "DRAFT" || r.draftSkillsCount > 0) && r.active && (
                          <div>
                            <button
                              type="button"
                              onClick={() => openRoleDetail(r.id, true)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
                            >
                              <Rocket className="h-3 w-3" />
                              Publish package
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between text-xs text-text-muted">
            <span>
              Showing {rolesData.items.length} of {rolesData.totalCount} roles (page{" "}
              {rolesData.page})
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={roleFilters.page <= 1 || rolesLoading}
                onClick={() => {
                  const n = { ...roleFilters, page: roleFilters.page - 1 };
                  setRoleFilters(n);
                  void loadRoles(n);
                }}
              >
                Previous
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={
                  rolesData.page * rolesData.pageSize >= rolesData.totalCount ||
                  rolesLoading
                }
                onClick={() => {
                  const n = { ...roleFilters, page: roleFilters.page + 1 };
                  setRoleFilters(n);
                  void loadRoles(n);
                }}
              >
                Next 50
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* TOPIC AREAS TAB */}
      {tab === "areas" && (
        <div className="overflow-x-auto rounded-xl border border-border bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-slate-50 text-xs font-medium text-text-muted">
              <tr>
                <th className="px-4 py-3">Topic area</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Readiness</th>
                <th className="px-4 py-3">Easy / Medium / Hard</th>
                <th className="px-4 py-3">Shortage to target ({thresholds.targetPerDifficulty})</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {initialAreas.map((a) => (
                <tr key={a.id}>
                  <td className="px-4 py-3 font-medium">{a.name}</td>
                  <td className="px-4 py-3">
                    <StatusBadge publishStatus={a.publishStatus} active={a.active} />
                  </td>
                  <td className="px-4 py-3">
                    <ReadinessBadge state={a.state} />
                  </td>
                  <td className="px-4 py-3 space-y-1">
                    <DifficultyBar label="E" count={a.counts.easy} min={thresholds.minPerDifficulty} target={thresholds.targetPerDifficulty} />
                    <DifficultyBar label="M" count={a.counts.medium} min={thresholds.minPerDifficulty} target={thresholds.targetPerDifficulty} />
                    <DifficultyBar label="H" count={a.counts.hard} min={thresholds.minPerDifficulty} target={thresholds.targetPerDifficulty} />
                  </td>
                  <td className="px-4 py-3 text-xs text-text-muted">
                    E: {a.shortage.easy} · M: {a.shortage.medium} · H: {a.shortage.hard}
                  </td>
                  <td className="px-4 py-3 text-right text-xs space-x-2">
                    <Link href={`/admin/questions?areaId=${encodeURIComponent(a.id)}`} className="text-brand-600 hover:underline">
                      Library
                    </Link>
                    <Link href={`/admin/questions/new?areaId=${encodeURIComponent(a.id)}`} className="text-slate-700 hover:underline">
                      Add
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* SKILLS TAB */}
      {tab === "skills" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-white p-3.5">
            <input
              type="search"
              value={skillFilters.search}
              onChange={(e) => {
                const n = { ...skillFilters, search: e.target.value, page: 1 };
                setSkillFilters(n);
                void loadSkills(n);
              }}
              placeholder="Search skill..."
              className="rounded-lg border border-border px-3 py-1.5 text-sm"
            />
            <label className="inline-flex items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                checked={skillFilters.onlyZero}
                onChange={(e) => {
                  const n = { ...skillFilters, onlyZero: e.target.checked, page: 1 };
                  setSkillFilters(n);
                  void loadSkills(n);
                }}
              />
              <span>Only zero questions</span>
            </label>
            <label className="inline-flex items-center gap-1.5 text-sm">
              <input
                type="checkbox"
                checked={skillFilters.usedByLiveRoles}
                onChange={(e) => {
                  const n = { ...skillFilters, usedByLiveRoles: e.target.checked, page: 1 };
                  setSkillFilters(n);
                  void loadSkills(n);
                }}
              />
              <span>Used by live roles</span>
            </label>
          </div>

          <div className="overflow-x-auto rounded-xl border border-border bg-white">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border bg-slate-50 text-xs font-medium text-text-muted">
                <tr>
                  <th className="px-4 py-3">Skill</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">MCQ (E / M / H)</th>
                  <th className="px-4 py-3">Coding</th>
                  <th className="px-4 py-3">Roles</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {skillsLoading ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-text-muted">
                      Loading skills...
                    </td>
                  </tr>
                ) : (
                  skillsData.items.map((s) => (
                    <tr key={s.id}>
                      <td className="px-4 py-3">
                        <Link href={`/admin/skills/${encodeURIComponent(s.id)}`} className="font-medium text-text hover:underline">
                          {s.name}
                        </Link>
                        {s.groupName && <div className="text-xs text-text-muted">{s.groupName}</div>}
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge publishStatus={s.publishStatus} active={s.active} />
                      </td>
                      <td className="px-4 py-3 text-xs tabular-nums">
                        {s.mcq.easy} / {s.mcq.medium} / {s.mcq.hard} (total {s.mcq.total})
                      </td>
                      <td className="px-4 py-3 text-xs tabular-nums">{s.codingTotal}</td>
                      <td className="px-4 py-3 text-xs text-text-muted">
                        {s.liveRolesCount} live · {s.draftRolesCount} draft
                      </td>
                      <td className="px-4 py-3 text-right text-xs space-x-2">
                        <Link href={`/admin/questions/generate?skillId=${encodeURIComponent(s.id)}`} className="text-brand-600 hover:underline">
                          Generate AI
                        </Link>
                        <Link href={`/admin/questions/new?skillId=${encodeURIComponent(s.id)}`} className="text-slate-700 hover:underline">
                          Add
                        </Link>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* AI DEPENDENCY TAB */}
      {tab === "ai" && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <p className="text-xs text-text-muted">
              Aggregate counts only. Rows with fewer than 5 assessments or fewer than 5 distinct users are hidden for privacy.
            </p>
            <select
              value={aiData.windowDays}
              disabled={aiLoading}
              onChange={(e) => void loadAi(Number(e.target.value))}
              className="rounded-lg border border-border bg-white px-3 py-1.5 text-sm"
            >
              <option value={7}>Last 7 days</option>
              <option value={30}>Last 30 days</option>
              <option value={90}>Last 90 days</option>
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <div className="rounded-xl border border-border bg-white p-4">
              <div className="text-xs text-text-muted">Assessments</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{aiData.overall.assessmentsCount}</div>
            </div>
            <div className="rounded-xl border border-border bg-white p-4">
              <div className="text-xs text-text-muted">AI-generated questions</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{aiData.overall.aiCount}</div>
            </div>
            <div className="rounded-xl border border-border bg-white p-4">
              <div className="text-xs text-text-muted">Library questions</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{aiData.overall.libraryCount}</div>
            </div>
            <div className="rounded-xl border border-border bg-white p-4">
              <div className="text-xs text-text-muted">AI share</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums">{aiData.overall.aiPercent}%</div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {[
              { title: "Top roles by AI questions", rows: aiData.topRoles },
              { title: "Top areas by AI questions", rows: aiData.topAreas },
            ].map((section) => (
              <div key={section.title} className="rounded-xl border border-border bg-white overflow-hidden">
                <div className="border-b border-border px-4 py-3 text-sm font-semibold">{section.title}</div>
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-text-muted border-b border-border">
                    <tr>
                      <th className="px-4 py-2.5">Name</th>
                      <th className="px-4 py-2.5">Assessments</th>
                      <th className="px-4 py-2.5">AI / Library</th>
                      <th className="px-4 py-2.5">AI %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {section.rows.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-4 py-6 text-center text-text-muted">
                          No assessments in this window.
                        </td>
                      </tr>
                    ) : (
                      section.rows.map((r) => (
                        <tr key={r.id}>
                          <td className="px-4 py-2.5 font-medium">{r.name}</td>
                          {r.hiddenForPrivacy ? (
                            <td colSpan={3} className="px-4 py-2.5 text-text-muted italic">
                              {r.privacyReason}
                            </td>
                          ) : (
                            <>
                              <td className="px-4 py-2.5 tabular-nums">{r.assessmentsCount}</td>
                              <td className="px-4 py-2.5 tabular-nums">
                                {r.aiCount} / {r.libraryCount}
                              </td>
                              <td className="px-4 py-2.5 tabular-nums">{r.aiPercent}%</td>
                            </>
                          )}
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ROLE DETAIL DRAWER */}
      {(drawerRole || drawerLoading) && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/30">
          <div className="h-full w-full max-w-xl overflow-y-auto bg-white p-6 shadow-xl space-y-5">
            <div className="flex items-start justify-between border-b border-border pb-4">
              <div>
                <h2 className="text-lg font-semibold">{drawerRole?.name ?? "Loading..."}</h2>
                <p className="text-xs text-text-muted">{drawerRole?.areaName}</p>
              </div>
              <button type="button" onClick={() => setDrawerRole(null)} className="rounded p-1 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            {drawerRole && (
              <div className="space-y-4 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <ReadinessBadge state={drawerRole.state} />
                  {drawerRole.assessmentFlow === "CODING" && drawerRole.codingState && (
                    <span className="text-xs text-slate-600">
                      MCQ mode: <strong>{COVERAGE_STATE_LABELS[drawerRole.mcqState]}</strong> · Coding mode: <strong>{COVERAGE_STATE_LABELS[drawerRole.codingState]}</strong>
                    </span>
                  )}
                  <StatusBadge publishStatus={drawerRole.publishStatus} active={drawerRole.active} />
                </div>
                <ul className="space-y-1.5 text-xs">
                  <li>Parent category & area LIVE: {drawerRole.categoryLive && drawerRole.areaLive ? "Yes" : "No"}</li>
                  <li>
                    LIVE library JDs: {drawerRole.liveLibraryJdCount}
                    {drawerRole.liveLibraryJdCount === 0 && (
                      <span className="text-text-muted"> — No LIVE library JD; role pool comes only from linked skills.</span>
                    )}
                  </li>
                  <li>Relevant MCQs: E {drawerRole.relevantMcq.easy} / M {drawerRole.relevantMcq.medium} / H {drawerRole.relevantMcq.hard}</li>
                  <li>Area fallback MCQs: +{drawerRole.areaFallbackOnlyMcq.total} (may include questions from other roles in the same area)</li>
                  <li>Available to candidates total: {drawerRole.availableMcq.total}</li>
                  <li>
                    <div className="mb-1 font-medium text-slate-700">Estimated library share (N=10 / N=20 requested MCQs):</div>
                    <div className="space-y-0.5 pl-1">
                      <LibraryShareMiniRow label="E" availableCount={drawerRole.availableMcq.easy} />
                      <LibraryShareMiniRow label="M" availableCount={drawerRole.availableMcq.medium} />
                      <LibraryShareMiniRow label="H" availableCount={drawerRole.availableMcq.hard} />
                    </div>
                  </li>
                  {drawerRole.assessmentFlow === "CODING" && (
                    <li className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 space-y-1">
                      <div className="font-medium text-slate-800">
                        Coding (E / M / H): {drawerRole.relevantCoding.easy} / {drawerRole.relevantCoding.medium} / {drawerRole.relevantCoding.hard} (total {drawerRole.relevantCoding.total})
                      </div>
                      <div>Role-specific coding questions: {drawerRole.roleSpecificCodingCount}</div>
                      <div>Generic language challenges shared by all roles (Python or JavaScript): {drawerRole.genericLanguageCodingCount}</div>
                      <div className="text-[11px] text-text-muted">The code runner supports only JavaScript and Python.</div>
                    </li>
                  )}
                  <li>Draft skills: {drawerRole.draftSkills.map((s) => s.name).join(", ") || "None"}</li>
                </ul>
                {drawerRole.reasons.length > 0 && (
                  <div className="rounded-lg border border-border bg-slate-50 p-3 text-xs space-y-1">
                    {drawerRole.reasons.map((rs) => (
                      <p key={rs}>{rs}</p>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap gap-2 pt-2">
                  <Link href={`/admin/job-titles/${encodeURIComponent(drawerRole.id)}`} className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline">
                    Open job title <ExternalLink className="h-3.5 w-3.5" />
                  </Link>
                  {canPublish && (drawerRole.publishStatus === "DRAFT" || drawerRole.draftSkillsCount > 0) && drawerRole.active && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => {
                        setPublishTarget(drawerRole);
                        setConfirmName("");
                        setForcePublish(false);
                        setConfirmForce("");
                      }}
                    >
                      Publish role package
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* PUBLISH ROLE PACKAGE DIALOG */}
      {publishTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form onSubmit={handlePublishPackage} className="w-full max-w-lg rounded-xl bg-white p-6 shadow-xl space-y-4">
            <h3 className="text-base font-semibold">Publish role package: {publishTarget.name}</h3>
            <div className="space-y-2 text-xs text-slate-700">
              <p>
                <strong>Before:</strong> {COVERAGE_STATE_LABELS[publishTarget.state]} (MCQ E {publishTarget.relevantMcq.easy} / M {publishTarget.relevantMcq.medium} / H {publishTarget.relevantMcq.hard}
                {publishTarget.assessmentFlow === "CODING" ? ` · Coding E ${publishTarget.relevantCoding.easy} / M ${publishTarget.relevantCoding.medium} / H ${publishTarget.relevantCoding.hard}` : ""})
                {" → "}
                <strong>After:</strong> {COVERAGE_STATE_LABELS[publishTarget.postPublishState]} (MCQ E {publishTarget.postPublishMcq.easy} / M {publishTarget.postPublishMcq.medium} / H {publishTarget.postPublishMcq.hard}
                {publishTarget.assessmentFlow === "CODING" ? ` · Coding E ${publishTarget.postPublishCoding.easy} / M ${publishTarget.postPublishCoding.medium} / H ${publishTarget.postPublishCoding.hard}` : ""})
              </p>
              {publishTarget.draftSkills.length > 0 && (
                <div className="rounded border border-border bg-slate-50 p-2.5 space-y-1">
                  <p className="font-medium">Draft skills that will go Live ({publishTarget.draftSkills.length}):</p>
                  <ul className="list-disc pl-4">
                    {publishTarget.draftSkills.map((s) => (
                      <li key={s.id}>
                        {s.name} (used by {s.otherRolesCount} other role{s.otherRolesCount === 1 ? "" : "s"})
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-text-muted">
                Note: Draft job descriptions ({publishTarget.waitingDraftJdCount}) and draft questions ({publishTarget.waitingDraftMcqCount}) are NOT published by this action.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-text-muted mb-1">
                Type <strong>{publishTarget.name}</strong> to confirm
              </label>
              <input
                type="text"
                required
                value={confirmName}
                onChange={(e) => setConfirmName(e.target.value)}
                className="w-full rounded-lg border border-border px-3 py-2 text-sm"
              />
            </div>

            {publishTarget.postPublishState === "NOT_READY" && (
              <div className="rounded-lg border border-blue-200 bg-surface p-3 space-y-2 text-xs text-slate-800">
                <label className="inline-flex items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={forcePublish}
                    onChange={(e) => setForcePublish(e.target.checked)}
                  />
                  <span>Force publish even though job title is Not ready</span>
                </label>
                {forcePublish && (
                  <input
                    type="text"
                    required
                    value={confirmForce}
                    onChange={(e) => setConfirmForce(e.target.value)}
                    placeholder='Type "PUBLISH ANYWAY"'
                    className="w-full rounded border border-blue-300 bg-white px-2.5 py-1.5 text-sm"
                  />
                )}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => setPublishTarget(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={publishing}>
                {publishing ? "Publishing..." : "Publish package"}
              </Button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
