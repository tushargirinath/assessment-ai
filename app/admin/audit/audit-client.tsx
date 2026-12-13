"use client";

import { useState } from "react";
import Link from "next/link";
import { Download, ExternalLink, X } from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import { Button } from "@/components/ui/button";
import {
  AUDIT_FILTER_ACTIONS,
  AUDIT_FILTER_ENTITY_TYPES,
} from "@/lib/admin/auditLabels";
import type { AuditEntryDTO, AuditListResultDTO } from "@/lib/admin/services/audit";

interface AuditClientProps {
  initialData: AuditListResultDTO;
  adminOptions: Array<{ userId: string; label: string }>;
  initialFilters: {
    adminId: string;
    action: string;
    entityType: string;
    entityId: string;
    from: string;
    to: string;
  };
}

function formatDiffRows(
  beforeObj: unknown,
  afterObj: unknown
): Array<{ key: string; status: "changed" | "added" | "removed" | "same"; beforeVal: string; afterVal: string }> {
  const b =
    beforeObj && typeof beforeObj === "object" && !Array.isArray(beforeObj)
      ? (beforeObj as Record<string, unknown>)
      : beforeObj !== null && beforeObj !== undefined
        ? { value: beforeObj }
        : {};
  const a =
    afterObj && typeof afterObj === "object" && !Array.isArray(afterObj)
      ? (afterObj as Record<string, unknown>)
      : afterObj !== null && afterObj !== undefined
        ? { value: afterObj }
        : {};

  const keys = Array.from(new Set([...Object.keys(b), ...Object.keys(a)]));
  return keys.map((key) => {
    const hasB = Object.prototype.hasOwnProperty.call(b, key);
    const hasA = Object.prototype.hasOwnProperty.call(a, key);
    const bStr = hasB ? JSON.stringify(b[key]) : "—";
    const aStr = hasA ? JSON.stringify(a[key]) : "—";
    let status: "changed" | "added" | "removed" | "same" = "same";
    if (!hasB && hasA) status = "added";
    else if (hasB && !hasA) status = "removed";
    else if (bStr !== aStr) status = "changed";
    return { key, status, beforeVal: bStr, afterVal: aStr };
  });
}

