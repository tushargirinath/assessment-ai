import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { TopBar } from "@/components/layout/top-bar";
import { Button } from "@/components/ui/button";
import { Card, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { ArrowRight, CheckCircle2, Shield, Sparkles, Layers } from "lucide-react";

export default async function HomePage() {
  const user = await getCurrentUser();

  return (
    <div className="flex min-h-screen flex-col">
      <TopBar userEmail={user?.email} />

      <main className="flex-1">
        {/* Hero Section */}
        <section className="relative overflow-hidden bg-surface py-20 md:py-32 border-b border-border">
          <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 text-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-brand-100 bg-brand-50 px-4 py-1.5 text-xs font-semibold text-brand-600 mb-6">
              <Sparkles className="h-3.5 w-3.5" />
              <span>Assessment AI Platform</span>
            </div>

            <h1 className="text-4xl sm:text-5xl md:text-6xl font-semibold tracking-tight text-slate-900 leading-tight mb-6">
              Precision skill evaluation, <br className="hidden sm:inline" />
              powered by verified insights.
            </h1>

            <p className="mx-auto max-w-2xl text-lg text-text-muted leading-relaxed mb-10">
              Measure aptitude, domain expertise, and coding skills with adaptive assessments
              tailored to real-world job requirements and canonical skill standards.
            </p>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
              <Link href={user ? "/assessments" : "/login"}>
                <Button size="lg" className="w-full sm:w-auto gap-2">
                  <span>Candidate login</span>
                  <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
              <Link href="/admin">
                <Button variant="secondary" size="lg" className="w-full sm:w-auto gap-2">
                  <Shield className="h-4 w-4 text-brand-600" />
                  <span>Admin login</span>
                </Button>
              </Link>
            </div>
            {!user && (
              <p className="mt-4 text-sm text-text-muted">
                New candidate?{" "}
                <Link href="/signup" className="font-medium text-brand-600 hover:text-brand-700">
                  Create an account
                </Link>
              </p>
            )}
          </div>
        </section>

        {/* Feature Highlights */}
        <section className="py-20">
          <div className="mx-auto max-w-[1280px] px-4 sm:px-6 lg:px-8">
            <div className="text-center mb-16">
              <h2 className="text-3xl font-semibold text-slate-900 mb-4">
                Structured for integrity and accuracy
              </h2>
              <p className="text-slate-500 max-w-xl mx-auto text-sm">
                Built upon curated question libraries, rigorous 30-day repetition guards, and verified grading.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
              <Card>
                <CardHeader>
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-50 border border-brand-100 text-brand-600 mb-4">
                    <Layers className="h-6 w-6" />
                  </div>
                  <CardTitle>Four Distinct Flows</CardTitle>
                  <CardDescription>
                    Support for General Aptitude, Role-Based MCQs, Focused Skill Assessments, and Live Coding Challenges.
                  </CardDescription>
                </CardHeader>
              </Card>

              <Card>
                <CardHeader>
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-50 border border-brand-100 text-brand-600 mb-4">
                    <CheckCircle2 className="h-6 w-6" />
                  </div>
                  <CardTitle>Deterministic Scoring</CardTitle>
                  <CardDescription>
                    Server-calculated scores and question snapshots protect test integrity without client leaks.
                  </CardDescription>
                </CardHeader>
              </Card>

              <Card>
                <CardHeader>
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-brand-50 border border-brand-100 text-brand-600 mb-4">
                    <Shield className="h-6 w-6" />
                  </div>
                  <CardTitle>Zero-Trust Security</CardTitle>
                  <CardDescription>
                    Full Row-Level Security on database tables. Anonymous public requests receive zero rows.
                  </CardDescription>
                </CardHeader>
              </Card>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border py-8 bg-surface text-center text-xs text-text-muted">
        <p>© {new Date().getFullYear()} Assessment AI. All rights reserved.</p>
      </footer>
    </div>
  );
}
