"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, Menu } from "lucide-react";
import type { AdminRole } from "@/lib/admin/auth";
import { AdminSidebar } from "./AdminSidebar";
import { RoleBadge } from "./RoleBadge";
import { ToastProvider } from "./Toast";

export interface AdminShellProps {
  adminEmail: string;
  role: AdminRole;
  children: React.ReactNode;
}

export function AdminShell({ adminEmail, role, children }: AdminShellProps) {
  const [mobileOpen, setMobileOpen] = React.useState(false);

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
          <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-border bg-white/95 px-4 sm:px-6 lg:px-8 backdrop-blur-sm">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="rounded-lg border border-border bg-white p-2 text-text-muted hover:bg-surface hover:text-text lg:hidden"
                aria-label="Open navigation"
              >
                <Menu className="h-5 w-5" />
              </button>
              <span className="text-sm font-semibold text-text lg:hidden">
                Admin console
              </span>
            </div>

            <div className="flex items-center gap-3 sm:gap-4">
              <span className="hidden text-xs text-text-muted sm:inline-block">
                {adminEmail}
              </span>
              <RoleBadge role={role} />
              <Link
                href="/assessments"
                className="inline-flex items-center gap-1.5 rounded-input border border-border bg-white px-3 py-1.5 text-xs font-medium text-brand-600 hover:bg-brand-50 transition-colors"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Back to app</span>
              </Link>
            </div>
          </header>

          {/* Wide main workspace */}
          <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
            {children}
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}
