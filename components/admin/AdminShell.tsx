"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowLeft, ChevronRight, Menu, Search, X } from "lucide-react";
import type { AdminRole } from "@/lib/admin/auth";
import type { AdminGlobalSearchItem } from "@/app/api/admin/search/route";
import { AdminSidebar } from "./AdminSidebar";
import { RoleBadge } from "./RoleBadge";
import { StatusBadge } from "./StatusBadge";
import { ToastProvider } from "./Toast";

export interface AdminShellProps {
  adminEmail: string;
  role: AdminRole;
  children: React.ReactNode;
}

const SEGMENT_LABELS: Record<string, string> = {
  admin: "Dashboard",
  coverage: "Coverage",
  categories: "Categories and areas",
  areas: "Areas",
  "job-titles": "Job titles",
  "job-descriptions": "Job descriptions",
  skills: "Skills",
  questions: "Question library",
  generate: "AI generate",
  imports: "Import",
  audit: "Audit log",
  admins: "Admins",
  security: "Security",
  setup: "Two-step sign-in",
  verify: "Verify sign-in",
  new: "New",
};

function buildTopBreadcrumbs(pathname: string): Array<{ label: string; href?: string }> {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length <= 1) {
    return [{ label: "Dashboard" }];
  }
  const crumbs: Array<{ label: string; href?: string }> = [];
  let acc = "";
  segments.forEach((seg, idx) => {
    acc += `/${seg}`;
    const isLast = idx === segments.length - 1;
    const label = SEGMENT_LABELS[seg] ?? (seg.length > 24 ? `${seg.slice(0, 20)}...` : seg);
    crumbs.push({
      label,
      href: isLast ? undefined : acc,
    });
  });
  return crumbs;
}

export function AdminShell({ adminEmail, role, children }: AdminShellProps) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = React.useState(false);

  const [searchOpen, setSearchOpen] = React.useState(false);
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<AdminGlobalSearchItem[]>([]);
  const [searching, setSearching] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement>(null);

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setSearchOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  React.useEffect(() => {
    if (searchOpen) {
      setTimeout(() => inputRef.current?.focus(), 20);
    } else {
      setQuery("");
      setResults([]);
    }
  }, [searchOpen]);

  React.useEffect(() => {
    if (!searchOpen) return;
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(
          `/api/admin/search?q=${encodeURIComponent(trimmed)}`
        );
        if (res.ok) {
          const data = await res.json();
          setResults(data.items ?? []);
        }
      } catch {
        // ignore transient network errors
      } finally {
        setSearching(false);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [query, searchOpen]);

  const breadcrumbs = buildTopBreadcrumbs(pathname);

  return (
    <ToastProvider>
      <div className="flex min-h-screen bg-surface text-text font-sans">
        <AdminSidebar
          role={role}
          mobileOpen={mobileOpen}
          onCloseMobile={() => setMobileOpen(false)}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          {/* Admin Top Bar */}
          <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-3 border-b border-border bg-white/95 px-4 sm:px-6 lg:px-8 backdrop-blur-sm">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="rounded-lg border border-border bg-white p-2 text-text-muted hover:bg-surface hover:text-text xl:hidden"
                aria-label="Open navigation"
              >
                <Menu className="h-5 w-5" />
              </button>
              <nav
                aria-label="Top bar breadcrumb"
                className="hidden sm:flex items-center gap-1.5 text-xs text-slate-600 truncate"
              >
                {breadcrumbs.map((b, idx) => (
                  <React.Fragment key={`${b.label}-${idx}`}>
                    {idx > 0 && (
                      <ChevronRight
                        className="h-3.5 w-3.5 shrink-0 text-slate-400"
                        aria-hidden="true"
                      />
                    )}
                    {b.href ? (
                      <Link
                        href={b.href}
                        className="hover:text-blue-600 transition-colors truncate"
                      >
                        {b.label}
                      </Link>
                    ) : (
                      <span className="font-semibold text-slate-900 truncate">
                        {b.label}
                      </span>
                    )}
                  </React.Fragment>
                ))}
              </nav>
            </div>

            <div className="flex items-center gap-2.5 sm:gap-3">
              <button
                type="button"
                onClick={() => setSearchOpen(true)}
                aria-label="Global search"
                className="inline-flex items-center gap-2 rounded-input border border-border bg-surface px-3 py-1.5 text-xs text-slate-600 hover:border-blue-300 hover:text-slate-900 transition-colors"
              >
                <Search className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
                <span className="hidden md:inline">Search catalog...</span>
                <kbd className="hidden md:inline rounded border border-border bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                  Ctrl+K
                </kbd>
              </button>

              <span className="hidden text-xs text-text-muted lg:inline-block truncate max-w-[180px]">
                {adminEmail}
              </span>
              <RoleBadge role={role} />
              <Link
                href="/assessments"
                className="inline-flex items-center gap-1.5 rounded-input border border-border bg-white px-3 py-1.5 text-xs font-medium text-brand-600 hover:bg-brand-50 transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Back to app</span>
              </Link>
            </div>
          </header>

          {/* Wide main workspace */}
          <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            {children}
          </main>
        </div>
      </div>

      {/* Global Search Modal (Ctrl+K) */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/40 p-4 pt-20 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="Global admin search"
        >
          <div className="w-full max-w-lg rounded-card border border-border bg-white shadow-xl overflow-hidden">
            <div className="flex items-center gap-2 border-b border-border px-4 py-3">
              <Search className="h-4 w-4 text-slate-400" aria-hidden="true" />
              <input
                ref={inputRef}
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search job titles, skills, or questions..."
                className="flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label="Close search"
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto p-2">
              {!query.trim() ? (
                <p className="px-3 py-6 text-center text-xs text-slate-500">
                  Type to search across job titles, skills, and questions.
                </p>
              ) : searching ? (
                <p className="px-3 py-6 text-center text-xs text-slate-500">
                  Searching...
                </p>
              ) : results.length === 0 ? (
                <p className="px-3 py-6 text-center text-xs text-slate-500">
                  No matching job titles, skills, or questions found.
                </p>
              ) : (
                <ul className="divide-y divide-border">
                  {results.map((item) => (
                    <li key={`${item.type}-${item.id}`}>
                      <Link
                        href={item.href}
                        onClick={() => setSearchOpen(false)}
                        className="flex w-full items-center justify-between gap-3 rounded-input px-3 py-2.5 text-left hover:bg-surface transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-medium text-blue-600">
                            {item.typeLabel}
                          </div>
                          <div className="truncate text-sm font-medium text-slate-900">
                            {item.title}
                          </div>
                        </div>
                        <StatusBadge
                          publishStatus={item.status}
                          active={item.active}
                        />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </ToastProvider>
  );
}
