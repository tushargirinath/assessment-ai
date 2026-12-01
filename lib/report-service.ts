import { prisma } from "@/lib/db";
import { aiClient, GenerateReportResponse } from "@/lib/ai-client";

// In-memory single-flight map to deduplicate concurrent report generation requests
const reportFlightMap = new Map<string, Promise<GenerateReportResponse>>();

/**
 * Deterministic fallback report generator when AI service is unavailable.
 */
export function buildDeterministicFallbackReport(params: {
  difficulty: string;
  score: number;
  total: number;
  percentage: number;
  timeTakenSeconds?: number | null;
  skills: Array<{ skillName: string; correct: number; total: number; percentage: number }>;
}): GenerateReportResponse {
  const perfBand =
    params.percentage >= 85
      ? "an Excellent"
      : params.percentage >= 70
      ? "a Proficient"
      : params.percentage >= 50
      ? "a Developing"
      : "a Needs Improvement";

  const mins = Math.round((params.timeTakenSeconds || 0) / 60);
  const timeStr = mins > 0 ? ` in ${mins} minutes` : "";

  const summary = `Candidate achieved ${params.score}/${params.total} (${Math.round(
    params.percentage
  )}%) demonstrating ${perfBand} performance level on the ${params.difficulty} assessment${timeStr}.`;

  const strengths: Array<{ skill: string; insight: string }> = [];
  const improvements: Array<{ skill: string; insight: string; focusActions: string[] }> = [];

  const sortedSkills = [...params.skills].sort((a, b) => b.percentage - a.percentage);
  for (const s of sortedSkills) {
    if (s.percentage >= 70) {
      strengths.push({
        skill: s.skillName,
        insight: `Demonstrated solid proficiency with ${s.correct}/${s.total} correct (${Math.round(
          s.percentage
        )}%).`,
      });
    } else {
      improvements.push({
        skill: s.skillName,
        insight: `Opportunity for further mastery (${s.correct}/${s.total} correct, ${Math.round(
          s.percentage
        )}%).`,
        focusActions: [
          `Review core patterns and principles in ${s.skillName}.`,
          `Complete targeted practice exercises on practical ${s.skillName} scenarios.`,
        ],
      });
    }
  }

  const nextSteps = [
    `Focus structured revision on lower-scoring areas: ${
      improvements.map((i) => i.skill).slice(0, 2).join(", ") || "advanced technical concepts"
    }.`,
    "Take targeted follow-up assessments to reinforce problem-solving speed and accuracy.",
    "Apply technical techniques directly in project or production codebase tasks.",
  ];

  return {
    summary,
    strengths,
    improvements,
    nextSteps,
  };
}

/**
 * Retrieves the cached report from the database or generates it with single-flight locking.
 * Enforces zero-leak security: passes ONLY aggregates to the AI.
 */
export async function getOrGenerateAssessmentReport(
  assessmentId: string,
  userId: string
): Promise<GenerateReportResponse> {
  const assessment = await prisma.assessment.findUnique({
    where: { id: assessmentId },
    include: {
      jobTitle: true,
      areaOfInterest: true,
      assessmentQuestions: {
        include: { skill: true },
      },
    },
  });

  if (!assessment || assessment.userId !== userId) {
    throw new Error("Assessment not found");
  }

  // 1. If report is already cached in database, return immediately
  if (assessment.report) {
    return assessment.report as unknown as GenerateReportResponse;
  }

  // 2. Single-flight lock: deduplicate concurrent generation calls for this assessment
  if (reportFlightMap.has(assessmentId)) {
    return await reportFlightMap.get(assessmentId)!;
  }

  const flightPromise = (async () => {
    try {
      // Calculate time taken
      let timeTakenSeconds: number | null = null;
      if (assessment.startedAt && assessment.completedAt) {
        timeTakenSeconds = Math.max(
          0,
          Math.floor((assessment.completedAt.getTime() - assessment.startedAt.getTime()) / 1000)
        );
      }

      // Aggregate skills breakdown
      const rawScores = (assessment.skillScores as any) || [];
      const skillScoresList: Array<{
        skillId: string;
        skillName: string;
        correct: number;
        total: number;
        percentage: number;
      }> = Array.isArray(rawScores)
        ? rawScores
        : Object.values(rawScores);

      const score = Number(assessment.score || 0);
      const total = assessment.total || assessment.assessmentQuestions.length || 1;
      const percentage = Number(assessment.percentage || 0);

      let report: GenerateReportResponse;
      try {
        // AI request contains strictly aggregates - ZERO question text, options, answers, or user identities
        report = await aiClient.generateReport({
          jobTitle: assessment.jobTitle?.name || null,
          area: assessment.areaOfInterest?.name || null,
          difficulty: assessment.difficulty,
          experienceLevel: assessment.experienceLevel,
          score,
          total,
          percentage,
          timeTakenSeconds,
          skills: skillScoresList,
        });
      } catch (aiErr) {
        console.warn("AI report generation failed, falling back to deterministic report:", aiErr);
        report = buildDeterministicFallbackReport({
          difficulty: assessment.difficulty,
          score,
          total,
          percentage,
          timeTakenSeconds,
          skills: skillScoresList,
        });
      }

      // Cache report in database
      await prisma.assessment.update({
        where: { id: assessmentId },
        data: {
          report: report as any,
          reportGeneratedAt: new Date(),
        },
      });

      return report;
    } finally {
      reportFlightMap.delete(assessmentId);
    }
  })();

  reportFlightMap.set(assessmentId, flightPromise);
  return await flightPromise;
}