export function AuditClient({
  initialData,
  adminOptions,
  initialFilters,
}: AuditClientProps) {
  const [filters, setFilters] = useState(initialFilters);
  const [items, setItems] = useState<AuditEntryDTO[]>(initialData.items);
  const [nextCursor, setNextCursor] = useState(initialData.nextCursor);
  const [cursorStack, setCursorStack] = useState<
    Array<{ createdAt: string; id: string } | null>
  >([]);
  const [currentCursor, setCurrentCursor] = useState<{
    createdAt: string;
    id: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<AuditEntryDTO | null>(null);

  function buildSearchParams(
    f: typeof filters,
    cursor?: { createdAt: string; id: string } | null
  ) {
    const params = new URLSearchParams();
    if (f.adminId) params.set("adminId", f.adminId);
    if (f.action) params.set("action", f.action);
    if (f.entityType) params.set("entityType", f.entityType);
    if (f.entityType && f.entityId.trim()) params.set("entityId", f.entityId.trim());
    if (f.from) params.set("from", f.from);
    if (f.to) params.set("to", f.to);
    if (cursor) {
      params.set("cursorCreatedAt", cursor.createdAt);
      params.set("cursorId", cursor.id);
    }
    return params;
  }

  async function fetchPage(
    f: typeof filters,
    cursor: { createdAt: string; id: string } | null,
    pushHistory: boolean
  ) {
    setLoading(true);
    setError(null);
    try {
      const qs = buildSearchParams(f, cursor).toString();
      const res = await fetch(`/api/admin/audit?${qs}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Unable to load audit log");
      if (pushHistory) {
        setCursorStack((prev) => [...prev, currentCursor]);
      }
      setCurrentCursor(cursor);
      setItems(data.items ?? []);
      setNextCursor(data.nextCursor ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load audit log");
    } finally {
      setLoading(false);
    }
  }

  function handleApply(e: React.FormEvent) {
    e.preventDefault();
    setCursorStack([]);
    void fetchPage(filters, null, false);
  }

  function handlePrev() {
    if (cursorStack.length === 0) return;
    const prev = cursorStack[cursorStack.length - 1];
    setCursorStack((s) => s.slice(0, -1));
    void fetchPage(filters, prev, false);
  }

  const exportUrl = `/api/admin/audit/export?${buildSearchParams(filters, null).toString()}`;

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Audit log" }]}
        title="Audit log"
        description="Immutable record of administrative actions. Maximum 90 days per query."
        actions={
          <a href={exportUrl}>
            <Button variant="secondary" size="sm" className="gap-2">
              <Download className="h-4 w-4" />
              Export CSV
            </Button>
          </a>
        }
      />

      <form
        onSubmit={handleApply}
        className="grid grid-cols-1 md:grid-cols-6 gap-3 rounded-xl border border-border bg-white p-4"
      >
        <div>
          <label className="block text-xs font-medium text-text-muted mb-1">Admin</label>
          <select
            value={filters.adminId}
            onChange={(e) => setFilters({ ...filters, adminId: e.target.value })}
            className="w-full rounded-lg border border-border px-2.5 py-2 text-sm"
          >
            <option value="">All admins</option>
            {adminOptions.map((a) => (
              <option key={a.userId} value={a.userId}>
                {a.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-text-muted mb-1">Action</label>
          <select
            value={filters.action}
            onChange={(e) => setFilters({ ...filters, action: e.target.value })}
            className="w-full rounded-lg border border-border px-2.5 py-2 text-sm"
          >
            <option value="">All actions</option>
            {AUDIT_FILTER_ACTIONS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-text-muted mb-1">Entity type</label>
          <select
            value={filters.entityType}
            onChange={(e) =>
              setFilters({
                ...filters,
                entityType: e.target.value,
                entityId: e.target.value ? filters.entityId : "",
              })
            }
            className="w-full rounded-lg border border-border px-2.5 py-2 text-sm"
          >
            <option value="">All types</option>
            {AUDIT_FILTER_ENTITY_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-xs font-medium text-text-muted mb-1">
            Entity ID (exact)
          </label>
          <input
            type="text"
            value={filters.entityId}
            disabled={!filters.entityType}
            onChange={(e) => setFilters({ ...filters, entityId: e.target.value })}
            placeholder={filters.entityType ? "Exact ID" : "Select type first"}
            className="w-full rounded-lg border border-border px-2.5 py-2 text-sm disabled:bg-slate-50"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-text-muted mb-1">From</label>
          <input
            type="date"
            value={filters.from}
            onChange={(e) => setFilters({ ...filters, from: e.target.value })}
            className="w-full rounded-lg border border-border px-2.5 py-2 text-sm"
          />
        </div>

        <div className="flex flex-col justify-between gap-2">
          <div>
            <label className="block text-xs font-medium text-text-muted mb-1">To</label>
            <input
              type="date"
              value={filters.to}
              onChange={(e) => setFilters({ ...filters, to: e.target.value })}
              className="w-full rounded-lg border border-border px-2.5 py-2 text-sm"
            />
          </div>
          <Button type="submit" size="sm" disabled={loading}>
            {loading ? "Loading..." : "Apply filters"}
          </Button>
        </div>
      </form>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="overflow-x-auto rounded-xl border border-border bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-slate-50 text-xs font-medium text-text-muted">
            <tr>
              <th className="px-4 py-3">Time</th>
              <th className="px-4 py-3">Admin</th>
              <th className="px-4 py-3">Action</th>
              <th className="px-4 py-3">Entity type</th>
              <th className="px-4 py-3">Entity</th>
              <th className="px-4 py-3">Summary</th>
              <th className="px-4 py-3 text-right">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {items.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-text-muted">
                  No audit entries match the current filters.
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr key={item.id} className="hover:bg-slate-50/60">
                  <td
                    className="px-4 py-3 whitespace-nowrap text-xs text-text-muted"
                    title={`${item.createdAt} (UTC)`}
                    suppressHydrationWarning
                  >
                    {new Date(item.createdAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-3 text-xs">{item.adminName}</td>
                  <td className="px-4 py-3 font-medium">{item.actionLabel}</td>
                  <td className="px-4 py-3 text-xs text-text-muted">
                    {item.entityTypeLabel}
                  </td>
                  <td className="px-4 py-3 max-w-xs truncate">
                    {item.entityName ?? "—"}
                  </td>
                  <td className="px-4 py-3 max-w-sm truncate text-xs text-text-muted">
                    {item.summary}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setSelected(item)}
                      className="text-brand-600 hover:underline text-xs font-medium"
                    >
                      Inspect
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={cursorStack.length === 0 || loading}
          onClick={handlePrev}
        >
          Previous
        </Button>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!nextCursor || loading}
          onClick={() => nextCursor && fetchPage(filters, nextCursor, true)}
        >
          Next 50
        </Button>
      </div>

      {selected && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/30"
          role="dialog"
          aria-modal="true"
        >
          <div className="h-full w-full max-w-2xl overflow-y-auto bg-white p-6 shadow-xl space-y-5">
            <div className="flex items-start justify-between border-b border-border pb-4">
              <div>
                <h2 className="text-lg font-semibold text-text">
                  {selected.actionLabel}
                </h2>
                <p className="text-xs text-text-muted" suppressHydrationWarning>
                  {selected.adminName} · {new Date(selected.createdAt).toLocaleString()} (
                  {selected.createdAt})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="rounded p-1 hover:bg-slate-100"
                aria-label="Close drawer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="rounded bg-slate-100 px-2.5 py-1 text-xs font-medium">
                {selected.entityTypeLabel}
              </span>
              <span className="text-text">{selected.entityName ?? "—"}</span>
              {selected.entityHref && (
                <Link
                  href={selected.entityHref}
                  className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline"
                >
                  Open record
                  <ExternalLink className="h-3.5 w-3.5" />
                </Link>
              )}
            </div>

            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-text">Changes</h3>
              <div className="divide-y divide-border rounded-lg border border-border text-xs">
                {formatDiffRows(selected.before, selected.after).length === 0 ? (
                  <div className="p-4 text-text-muted">No payload recorded.</div>
                ) : (
                  formatDiffRows(selected.before, selected.after).map((row) => (
                    <div
                      key={row.key}
                      className={`grid grid-cols-12 gap-2 p-3 ${
                        row.status !== "same" ? "bg-amber-50/70" : ""
                      }`}
                    >
                      <div className="col-span-3 font-medium break-all">
                        {row.key}
                        {row.status !== "same" && (
                          <span className="ml-1.5 inline-block rounded border border-amber-300 bg-amber-100 px-1 text-[10px] font-semibold uppercase text-amber-900">
                            {row.status}
                          </span>
                        )}
                      </div>
                      <div className="col-span-4 break-all text-text-muted">
                        <span className="block text-[10px] uppercase">Before</span>
                        {row.beforeVal}
                      </div>
                      <div className="col-span-5 break-all text-text">
                        <span className="block text-[10px] uppercase text-text-muted">
                          After
                        </span>
                        {row.afterVal}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
