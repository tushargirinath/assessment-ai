"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { Skeleton } from "@/components/ui/skeleton";

export interface DataTableColumn<T> {
  key: string;
  header: string;
  align?: "left" | "right";
  className?: string;
  render: (row: T) => React.ReactNode;
}

export interface DataTableProps<T> {
  rows: T[];
  columns: DataTableColumn<T>[];
  rowKey: (row: T) => string;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
  page?: number;
  pageSize?: number;
  total?: number;
  onPageChange?: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: number[];
  ariaLabel?: string;
}

export function DataTable<T>({
  rows,
  columns,
  rowKey,
  loading = false,
  error = null,
  onRetry,
  emptyTitle = "No items found",
  emptyDescription = "Try adjusting your search or filters.",
  emptyActionLabel,
  onEmptyAction,
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [25, 50],
  ariaLabel = "Data table",
}: DataTableProps<T>) {
  if (error) {
    return (
      <div className="rounded-card border border-border bg-white p-6">
        <ErrorState description={error} onRetry={onRetry} />
      </div>
    );
  }

  if (loading) {
    return (
      <div className="rounded-card border border-border bg-white overflow-hidden">
        <div className="border-b border-border bg-surface px-4 py-3">
          <Skeleton className="h-4 w-48" />
        </div>
        <div className="divide-y divide-border p-4 space-y-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="flex items-center gap-4 pt-2">
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-4 w-24" />
              <Skeleton className="h-4 w-20" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="rounded-card border border-border bg-white p-8">
        <EmptyState
          title={emptyTitle}
          description={emptyDescription}
          actionLabel={emptyActionLabel}
          onAction={onEmptyAction}
        />
      </div>
    );
  }

  const totalPages =
    page !== undefined && pageSize !== undefined && total !== undefined
      ? Math.max(1, Math.ceil(total / Math.max(1, pageSize)))
      : 1;

  return (
    <div className="rounded-card border border-border bg-white overflow-hidden">
      <div className="overflow-x-auto">
        <table aria-label={ariaLabel} className="w-full text-left text-sm">
          <thead className="sticky top-0 z-10 border-b border-border bg-surface text-xs font-medium text-slate-600">
            <tr>
              {columns.map((col) => (
                <th
                  key={col.key}
                  scope="col"
                  className={`px-4 py-3 ${
                    col.align === "right" ? "text-right" : "text-left"
                  } ${col.className ?? ""}`}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border tabular-nums">
            {rows.map((row) => (
              <tr
                key={rowKey(row)}
                className="hover:bg-surface/70 transition-colors"
              >
                {columns.map((col) => (
                  <td
                    key={col.key}
                    className={`px-4 py-3.5 align-middle ${
                      col.align === "right" ? "text-right" : "text-left"
                    } ${col.className ?? ""}`}
                  >
                    {col.render(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {page !== undefined &&
        pageSize !== undefined &&
        total !== undefined &&
        onPageChange && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface/60 px-4 py-3 text-xs text-slate-600">
            <div className="tabular-nums">
              Showing{" "}
              <span className="font-medium text-slate-900">
                {(page - 1) * pageSize + 1}
              </span>{" "}
              to{" "}
              <span className="font-medium text-slate-900">
                {Math.min(page * pageSize, total)}
              </span>{" "}
              of <span className="font-medium text-slate-900">{total}</span>
            </div>
            <div className="flex items-center gap-3">
              {onPageSizeChange && (
                <label className="inline-flex items-center gap-1.5">
                  <span>Rows</span>
                  <select
                    aria-label="Rows per page"
                    value={pageSize}
                    onChange={(e) =>
                      onPageSizeChange(
                        Math.min(50, Number.parseInt(e.target.value, 10) || 25)
                      )
                    }
                    className="h-8 rounded-input border border-border bg-white px-2 text-xs text-slate-900"
                  >
                    {pageSizeOptions.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => onPageChange(page - 1)}
                  aria-label="Previous page"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-input border border-border bg-white text-slate-700 hover:bg-surface disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                </button>
                <span className="px-2 tabular-nums">
                  Page {page} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => onPageChange(page + 1)}
                  aria-label="Next page"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-input border border-border bg-white text-slate-700 hover:bg-surface disabled:opacity-40"
                >
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        )}
    </div>
  );
}
