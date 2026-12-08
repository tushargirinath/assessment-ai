import { ShieldCheck, UserPlus } from "lucide-react";
import type { AdminRole } from "@/lib/admin/auth";

export function RoleBadge({ role }: { role: AdminRole }) {
  if (role === "ADMIN_FULL") {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-xs font-medium text-blue-700">
        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Full admin</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 border border-slate-200 px-2.5 py-0.5 text-xs font-medium text-slate-700">
      <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
      <span>Add-only admin</span>
    </span>
  );
}
