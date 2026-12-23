import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { aiClient } from "@/lib/ai-client";
import { checkUserCodingExecutionRateLimit, rateLimitResponse } from "@/lib/rate-limit";
import { candidateServerError } from "@/lib/api-error";
import { finalizeAssessment, isAssessmentExpired } from "@/lib/assessment-finalizer";

const MAX_CODE_BYTES = 20 * 1024; // 20 KB limit (Amendment 3)

const RunCodeSchema = z.object({
  code: z.string().max(MAX_CODE_BYTES, "Submitted code exceeds maximum limit of 20 KB"),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; qid: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id, qid } = await params;

    const assessment = await prisma.assessment.findUnique({
      where: { id },
      select: { id: true, userId: true, status: true, startedAt: true, timeLimitSeconds: true },
    });

    // Owner-only, IN_PROGRESS state required, 404 for others
    if (!assessment || assessment.userId !== user.id || assessment.status !== "IN_PROGRESS") {
      return NextResponse.json({ error: "Assessment not found" }, { status: 404 });
    }

    if (isAssessmentExpired(assessment)) {
      await finalizeAssessment(assessment.id, user.id);
      return NextResponse.json(
        { error: "Time limit expired. Code execution after deadline is rejected.", expired: true },
        { status: 400 }
      );
    }

    // Rate-limit check per user (Amendment 4)
    const rateCheck = await checkUserCodingExecutionRateLimit(user.id);
    if (!rateCheck.allowed) {
      return rateLimitResponse(
        rateCheck.resetTimeMs,
        rateCheck.message ||
          "Execution rate limit exceeded. You may run at most 30 code executions per 10 minutes. Please wait before executing again."
      );
    }

    const body = await request.json();
    const parsed = RunCodeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid payload" },
        { status: 400 }
      );
    }

    const { code } = parsed.data;

    // Verify question belongs to this assessment
    const aq = await prisma.assessmentQuestion.findFirst({
      where: { id: qid, assessmentId: assessment.id },
    });

    if (!aq) {
      return NextResponse.json({ error: "Question not found" }, { status: 404 });
    }

    const snap = typeof aq.snapshot === "string" ? JSON.parse(aq.snapshot) : aq.snapshot || {};
    const language = snap.language || "javascript";
    const functionName = snap.functionName || "solution";
    const allTests = Array.isArray(snap.testCases) ? snap.testCases : [];

    // Filter to PUBLIC tests only
    const publicTests = allTests.filter((t: any) => t.visibility === "PUBLIC");
    if (publicTests.length === 0) {
      return NextResponse.json(
        { error: "No public test cases available for this challenge" },
        { status: 400 }
      );
    }

    const formattedTests = publicTests.map((t: any) => {
      let args = t.input;
      if (typeof args === "string") {
        try {
          args = JSON.parse(args);
        } catch {
          // keep as string
        }
      }
      let expected = t.expectedOutput;
      if (typeof expected === "string") {
        try {
          expected = JSON.parse(expected);
        } catch {
          // keep as string
        }
      }
      return {
        name: t.name || "Public Test",
        input: args,
        expectedOutput: expected,
      };
    });

    // Execute via sandbox runner
    const execRes = await aiClient.executeCoding({
      language,
      code,
      functionName,
      tests: formattedTests,
    });

    // Return public test results
    return NextResponse.json({
      results: execRes.results.map((r, i) => ({
        name: r.name || formattedTests[i]?.name || `Test ${i + 1}`,
        input: formattedTests[i]?.input,
        expectedOutput: formattedTests[i]?.expectedOutput,
        actual: r.actual,
        passed: r.passed,
        error: r.error || null,
        runtimeMs: r.runtimeMs,
      })),
      overallRuntimeMs: execRes.overallRuntimeMs,
      timedOut: execRes.timedOut,
      runnerError: execRes.runnerError || null,
    });
  } catch (err: any) {
    const rawMsg = typeof err?.message === "string" ? err.message : "";
    if (rawMsg.toLowerCase().includes("unavailable") || err?.statusCode === 503) {
      return NextResponse.json({ error: "code runner unavailable" }, { status: 503 });
    }
    if (
      rawMsg.includes("Failed to communicate with AI Service") ||
      rawMsg.includes("ECONNREFUSED") ||
      rawMsg.includes("fetch failed")
    ) {
      return NextResponse.json(
        { error: "AI code runner service is currently unreachable. Please ensure the AI service is running." },
        { status: 503 }
      );
    }
    return candidateServerError(err, "POST /api/assessments/[id]/coding/[qid]/run", "Code runner execution failed");
  }
}
