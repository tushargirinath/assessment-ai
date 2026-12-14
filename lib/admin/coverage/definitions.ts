export interface CoverageThresholds {
  minPerDifficulty: number;
  targetPerDifficulty: number;
  minTotalMcq: number;
  minMedium: number;
  minCoding: number;
  minCodingPerDifficulty: number;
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

const STATE_RANK: Record<CoverageState, number> = {
  NOT_READY: 0,
  USABLE: 1,
  READY: 2,
};

export function lowerCoverageState(a: CoverageState, b: CoverageState): CoverageState {
  return STATE_RANK[a] <= STATE_RANK[b] ? a : b;
}

function parsePositiveIntEnv(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function getCoverageThresholds(): CoverageThresholds {
  return {
    minPerDifficulty: parsePositiveIntEnv(
      process.env.COVERAGE_MIN_PER_DIFFICULTY,
      5
    ),
    targetPerDifficulty: parsePositiveIntEnv(
      process.env.COVERAGE_TARGET_PER_DIFFICULTY,
      25
    ),
    minTotalMcq: parsePositiveIntEnv(process.env.COVERAGE_MIN_TOTAL_MCQ, 15),
    minMedium: parsePositiveIntEnv(process.env.COVERAGE_MIN_MEDIUM, 8),
    minCoding: parsePositiveIntEnv(process.env.COVERAGE_MIN_CODING, 3),
    minCodingPerDifficulty: parsePositiveIntEnv(
      process.env.COVERAGE_MIN_CODING_PER_DIFFICULTY,
      3
    ),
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

export function estimateLibraryShare(availableCount: number, requestedN: number): number {
  if (requestedN <= 0) return 1;
  return Math.min(1, Math.max(0, availableCount) / requestedN);
}

export function estimateLibrarySharePct(availableCount: number, requestedN: number): number {
  return Math.round(estimateLibraryShare(availableCount, requestedN) * 100);
}

export function computeMcqCoverageState(
  relevantMcq: DifficultyCounts,
  thresholds?: CoverageThresholds
): { state: CoverageState; reasons: string[] } {
  const t = thresholds ?? getCoverageThresholds();
  const reasons: string[] = [];
  const { easy, medium, hard, total } = relevantMcq;
  const minMedForReady = Math.max(t.minPerDifficulty, t.minMedium);

  const isReady =
    easy >= t.minPerDifficulty &&
    medium >= minMedForReady &&
    hard >= t.minPerDifficulty;

  if (isReady) {
    return { state: "READY", reasons: [] };
  }

  if (easy < t.minPerDifficulty) {
    reasons.push(
      `Easy needs ${t.minPerDifficulty - easy} more relevant MCQs (currently ${easy}, minimum ${t.minPerDifficulty}).`
    );
  }
  if (medium < minMedForReady) {
    reasons.push(
      `Medium needs ${minMedForReady - medium} more relevant MCQs (currently ${medium}, minimum ${minMedForReady}).`
    );
  }
  if (hard < t.minPerDifficulty) {
    reasons.push(
      `Hard needs ${t.minPerDifficulty - hard} more relevant MCQs (currently ${hard}, minimum ${t.minPerDifficulty}).`
    );
  }

  const isUsable = total >= t.minTotalMcq && medium >= t.minMedium;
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

export function computeCodingCoverageState(
  relevantCoding: DifficultyCounts,
  thresholds?: CoverageThresholds
): { state: CoverageState; reasons: string[] } {
  const t = thresholds ?? getCoverageThresholds();
  const reasons: string[] = [];
  const { easy, medium, hard, total } = relevantCoding;
  const minDiff = t.minCodingPerDifficulty;

  if (easy >= minDiff && medium >= minDiff && hard >= minDiff) {
    return { state: "READY", reasons: [] };
  }

  if (easy < minDiff) {
    reasons.push(
      `Easy coding needs ${minDiff - easy} more questions (currently ${easy}, minimum ${minDiff}).`
    );
  }
  if (medium < minDiff) {
    reasons.push(
      `Medium coding needs ${minDiff - medium} more questions (currently ${medium}, minimum ${minDiff}).`
    );
  }
  if (hard < minDiff) {
    reasons.push(
      `Hard coding needs ${minDiff - hard} more questions (currently ${hard}, minimum ${minDiff}).`
    );
  }

  if (total >= t.minCoding && medium >= 3) {
    return { state: "USABLE", reasons };
  }

  if (total < t.minCoding) {
    reasons.push(
      `Total eligible coding questions is ${total} (minimum ${t.minCoding} for Usable).`
    );
  } else if (medium < 3) {
    reasons.push(
      `Medium coding questions is ${medium} (minimum 3 for Usable).`
    );
  }
  return { state: "NOT_READY", reasons };
}

/**
 * Computes readiness state and plain-language reasons from RELEVANT counts only
 * (never from area-fallback-only questions).
 *
 * For CODING roles, computes both MCQ mode and Coding mode states; the overall
 * state is the lower of the two (READY > USABLE > NOT_READY).
 */
export function computeCoverageState(params: {
  flow: string;
  relevantMcq: DifficultyCounts;
  relevantCoding?: DifficultyCounts;
  codingCount?: number;
  thresholds?: CoverageThresholds;
}): {
  state: CoverageState;
  reasons: string[];
  mcqState: CoverageState;
  mcqReasons: string[];
  codingState: CoverageState | null;
  codingReasons: string[];
} {
  const t = params.thresholds ?? getCoverageThresholds();
  const mcq = computeMcqCoverageState(params.relevantMcq, t);

  if (params.flow === "CODING") {
    const codingCounts: DifficultyCounts = params.relevantCoding ?? {
      easy: 0,
      medium: params.codingCount ?? 0,
      hard: 0,
      total: params.codingCount ?? 0,
    };
    const coding = computeCodingCoverageState(codingCounts, t);
    const overall = lowerCoverageState(mcq.state, coding.state);
    const combinedReasons = [...coding.reasons, ...mcq.reasons];
    return {
      state: overall,
      reasons: overall === "READY" ? [] : combinedReasons,
      mcqState: mcq.state,
      mcqReasons: mcq.reasons,
      codingState: coding.state,
      codingReasons: coding.reasons,
    };
  }

  return {
    state: mcq.state,
    reasons: mcq.reasons,
    mcqState: mcq.state,
    mcqReasons: mcq.reasons,
    codingState: null,
    codingReasons: [],
  };
}
