"use client";

import { useState } from "react";
import { AlertTriangle, Plus, Shield, UserCheck, UserX } from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import { Button } from "@/components/ui/button";
import type { AdminListItemDTO } from "@/lib/admin/services/admins";
import type { AdminRole } from "@/lib/admin/auth";

export function AdminsClient({
  initialItems,
  currentAdminUserId,
}: {
  initialItems: AdminListItemDTO[];
  currentAdminUserId: string;
}) {
  const [items, setItems] = useState<AdminListItemDTO[]>(initialItems);
  const [roleFilter, setRoleFilter] = useState<"ALL" | "ADMIN_FULL" | "ADMIN_ADD_ONLY">("ALL");
  const [statusFilter, setStatusFilter] = useState<"ALL" | "ACTIVE" | "DISABLED">("ALL");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // Add admin form state
  const [showAdd, setShowAdd] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [newName, setNewName] = useState("");
  const [newRole, setNewRole] = useState<AdminRole>("ADMIN_ADD_ONLY");
  const [confirmAddEmail, setConfirmAddEmail] = useState("");
  const [adding, setAdding] = useState(false);
  const [reenableHintId, setReenableHintId] = useState<string | null>(null);

  // Edit / confirm modal state
  const [editing, setEditing] = useState<{
    item: AdminListItemDTO;
    nextRole: AdminRole;
    nextActive: boolean;
  } | null>(null);
  const [confirmEditEmail, setConfirmEditEmail] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  async function refresh(r = roleFilter, s = statusFilter) {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ role: r, status: s }).toString();
      const res = await fetch(`/api/admin/admins?${qs}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Unable to load admins");
      setItems(data.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load admins");
    } finally {
      setLoading(false);
    }
  }

  async function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    setAdding(true);
    setError(null);
    setToast(null);
    setReenableHintId(null);
    try {
      const res = await fetch("/api/admin/admins", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: newEmail.trim(),
          name: newName.trim() || null,
          role: newRole,
          confirmEmail: newRole === "ADMIN_FULL" ? confirmAddEmail.trim() : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.canReenable && data.existingAdminId) {
          setReenableHintId(data.existingAdminId);
        }
        throw new Error(data.error || "Unable to add admin");
      }
      setShowAdd(false);
      setNewEmail("");
      setNewName("");
      setNewRole("ADMIN_ADD_ONLY");
      setConfirmAddEmail("");
      setToast(`Added ${data.email}.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to add admin");
    } finally {
      setAdding(false);
    }
  }

  async function submitUpdate(
    item: AdminListItemDTO,
    nextRole: AdminRole,
    nextActive: boolean,
    confirmEmail?: string
  ) {
    setSavingEdit(true);
    setError(null);
    setToast(null);
    try {
      const res = await fetch(`/api/admin/admins/${encodeURIComponent(item.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: nextRole,
          isActive: nextActive,
          expectedRole: item.role,
          expectedIsActive: item.isActive,
          confirmEmail,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Unable to update admin");
      setEditing(null);
      setConfirmEditEmail("");
      setReenableHintId(null);
      setToast(`Updated ${item.email}.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update admin");
    } finally {
      setSavingEdit(false);
    }
  }

  const requiresTypedEmail = Boolean(
    editing &&
      editing.item.role === "ADMIN_FULL" &&
      editing.item.isActive &&
      (editing.nextRole !== "ADMIN_FULL" || !editing.nextActive)
  );

  return (
    <div className="space-y-6">
      <PageHeader
        breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Admins" }]}
        title="Admins"
        description="Manage administrator roles and access. Effects are immediate."
        actions={
          <Button size="sm" onClick={() => setShowAdd((v) => !v)} className="gap-1.5">
            <Plus className="h-4 w-4" />
            Add admin
          </Button>
        }
      />

      {/* Persistent notice */}
      <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0 text-amber-700" />
        <div>
          <p className="font-medium">Email confirmation must be enabled in production</p>
          <p className="text-xs text-amber-800 mt-0.5">
            Only users with a confirmed Supabase Auth email can be added as admins. Verify{" "}
            <a
              href="https://supabase.com/dashboard/project/_/auth/providers"
              target="_blank"
              rel="noreferrer"
              className="underline font-medium"
            >
              Supabase Authentication → Providers → Email
            </a>{" "}
            has &ldquo;Confirm email&rdquo; turned on.
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
          {reenableHintId && (
            <button
              type="button"
              onClick={() => {
                const target = items.find((i) => i.id === reenableHintId);
                if (target) {
                  void submitUpdate(target, target.role, true);
                }
              }}
              className="ml-2 underline font-medium"
            >
              Re-enable now
            </button>
          )}
        </div>
      )}
      {toast && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          {toast}
        </div>
      )}

      {showAdd && (
        <form
          onSubmit={handleAdd}
          className="rounded-xl border border-border bg-white p-5 space-y-4 max-w-xl"
        >
          <h2 className="text-sm font-semibold text-text">Add administrator</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-text-muted mb-1">
                Email address
              </label>
              <input
                type="email"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="person@company.com"
                className="w-full rounded-lg border border-border px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-text-muted mb-1">
                Name (optional)
              </label>
              <input
                type="text"
                maxLength={80}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Display name"
                className="w-full rounded-lg border border-border px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-text-muted mb-1">Role</label>
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as AdminRole)}
              className="w-full rounded-lg border border-border px-3 py-2 text-sm"
            >
              <option value="ADMIN_ADD_ONLY">Add-only admin</option>
              <option value="ADMIN_FULL">Full admin</option>
            </select>
          </div>

          {newRole === "ADMIN_FULL" && (
            <div>
              <label className="block text-xs font-medium text-text-muted mb-1">
                Type the email address again to confirm Full admin access
              </label>
              <input
                type="email"
                required
                value={confirmAddEmail}
                onChange={(e) => setConfirmAddEmail(e.target.value)}
                placeholder={newEmail || "person@company.com"}
                className="w-full rounded-lg border border-border px-3 py-2 text-sm"
              />
            </div>
          )}

          <div className="flex items-center gap-2">
            <Button type="submit" size="sm" disabled={adding}>
              {adding ? "Adding..." : "Add admin"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setShowAdd(false)}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <select
          value={roleFilter}
          onChange={(e) => {
            const v = e.target.value as typeof roleFilter;
            setRoleFilter(v);
            void refresh(v, statusFilter);
          }}
          className="rounded-lg border border-border bg-white px-3 py-1.5 text-sm"
        >
          <option value="ALL">All roles</option>
          <option value="ADMIN_FULL">Full admin</option>
          <option value="ADMIN_ADD_ONLY">Add-only admin</option>
        </select>

        <select
          value={statusFilter}
          onChange={(e) => {
            const v = e.target.value as typeof statusFilter;
            setStatusFilter(v);
            void refresh(roleFilter, v);
          }}
          className="rounded-lg border border-border bg-white px-3 py-1.5 text-sm"
        >
          <option value="ALL">All statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="DISABLED">Disabled</option>
        </select>
      </div>

      {/* Table */}
      <div className="overflow-x-auto rounded-xl border border-border bg-white">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-border bg-slate-50 text-xs font-medium text-text-muted">
            <tr>
              <th className="px-4 py-3">Email</th>
              <th className="px-4 py-3">Name</th>
              <th className="px-4 py-3">Role</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Created</th>
              <th className="px-4 py-3">Last activity</th>
              <th className="px-4 py-3">Drafts</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {loading ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-text-muted">
                  Loading...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-8 text-center text-text-muted">
                  No admins match the current filters.
                </td>
              </tr>
            ) : (
              items.map((item) => {
                const isSelf = item.userId === currentAdminUserId;
                return (
                  <tr key={item.id}>
                    <td className="px-4 py-3 font-medium">
                      {item.email}
                      {isSelf && (
                        <span className="ml-2 rounded bg-brand-50 px-1.5 py-0.5 text-[10px] font-semibold text-brand-700">
                          You
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-text-muted">{item.name ?? "—"}</td>
                    <td className="px-4 py-3">
                      {item.role === "ADMIN_FULL" ? "Full admin" : "Add-only admin"}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                          item.isActive
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-slate-100 text-slate-600"
                        }`}
                      >
                        {item.isActive ? "Active" : "Disabled"}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-text-muted" suppressHydrationWarning>
                      {new Date(item.createdAt).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-3 text-xs text-text-muted" suppressHydrationWarning>
                      {item.lastActivityAt
                        ? new Date(item.lastActivityAt).toLocaleString()
                        : "never"}
                    </td>
                    <td className="px-4 py-3 text-xs">{item.draftsCreatedCount}</td>
                    <td className="px-4 py-3 text-right space-x-2">
                      {!isSelf && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmEditEmail("");
                              setEditing({
                                item,
                                nextRole:
                                  item.role === "ADMIN_FULL"
                                    ? "ADMIN_ADD_ONLY"
                                    : "ADMIN_FULL",
                                nextActive: item.isActive,
                              });
                            }}
                            className="inline-flex items-center gap-1 text-xs font-medium text-brand-600 hover:underline"
                          >
                            <Shield className="h-3.5 w-3.5" />
                            {item.role === "ADMIN_FULL" ? "Demote" : "Make full"}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmEditEmail("");
                              setEditing({
                                item,
                                nextRole: item.role,
                                nextActive: !item.isActive,
                              });
                            }}
                            className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:underline"
                          >
                            {item.isActive ? (
                              <>
                                <UserX className="h-3.5 w-3.5" />
                                Disable
                              </>
                            ) : (
                              <>
                                <UserCheck className="h-3.5 w-3.5" />
                                Re-enable
                              </>
                            )}
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl space-y-4">
            <h3 className="text-base font-semibold text-text">
              Confirm administrator change
            </h3>
            <p className="text-sm text-text-muted">
              Update <strong>{editing.item.email}</strong> to{" "}
              <strong>
                {editing.nextRole === "ADMIN_FULL" ? "Full admin" : "Add-only admin"}
              </strong>{" "}
              ({editing.nextActive ? "Active" : "Disabled"}).
            </p>
            {requiresTypedEmail && (
              <div>
                <label className="block text-xs font-medium text-text-muted mb-1">
                  Type <strong>{editing.item.email}</strong> to confirm
                </label>
                <input
                  type="email"
                  value={confirmEditEmail}
                  onChange={(e) => setConfirmEditEmail(e.target.value)}
                  placeholder={editing.item.email}
                  className="w-full rounded-lg border border-border px-3 py-2 text-sm"
                />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setEditing(null)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={
                  savingEdit ||
                  (requiresTypedEmail &&
                    confirmEditEmail.trim().toLowerCase() !==
                      editing.item.email.toLowerCase())
                }
                onClick={() =>
                  submitUpdate(
                    editing.item,
                    editing.nextRole,
                    editing.nextActive,
                    requiresTypedEmail ? confirmEditEmail.trim() : undefined
                  )
                }
              >
                {savingEdit ? "Saving..." : "Confirm"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
