/**
 * Simple in-memory sliding window rate limiter per user.
 * Limit: 10 AI generation/extraction calls per user per hour.
 * Privacy rule: Never logs prompts or JD text.
 */

interface RateLimitRecord {
  timestamps: number[];
}

const userCallHistory = new Map<string, RateLimitRecord>();

export function getMaxCallsPerHour(): number {
  const envVal = process.env.AI_RATE_LIMIT_PER_HOUR;
  if (envVal) {
    const parsed = parseInt(envVal, 10);
    if (!isNaN(parsed) && parsed > 0) return parsed;
  }
  return 30; // default 30
}

const WINDOW_DURATION_MS = 60 * 60 * 1000; // 1 hour

export function checkUserAiRateLimit(userId: string): {
  allowed: boolean;
  remaining: number;
  resetTimeMs?: number;
} {
  const maxCalls = getMaxCallsPerHour();
  const now = Date.now();
  const record = userCallHistory.get(userId) || { timestamps: [] };

  // Filter timestamps within the current sliding window
  const activeTimestamps = record.timestamps.filter(
    (ts) => now - ts < WINDOW_DURATION_MS
  );

  if (activeTimestamps.length >= maxCalls) {
    const oldestTimestamp = activeTimestamps[0];
    const resetTimeMs = oldestTimestamp + WINDOW_DURATION_MS;
    return {
      allowed: false,
      remaining: 0,
      resetTimeMs,
    };
  }

  // Record this call
  activeTimestamps.push(now);
  userCallHistory.set(userId, { timestamps: activeTimestamps });

  return {
    allowed: true,
    remaining: maxCalls - activeTimestamps.length,
  };
}

const codingExecutionHistory = new Map<string, RateLimitRecord>();
const CODING_WINDOW_DURATION_MS = 10 * 60 * 1000; // 10 minutes

export function checkUserCodingExecutionRateLimit(userId: string): {
  allowed: boolean;
  remaining: number;
  resetTimeMs?: number;
} {
  const envVal = process.env.CODING_RATE_LIMIT_PER_10_MIN;
  const maxExecutions = envVal ? parseInt(envVal, 10) || 30 : 30;
  const now = Date.now();
  const record = codingExecutionHistory.get(userId) || { timestamps: [] };

  const activeTimestamps = record.timestamps.filter(
    (ts) => now - ts < CODING_WINDOW_DURATION_MS
  );

  if (activeTimestamps.length >= maxExecutions) {
    const oldestTimestamp = activeTimestamps[0];
    const resetTimeMs = oldestTimestamp + CODING_WINDOW_DURATION_MS;
    return {
      allowed: false,
      remaining: 0,
      resetTimeMs,
    };
  }

  activeTimestamps.push(now);
  codingExecutionHistory.set(userId, { timestamps: activeTimestamps });

  return {
    allowed: true,
    remaining: maxExecutions - activeTimestamps.length,
  };
}

/**
 * Resets history (used for unit testing).
 */
export function resetRateLimitStore(): void {
  userCallHistory.clear();
  codingExecutionHistory.clear();
}
