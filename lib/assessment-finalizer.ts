import { prisma } from "@/lib/db";
import { generateId } from "@/lib/id";
import { AssessmentResultDTO, SkillScoreDTO } from "@/lib/dto/question.dto";

/**
 * Atomically finalizes an assessment from IN_PROGRESS to COMPLETED.
 * Reusable by both explicit submission and lazy timer expiry.
 * Safe against race conditions via conditional updateMany.
 */
export async function finalizeAssessment(
  assessmentId: string,
  userId: string
): Promise<AssessmentResultDTO> {
  const assessment = await prisma.assessment.findUnique({
    where: { id: assessmentId },
    include: {
      assessmentQuestions: {
        include: { skill: true },
        orderBy: { sequence: "asc" },
      },
    },
  });

  if (!assessment || assessment.userId !== userId) {
    throw new Error("Assessment not found");
  }

  // Idempotency: if already completed, return existing results immediately
  if (assessment.status === "COMPLETED") {
    const rawScores = (assessment.skillScores as any) || [];
    const skillScores: SkillScoreDTO[] = Array.isArray(rawScores)
      ? rawScores
      : Object.values(rawScores);

    return {
      id: assessment.id,
      score: Number(assessment.score || 0),
      total: assessment.total || assessment.assessmentQuestions.length,
      percentage: Number(assessment.percentage || 0),
      completedAt: assessment.completedAt?.toISOString() || new Date().toISOString(),
      skillScores,
    };
  }

  const now = new Date();
  const totalCount = assessment.assessmentQuestions.length;

  // Fetch existing answers submitted so far
  const existingAnswers = await prisma.userAnswer.findMany({
    where: {
      userId,
      assessmentQuestionId: {
        in: assessment.assessmentQuestions.map((q) => q.id),
      },
    },
  });

  const answerMap = new Map<string, any>();
  for (const ans of existingAnswers) {
    answerMap.set(ans.assessmentQuestionId, ans);
  }

  interface SkillAccumulator {
    skillId: string;
    skillName: string;
    correct: number;
    total: number;
  }
  const skillStatsMap = new Map<string, SkillAccumulator>();
  let totalScore = 0;

  // 1. Atomic status transition: must transition from IN_PROGRESS -> COMPLETED
  // Single atomic UPDATE statement in PostgreSQL - safe against race conditions without fragile interactive tx.
  const updateCount = await prisma.assessment.updateMany({
    where: {
      id: assessment.id,
      userId,
      status: "IN_PROGRESS",
    },
    data: {
      status: "COMPLETED",
      completedAt: now,
    },
  });

  if (updateCount.count !== 1) {
    // Concurrent submit or finalizer won the race; return current completed assessment
    const current = await prisma.assessment.findUnique({ where: { id: assessment.id } });
    const rawScores = (current?.skillScores as any) || [];
    return {
      id: assessment.id,
      score: Number(current?.score || 0),
      total: current?.total || totalCount,
      percentage: Number(current?.percentage || 0),
      completedAt: current?.completedAt?.toISOString() || now.toISOString(),
      skillScores: Array.isArray(rawScores) ? rawScores : [],
    };
  }

  // 2. Score questions deterministically
  const answerUpdates: Array<{ id: string; isCorrect: boolean; score: number }> = [];
  const answerCreates: Array<{ id: string; assessmentQuestionId: string; userId: string }> = [];
  const historyUpserts: Array<{
    userId: string;
    questionKind: string;
    questionId: string;
    isCorrect: boolean;
  }> = [];

  for (const aq of assessment.assessmentQuestions) {
    const isCoding = aq.kind === "CODING";
    const userAns = answerMap.get(aq.id);
    let isCorrect = false;

    if (isCoding) {
      isCorrect = Boolean(userAns && userAns.isCorrect);
      if (isCorrect) totalScore += 1;
    } else {
      const snap = aq.snapshot as any;
      const options = Array.isArray(snap.options) ? snap.options : [];
      const correctOpt = options.find((o: any) => o.isCorrect);
      const correctKey = correctOpt ? correctOpt.key : null;

      isCorrect = Boolean(
        userAns && userAns.selectedOptionKey && userAns.selectedOptionKey === correctKey
      );
      if (isCorrect) totalScore += 1;

      if (userAns) {
        answerUpdates.push({
          id: userAns.id,
          isCorrect,
          score: isCorrect ? 1.0 : 0.0,
        });
      } else {
        answerCreates.push({
          id: generateId("ua"),
          assessmentQuestionId: aq.id,
          userId,
        });
      }
    }

    // Upsert user_question_history ONLY for library questions
    const libraryId = isCoding ? aq.codingQuestionId : aq.libraryQuestionId;
    const qKind = isCoding ? "CODING" : "MCQ";
    if (aq.source === "LIBRARY" && libraryId) {
      historyUpserts.push({
        userId,
        questionKind: qKind,
        questionId: libraryId,
        isCorrect,
      });
    }

    // 4. Track skill stats
    const sId = aq.skillId;
    const sName = aq.skill?.name || "General";
    const currentStats = skillStatsMap.get(sId) || {
      skillId: sId,
      skillName: sName,
      correct: 0,
      total: 0,
    };
    currentStats.total += 1;
    if (isCorrect) currentStats.correct += 1;
    skillStatsMap.set(sId, currentStats);
  }

  // Compute final score and percentages
  const finalPercentage = totalCount > 0 ? (totalScore / totalCount) * 100 : 0;
  const skillScoresList: SkillScoreDTO[] = Array.from(skillStatsMap.values()).map((s) => ({
    skillId: s.skillId,
    skillName: s.skillName,
    correct: s.correct,
    total: s.total,
    percentage: s.total > 0 ? Math.round((s.correct / s.total) * 100) : 0,
  }));

  // Update assessment record with final results first
  await prisma.assessment.update({
    where: { id: assessment.id },
    data: {
      score: totalScore,
      total: totalCount,
      percentage: finalPercentage,
      skillScores: skillScoresList as any,
    },
  });

  // Execute answer updates in batches of 5 to avoid pooler exhaustion
  for (let i = 0; i < answerUpdates.length; i += 5) {
    const chunk = answerUpdates.slice(i, i + 5);
    await Promise.all(
      chunk.map((item) =>
        prisma.userAnswer.update({
          where: { id: item.id },
          data: {
            isCorrect: item.isCorrect,
            score: item.score,
            submittedAt: now,
          },
        })
      )
    );
  }

  for (let i = 0; i < answerCreates.length; i += 5) {
    const chunk = answerCreates.slice(i, i + 5);
    await Promise.all(
      chunk.map((item) =>
        prisma.userAnswer.create({
          data: {
            id: item.id,
            assessmentQuestionId: item.assessmentQuestionId,
            userId: item.userId,
            selectedOptionKey: null,
            isCorrect: false,
            score: 0.0,
            submittedAt: now,
          },
        })
      )
    );
  }

  // Update question history in batches of 5, gracefully catching any error so history updates never break submission
  for (let i = 0; i < historyUpserts.length; i += 5) {
    const chunk = historyUpserts.slice(i, i + 5);
    await Promise.all(
      chunk.map((item) =>
        prisma.userQuestionHistory
          .upsert({
            where: {
              userId_questionKind_questionId: {
                userId: item.userId,
                questionKind: item.questionKind,
                questionId: item.questionId,
              },
            },
            create: {
              userId: item.userId,
              questionKind: item.questionKind,
              questionId: item.questionId,
              lastResult: item.isCorrect ? "CORRECT" : "INCORRECT",
              lastAnsweredAt: now,
              lastCorrectAt: item.isCorrect ? now : null,
            },
            update: {
              lastResult: item.isCorrect ? "CORRECT" : "INCORRECT",
              lastAnsweredAt: now,
              ...(item.isCorrect ? { lastCorrectAt: now } : {}),
            },
          })
          .catch((err) => {
            console.error("Failed to upsert user question history:", err);
          })
      )
    );
  }

  return {
    id: assessment.id,
    score: totalScore,
    total: totalCount,
    percentage: Math.round(finalPercentage * 100) / 100,
    completedAt: now.toISOString(),
    skillScores: skillScoresList,
  };
}

/**
 * Checks if the assessment has exceeded its deadline plus a 10-second grace period.
 */
export function isAssessmentExpired(assessment: {
  startedAt: Date | null;
  timeLimitSeconds: number | null;
}): boolean {
  if (!assessment.timeLimitSeconds || !assessment.startedAt) {
    return false;
  }
  const gracePeriodMs = 10 * 1000;
  const deadlineMs = assessment.startedAt.getTime() + assessment.timeLimitSeconds * 1000;
  return Date.now() > deadlineMs + gracePeriodMs;
}
