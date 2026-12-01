"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { AlertCircle, CheckCircle2 } from "lucide-react";

export default function SignupPage() {
  const router = useRouter();

  const [email, setEmail] = React.useState("");
  const [password, setPassword] = React.useState("");
  const [confirmPassword, setConfirmPassword] = React.useState("");
  const [loading, setLoading] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [confirmationNotice, setConfirmationNotice] = React.useState(false);

  async function handleSignup(e: React.FormEvent) {
    e.preventDefault();
    setErrorMessage(null);

    if (password !== confirmPassword) {
      setErrorMessage("Passwords do not match");
      return;
    }

    if (password.length < 6) {
      setErrorMessage("Password must be at least 6 characters long");
      return;
    }

    setLoading(true);

    try {
      const supabase = createClient();
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
      });

      if (error) {
        setErrorMessage(error.message);
        setLoading(false);
        return;
      }

      // Check if user confirmation is required (email confirmation enabled)
      if (data?.user && !data.session) {
        setConfirmationNotice(true);
        setLoading(false);
        return;
      }

      router.push("/assessments");
      router.refresh();
    } catch (err: any) {
      setErrorMessage(err?.message || "An unexpected error occurred during signup.");
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-surface px-4 py-12">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <Link href="/" className="inline-flex items-center space-x-2">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-white font-bold text-xl">
              A
            </span>
            <span className="text-2xl font-bold tracking-tight text-text">
              Assessment AI
            </span>
          </Link>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Create your account</CardTitle>
            <CardDescription>
              Sign up to configure assessments and measure your core skills.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {confirmationNotice ? (
              <div className="text-center py-4 space-y-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-50 border border-brand-100 text-brand-600 mx-auto">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <h3 className="text-lg font-semibold text-text">Check your email</h3>
                <p className="text-sm text-text-muted leading-relaxed">
                  We sent a confirmation link to <strong className="text-text">{email}</strong>.
                  Please confirm your email address to complete your registration and sign in.
                </p>
                <Link href="/login">
                  <Button variant="secondary" className="mt-4 w-full">
                    Return to Sign in
                  </Button>
                </Link>
              </div>
            ) : (
              <form onSubmit={handleSignup} className="space-y-4">
                {errorMessage && (
                  <div className="flex items-center gap-2 rounded-btn border border-red-200 bg-red-50 p-3 text-sm text-error">
                    <AlertCircle className="h-4 w-4 shrink-0 text-error" />
                    <span>{errorMessage}</span>
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text uppercase tracking-wider">
                    Email Address
                  </label>
                  <Input
                    type="email"
                    placeholder="name@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                    autoComplete="email"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text uppercase tracking-wider">
                    Password
                  </label>
                  <Input
                    type="password"
                    placeholder="At least 6 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                    autoComplete="new-password"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-text uppercase tracking-wider">
                    Confirm Password
                  </label>
                  <Input
                    type="password"
                    placeholder="Repeat password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    required
                    autoComplete="new-password"
                  />
                </div>

                <Button
                  type="submit"
                  className="w-full"
                  disabled={loading}
                >
                  {loading ? "Creating account..." : "Sign up"}
                </Button>
              </form>
            )}
          </CardContent>
          {!confirmationNotice && (
            <CardFooter className="flex justify-center border-t border-border pt-6">
              <p className="text-xs text-text-muted">
                Already have an account?{" "}
                <Link href="/login" className="font-medium text-brand-600 hover:text-brand-700 underline">
                  Sign in
                </Link>
              </p>
            </CardFooter>
          )}
        </Card>
      </div>
    </div>
  );
}
