"use client";

import * as React from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";
import { StatusBadge } from "@/components/admin/StatusBadge";
import type { AdminJobTitleQuestionsResult } from "@/lib/admin/dto/questions";
import { DIFFICULTY_LABELS, QUESTION_KIND_LABELS } from "@/lib/labels";

export interface JobTitleQuestionsTabProps {
  jobTitleId: string;
  initialData: AdminJobTitleQuestionsResult;
}

export function JobTitleQuestionsTab({
  jobTitleId,
  initialData,
}: JobTitleQuestionsTabProps) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-card border border-border bg-white p-4">
        <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
          <span>
            <strong>Total:</strong> {initialData.items.length}
          </span>
          <span>
            <strong>MCQ:</strong> {initialData.countsByKind.MCQ}
          </span>
          <span>
            <strong>Coding:</strong> {initialData.countsByKind.CODING}
          </span>
          <span>
            <strong>Easy:</strong> {initialData.countsByDifficulty.EASY}
          </span>
          <span>
            <strong>Medium:</strong> {initialData.countsByDifficulty.MEDIUM}
          </span>
          <span>
            <strong>Hard:</strong> {initialData.countsByDifficulty.HARD}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href={`/admin/imports?kind=MCQ&jobTitleId=${encodeURIComponent(jobTitleId)}`}
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-3 py-1.5 text-xs font-medium text-text hover:bg-slate-50"
          >
            Import
          </Link>
          <Link
            href={`/admin/questions?jobTitleId=${encodeURIComponent(jobTitleId)}`}
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-white px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50"
          >
            <span>Open in Question library</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>

      {initialData.items.length === 0 ? (
        <div className="rounded-card border border-border bg-white p-8 text-center text-sm text-slate-500">
          No questions linked directly or via this job title&apos;s skills yet.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-card border border-border bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-border bg-slate-50 text-xs font-medium text-slate-600">
              <tr>
                <th className="px-4 py-3">Question</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Difficulty</th>
                <th className="px-4 py-3">Link source</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Skills</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {initialData.items.map((item) => (
                <tr key={`${item.kind}-${item.id}`} className="hover:bg-slate-50">
                  <td className="px-4 py-3 max-w-md">
                    <Link
                      href={`/admin/questions/${item.id}?kind=${item.kind}`}
                      className="font-medium text-blue-700 hover:underline line-clamp-2"
                    >
                      {item.titleOrText}
                    </Link>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {QUESTION_KIND_LABELS[item.kind]}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {DIFFICULTY_LABELS[item.difficulty]}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                        item.linkSource === "DIRECT"
                          ? "bg-blue-50 text-blue-700"
                          : "bg-slate-100 text-slate-700"
                      }`}
                    >
                      {item.linkSource === "DIRECT" ? "Direct" : "Via skill"}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge
                      publishStatus={item.publishStatus}
                      active={item.active}
                    />
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    {item.skills
                      .slice(0, 3)
                      .map((s) => s.name)
                      .join(", ")}
                    {item.skills.length > 3
                      ? ` +${item.skills.length - 3}`
                      : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
