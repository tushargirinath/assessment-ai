"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  Briefcase,
  ClipboardList,
  FolderTree,
  HelpCircle,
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
  fullAdminOnly?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { label: "Dashboard", href: "/admin", icon: LayoutDashboard },
  { label: "Coverage", href: "/admin/coverage", icon: BarChart3 },
  { label: "Categories and areas", href: "/admin/categories", icon: FolderTree },
  { label: "Job titles", href: "/admin/job-titles", icon: Briefcase },
  { label: "Skills", href: "/admin/skills", icon: Tags },
  { label: "Question library", href: "/admin/questions", icon: HelpCircle },
  { label: "Imports", href: "/admin/imports", icon: Upload },
  { label: "Audit log", href: "/admin/audit", icon: ClipboardList, fullAdminOnly: true },
  { label: "Admins", href: "/admin/admins", icon: Shield, fullAdminOnly: true },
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

  const visibleItems = NAV_ITEMS.filter(
    (item) => !item.fullAdminOnly || role === "ADMIN_FULL"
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
          className="rounded-md p-1.5 text-text-muted hover:bg-slate-100 hover:text-text lg:hidden"
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav aria-label="Admin navigation" className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {visibleItems.map((item) => {
          const isActive =
            item.href === "/admin"
              ? pathname === "/admin"
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
          const Icon = item.icon;

          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onCloseMobile}
              className={`flex items-center gap-3 rounded-input px-3 py-2.5 text-sm font-medium transition-colors ${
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
      </nav>
    </div>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-border lg:bg-white">
        {navContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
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
