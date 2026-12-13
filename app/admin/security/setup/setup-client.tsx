"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck, Trash2, Plus } from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

interface FactorRow {
  id: string;
  friendlyName: string;
  status: string;
  createdAt: string;
}

export function SecuritySetupClient({ redirectTo }: { redirectTo: string }) {
  const router = useRouter();
  const [factors, setFactors] = useState<FactorRow[]>([]);
  const [aal, setAal] = useState<string | null>(null);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [friendlyName, setFriendlyName] = useState("Authenticator app");
  const [enrolling, setEnrolling] = useState(false);
  const [pendingFactorId, setPendingFactorId] = useState<string | null>(null);
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [verifying, setVerifying] = useState(false);

  async function loadFactors() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/security/factors", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Unable to load devices");
      setFactors(data.factors ?? []);
      setAal(data.aal ?? null);
      setMfaRequired(Boolean(data.mfaRequired));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load devices");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadFactors();
  }, []);

  async function handleEnroll() {
    setEnrolling(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/security/enroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ friendlyName: friendlyName.trim() || "Authenticator app" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Unable to start enrollment");
      setPendingFactorId(data.factorId);
      setQrCode(data.qrCode);
      setSecret(data.secret);
      setCode("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to start enrollment");
    } finally {
      setEnrolling(false);
    }
  }

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingFactorId) return;
    setVerifying(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/security/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ factorId: pendingFactorId, code: code.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Invalid verification code");
      setPendingFactorId(null);
      setQrCode(null);
      setSecret(null);
      setCode("");
      setMessage("Two-step verification device enabled.");
      await loadFactors();
      if (redirectTo && redirectTo !== "/admin/security/setup") {
        router.push(redirectTo);
        router.refresh();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setVerifying(false);
    }
  }

  async function handleRemove(factorId: string) {
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/security/factors/${encodeURIComponent(factorId)}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.code === "MFA_REQUIRED") {
          router.push(`/admin/security/verify?redirectTo=${encodeURIComponent("/admin/security/setup")}`);
          return;
        }
        throw new Error(data.error || "Unable to remove device");
      }
      setMessage("Device removed.");
      await loadFactors();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to remove device");
    }
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <PageHeader
        breadcrumbs={[{ label: "Admin", href: "/admin" }, { label: "Two-step verification" }]}
        title="Two-step verification setup"
        description="Enroll an authenticator app (and a backup device) to protect your admin account."
      />

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
          {message}
        </div>
      )}

      <Card className="bg-white border-border">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-brand-600" />
            Enrolled devices
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {loading ? (
            <p className="text-sm text-text-muted">Loading devices...</p>
          ) : factors.length === 0 ? (
            <p className="text-sm text-text-muted">No authenticator devices enrolled yet.</p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border">
              {factors.map((f) => (
                <li key={f.id} className="flex items-center justify-between px-4 py-3 text-sm">
                  <div>
                    <p className="font-medium text-text">{f.friendlyName}</p>
                    <p className="text-xs text-text-muted">Status: {f.status}</p>
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => handleRemove(f.id)}
                    disabled={
                      mfaRequired &&
                      f.status === "verified" &&
                      factors.filter((x) => x.status === "verified").length <= 1
                    }
                  >
                    <Trash2 className="h-3.5 w-3.5 mr-1" />
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-text-muted">
            Current session assurance: {aal ?? "aal1"}. We recommend enrolling at least two devices as a backup.
          </p>
        </CardContent>
      </Card>

      <Card className="bg-white border-border">
        <CardHeader>
          <CardTitle className="text-base">Add authenticator device</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {!pendingFactorId ? (
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                value={friendlyName}
                onChange={(e) => setFriendlyName(e.target.value)}
                maxLength={60}
                placeholder="Device label (e.g. Work phone)"
                className="flex-1 rounded-lg border border-border px-3 py-2 text-sm"
              />
              <Button type="button" onClick={handleEnroll} disabled={enrolling}>
                <Plus className="h-4 w-4 mr-1" />
                {enrolling ? "Generating..." : "Add authenticator"}
              </Button>
            </div>
          ) : (
            <form onSubmit={handleVerify} className="space-y-4">
              {qrCode && (
                <div className="flex flex-col sm:flex-row items-start gap-6">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={qrCode}
                    alt="Authenticator QR code"
                    className="h-44 w-44 rounded-lg border border-border bg-white p-2"
                  />
                  <div className="space-y-2 text-sm">
                    <p className="font-medium text-text">
                      Scan this QR code with your authenticator app, or enter the key manually:
                    </p>
                    {secret && (
                      <code className="block rounded bg-slate-100 px-3 py-2 text-xs break-all select-all">
                        {secret}
                      </code>
                    )}
                  </div>
                </div>
              )}
              <div className="flex flex-col sm:flex-row gap-3 items-start sm:items-end">
                <div>
                  <label className="block text-xs font-medium text-text-muted mb-1">
                    6-digit verification code
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="\d{6}"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    placeholder="123456"
                    required
                    className="w-40 rounded-lg border border-border px-3 py-2 text-sm tracking-widest"
                  />
                </div>
                <Button type="submit" disabled={verifying || code.length !== 6}>
                  {verifying ? "Verifying..." : "Verify & enable"}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setPendingFactorId(null);
                    setQrCode(null);
                    setSecret(null);
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
