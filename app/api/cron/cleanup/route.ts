import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";

const BATCH_LIMIT = 1000;

function verifyBearerCronSecret(authHeader: string | null): boolean {
  const expected = process.env.CRON_SECRET?.trim();
  if (!expected || !authHeader) return false;
  if (!authHeader.startsWith("Bearer ")) return false;
  const token = authHeader.slice(7).trim();
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function GET(request: NextRequest) {
  if (!verifyBearerCronSecret(request.headers.get("authorization"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const now = Date.now();
  const staleAssessmentCutoff = new Date(now - 30 * 24 * 60 * 60 * 1000);
  const staleImportCutoff = new Date(now - 7 * 24 * 60 * 60 * 1000);
  const staleRateLimitCutoff = new Date(now - 48 * 60 * 60 * 1000);

  // 1. Delete empty CONFIGURING assessments older than 30 days (max 1000)
  const staleAssessments = await prisma.assessment.findMany({
    where: {
      status: "CONFIGURING",
      createdAt: { lt: staleAssessmentCutoff },
      assessmentQuestions: { none: {} },
    },
    select: { id: true },
    take: BATCH_LIMIT,
  });
  let deletedAssessments = 0;
  if (staleAssessments.length > 0) {
    const ids = staleAssessments.map((a) => a.id);
    await prisma.$transaction(async (tx) => {
      await tx.assessmentSkill.deleteMany({
        where: { assessmentId: { in: ids } },
      });
      const res = await tx.assessment.deleteMany({
        where: { id: { in: ids }, status: "CONFIGURING" },
      });
      deletedAssessments = res.count;
    });
  }

  // 2. Delete VALIDATED import jobs older than 7 days (max 1000)
  const staleImports = await prisma.admin_import_jobs.findMany({
    where: {
      status: "VALIDATED",
      created_at: { lt: staleImportCutoff },
    },
    select: { id: true },
    take: BATCH_LIMIT,
  });
  let deletedImports = 0;
  if (staleImports.length > 0) {
    const res = await prisma.admin_import_jobs.deleteMany({
      where: { id: { in: staleImports.map((j) => j.id) }, status: "VALIDATED" },
    });
    deletedImports = res.count;
  }

  // 3. Delete user_rate_limits events older than 48 hours (max 1000)
  const staleRateLimits = await prisma.userRateLimit.findMany({
    where: { createdAt: { lt: staleRateLimitCutoff } },
    select: { id: true },
    take: BATCH_LIMIT,
  });
  let deletedRateLimits = 0;
  if (staleRateLimits.length > 0) {
    const res = await prisma.userRateLimit.deleteMany({
      where: { id: { in: staleRateLimits.map((r) => r.id) } },
    });
    deletedRateLimits = res.count;
  }

  console.info("[cron/cleanup]", {
    deletedAssessments,
    deletedImports,
    deletedRateLimits,
  });

  return NextResponse.json({
    ok: true,
    deleted: {
      assessments: deletedAssessments,
      importJobs: deletedImports,
      rateLimits: deletedRateLimits,
    },
  });
}
