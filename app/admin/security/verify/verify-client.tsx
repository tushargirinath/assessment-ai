"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Shield } from "lucide-react";
import { PageHeader } from "@/components/admin/PageHeader";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

interface FactorRow {
  id: string;
  friendlyName: string;
  status: string;
}

export function SecurityVerifyClient({ redirectTo }: { redirectTo: string }) {
  const router = useRouter();
  const [factors, setFactors] = useState<FactorRow[]>([]);
  const [selectedFactorId, setSelectedFactorId] = useState("");
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      setLoading(true);
      try {
        const res = await fetch("/api/admin/security/factors", { cache: "no-store" });
        const data = await res.json();
        const verified = ((data.factors ?? []) as FactorRow[]).filter(
          (f) => f.status === "verified"
        );
        setFactors(verified);
        if (verified.length > 0) setSelectedFactorId(verified[0].id);
      } catch {
        setError("Unable to load verification devices.");
      } finally {
        setLoading(false);
      }
    }
    void load();
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedFactorId) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/security/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          factorId: selectedFactorId,
          code: code.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Invalid verification code");
      }
      router.push(redirectTo);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6 max-w-md">
      <PageHeader
        breadcrumbs={[{ label: "Admin" }, { label: "Two-step verification" }]}
        title="Verify your sign-in"
        description="Enter the 6-digit code from your authenticator app to continue."
      />

      <Card className="bg-white border-border">
        <CardHeader>
          <CardTitle className="text-base flex items-center gap-2">
            <Shield className="h-4 w-4 text-brand-600" />
            Authenticator code
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <p className="text-sm text-text-muted">Loading...</p>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                  {error}
                </div>
              )}
              {factors.length > 1 && (
                <div>
                  <label className="block text-xs font-medium text-text-muted mb-1">
                    Device
                  </label>
                  <select
                    value={selectedFactorId}
                    onChange={(e) => setSelectedFactorId(e.target.value)}
                    className="w-full rounded-lg border border-border px-3 py-2 text-sm"
                  >
                    {factors.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.friendlyName}
                      </option>
                    ))}
                  </select>
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-text-muted mb-1">
                  6-digit code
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
                  className="w-full rounded-lg border border-border px-3 py-2 text-sm tracking-widest"
                />
              </div>
              <Button type="submit" disabled={submitting || code.length !== 6} className="w-full">
                {submitting ? "Verifying..." : "Verify"}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
