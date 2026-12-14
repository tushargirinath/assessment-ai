export interface CoverageThresholds {
  minPerDifficulty: number;
  targetPerDifficulty: number;
  minTotalMcq: number;
  minCoding: number;
}

export interface DifficultyCounts {
  easy: number;
  medium: number;
  hard: number;
  total: number;
}

export type CoverageState = "READY" | "USABLE" | "NOT_READY";

export const COVERAGE_STATE_LABELS: Record<CoverageState, string> = {
  READY: "Ready",
  USABLE: "Usable",
  NOT_READY: "Not ready",
};

function parsePositiveIntEnv(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getCoverageThresholds(): CoverageThresholds {
  return {
    minPerDifficulty: parsePositiveIntEnv(
      process.env.COVERAGE_MIN_PER_DIFFICULTY,
      10
    ),
    targetPerDifficulty: parsePositiveIntEnv(
      process.env.COVERAGE_TARGET_PER_DIFFICULTY,
      25
    ),
    minTotalMcq: parsePositiveIntEnv(process.env.COVERAGE_MIN_TOTAL_MCQ, 30),
    minCoding: parsePositiveIntEnv(process.env.COVERAGE_MIN_CODING, 3),
  };
}

export function emptyDifficultyCounts(): DifficultyCounts {
  return { easy: 0, medium: 0, hard: 0, total: 0 };
}

export function addDifficultyCounts(
  a: DifficultyCounts,
  b: DifficultyCounts
): DifficultyCounts {
  return {
    easy: a.easy + b.easy,
    medium: a.medium + b.medium,
    hard: a.hard + b.hard,
    total: a.total + b.total,
  };
}

/**
 * Computes readiness state and plain-language reasons from RELEVANT counts only
 * (never from area-fallback-only questions).
 */
export function computeCoverageState(params: {
  flow: string;
  relevantMcq: DifficultyCounts;
  codingCount: number;
  thresholds?: CoverageThresholds;
}): { state: CoverageState; reasons: string[] } {
  const t = params.thresholds ?? getCoverageThresholds();
  const reasons: string[] = [];

  if (params.flow === "CODING") {
    if (params.codingCount >= t.minCoding) {
      return { state: "READY", reasons: [] };
    }
    reasons.push(
      `Needs at least ${t.minCoding} eligible coding questions (currently ${params.codingCount}).`
    );
    return { state: "NOT_READY", reasons };
  }

  const { easy, medium, hard, total } = params.relevantMcq;
  const isReady =
    easy >= t.minPerDifficulty &&
    medium >= t.minPerDifficulty &&
    hard >= t.minPerDifficulty;

  if (isReady) {
    return { state: "READY", reasons: [] };
  }

  if (easy < t.minPerDifficulty) {
    reasons.push(
      `Easy needs ${t.minPerDifficulty - easy} more relevant MCQs (currently ${easy}, minimum ${t.minPerDifficulty}).`
    );
  }
  if (medium < t.minPerDifficulty) {
    reasons.push(
      `Medium needs ${t.minPerDifficulty - medium} more relevant MCQs (currently ${medium}, minimum ${t.minPerDifficulty}).`
    );
  }
  if (hard < t.minPerDifficulty) {
    reasons.push(
      `Hard needs ${t.minPerDifficulty - hard} more relevant MCQs (currently ${hard}, minimum ${t.minPerDifficulty}).`
    );
  }

  const isUsable = total >= t.minTotalMcq && medium >= t.minPerDifficulty;
  if (isUsable) {
    return { state: "USABLE", reasons };
  }

  if (total < t.minTotalMcq) {
    reasons.push(
      `Total relevant MCQs is ${total} (minimum ${t.minTotalMcq} for Usable).`
    );
  }
  return { state: "NOT_READY", reasons };
}
