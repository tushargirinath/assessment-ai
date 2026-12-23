"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  Briefcase,
  ClipboardList,
  FileText,
  FolderTree,
  HelpCircle,
  KeyRound,
  LayoutDashboard,
  Shield,
  Tags,
  Upload,
  X,
} from "lucide-react";
import type { AdminRole } from "@/lib/admin/auth";

interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  matchExact?: boolean;
}

interface NavGroup {
  heading: string;
  fullAdminOnly?: boolean;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    heading: "Overview",
    items: [
      { label: "Dashboard", href: "/admin", icon: LayoutDashboard, matchExact: true },
      { label: "Coverage", href: "/admin/coverage", icon: BarChart3 },
    ],
  },
  {
    heading: "Catalog",
    items: [
      { label: "Categories and areas", href: "/admin/categories", icon: FolderTree },
      { label: "Job titles", href: "/admin/job-titles", icon: Briefcase },
      { label: "Skills", href: "/admin/skills", icon: Tags },
    ],
  },
  {
    heading: "Content",
    items: [
      { label: "Question library", href: "/admin/questions", icon: HelpCircle },
      {
        label: "Job descriptions",
        href: "/admin/job-titles?hasJd=true",
        icon: FileText,
        matchExact: true,
      },
      { label: "Import", href: "/admin/imports", icon: Upload },
    ],
  },
  {
    heading: "Governance",
    fullAdminOnly: true,
    items: [
      { label: "Audit log", href: "/admin/audit", icon: ClipboardList },
      { label: "Admins", href: "/admin/admins", icon: Shield },
      { label: "Security", href: "/admin/security/setup", icon: KeyRound },
    ],
  },
];

export interface AdminSidebarProps {
  role: AdminRole;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function AdminSidebar({
  role,
  mobileOpen,
  onCloseMobile,
}: AdminSidebarProps) {
  const pathname = usePathname();

  const visibleGroups = NAV_GROUPS.filter(
    (g) => !g.fullAdminOnly || role === "ADMIN_FULL"
  );

  const navContent = (
    <div className="flex h-full flex-col bg-white">
      <div className="flex h-16 items-center justify-between border-b border-border px-5">
        <Link
          href="/admin"
          onClick={onCloseMobile}
          className="flex items-center gap-2.5"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-600 text-white font-bold text-lg">
            A
          </span>
          <div className="flex flex-col">
            <span className="text-sm font-semibold text-text leading-tight">
              Assessment AI
            </span>
            <span className="text-[11px] font-medium text-brand-600 leading-tight">
              Admin console
            </span>
          </div>
        </Link>
        <button
          type="button"
          onClick={onCloseMobile}
          className="rounded-md p-1.5 text-text-muted hover:bg-slate-100 hover:text-text xl:hidden"
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav
        aria-label="Admin navigation"
        className="flex-1 space-y-5 overflow-y-auto px-3 py-4"
      >
        {visibleGroups.map((group) => (
          <div key={group.heading} className="space-y-1">
            <div className="px-3 text-xs font-semibold text-slate-500">
              {group.heading}
            </div>
            {group.items.map((item) => {
              const baseHref = item.href.split("?")[0];
              const isActive = item.matchExact
                ? pathname === item.href
                : pathname === baseHref || pathname.startsWith(`${baseHref}/`);
              const Icon = item.icon;

              return (
                <Link
                  key={item.label}
                  href={item.href}
                  onClick={onCloseMobile}
                  className={`flex items-center gap-3 rounded-input px-3 py-2 text-sm font-medium transition-colors ${
                    isActive
                      ? "bg-brand-50 text-brand-700 border border-brand-100"
                      : "text-text-muted hover:bg-surface hover:text-text border border-transparent"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      isActive ? "text-brand-600" : "text-slate-400"
                    }`}
                  />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
    </div>
  );

  return (
    <>
      {/* Desktop sidebar (visible at 1280px+; collapses on 1024px tablet & mobile) */}
      <aside className="hidden xl:flex xl:w-64 xl:shrink-0 xl:flex-col xl:border-r xl:border-border xl:bg-white">
        {navContent}
      </aside>

      {/* Tablet & mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex xl:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 flex w-72 max-w-[80vw] flex-col border-r border-border bg-white shadow-xl">
            {navContent}
          </aside>
        </div>
      )}
    </>
  );
}
