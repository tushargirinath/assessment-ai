import { PrismaClient } from "@prisma/client";
import { loadStagingEnv } from "@/lib/staging/guard";

async function main() {
  const { stagingRef } = loadStagingEnv();
  const assessmentId = process.argv[2];
  if (!assessmentId) {
    console.error("Usage: tsx scripts/staging-expire-timer.ts <assessmentId>");
    process.exit(1);
  }

  const candidateEmail = (
    process.env.E2E_CANDIDATE_EMAIL || "e2e-candidate@staging.local"
  ).toLowerCase();

  const prisma = new PrismaClient();
  const profile = await prisma.profile.findFirst({
    where: { email: candidateEmail },
    select: { id: true },
  });
  if (!profile) {
    throw new Error(`Staging candidate profile not found for ${candidateEmail}`);
  }

  const expiredStartedAt = new Date(Date.now() - 2 * 60 * 60 * 1000);
  const res = await prisma.assessment.updateMany({
    where: { id: assessmentId, userId: profile.id },
    data: { startedAt: expiredStartedAt },
  });

  console.log(
    `[staging-expire-timer:${stagingRef}] updated=${res.count} assessment=${assessmentId}`
  );
  await prisma.$disconnect();
  if (res.count !== 1) process.exit(1);
}

main().catch((err) => {
  console.error("staging-expire-timer failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
