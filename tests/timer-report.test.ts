import { describe, it, expect } from "vitest";
import { isAssessmentExpired } from "@/lib/assessment-finalizer";
import { buildDeterministicFallbackReport } from "@/lib/report-service";

describe("Timer Expiry Logic (isAssessmentExpired)", () => {
  it("returns false if timeLimitSeconds is null (untimed)", () => {
    const expired = isAssessmentExpired({
      startedAt: new Date(Date.now() - 3600 * 1000),
      timeLimitSeconds: null,
    });
    expect(expired).toBe(false);
  });

  it("returns false if within time limit", () => {
    const expired = isAssessmentExpired({
      startedAt: new Date(Date.now() - 300 * 1000), // 5 mins ago
      timeLimitSeconds: 600, // 10 mins limit
    });
    expect(expired).toBe(false);
  });

  it("returns false during 10-second grace period", () => {
    // 605 seconds elapsed on a 600 second test (within 10s grace)
    const expired = isAssessmentExpired({
      startedAt: new Date(Date.now() - 605 * 1000),
      timeLimitSeconds: 600,
    });
    expect(expired).toBe(false);
  });

  it("returns true after deadline plus 10-second grace period", () => {
    // 615 seconds elapsed on a 600 second test (exceeded 10s grace)
    const expired = isAssessmentExpired({
      startedAt: new Date(Date.now() - 615 * 1000),
      timeLimitSeconds: 600,
    });
    expect(expired).toBe(true);
  });
});

describe("Deterministic Report Generation", () => {
  it("generates structured report strictly from aggregates", () => {
    const report = buildDeterministicFallbackReport({
      difficulty: "MEDIUM",
      score: 8,
      total: 10,
      percentage: 80,
      timeTakenSeconds: 900,
      skills: [
        { skillName: "Python", correct: 5, total: 5, percentage: 100 },
        { skillName: "SQL", correct: 3, total: 5, percentage: 60 },
      ],
    });

    expect(report.summary).toContain("8/10");
    expect(report.summary).toContain("80%");
    expect(report.summary).toContain("Proficient");
    expect(report.strengths.length).toBe(1);
    expect(report.strengths[0].skill).toBe("Python");
    expect(report.improvements.length).toBe(1);
    expect(report.improvements[0].skill).toBe("SQL");
    expect(report.improvements[0].focusActions.length).toBeGreaterThan(0);
    expect(report.nextSteps.length).toBeGreaterThanOrEqual(2);
  });
});
