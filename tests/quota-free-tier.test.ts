import { describe, it, expect } from "vitest";
import { mapSafeAiErrorMessage } from "../lib/ai-client";

describe("Free-tier AI & Quota Safety", () => {
  it("maps 429 rate limit to a friendly message without leaking provider internals", () => {
    const error429 = new Error("429 Too Many Requests: provider deepseek returned error");
    const safeMsg = mapSafeAiErrorMessage(error429);
    expect(safeMsg).toBe("The AI service is experiencing high demand. Please wait a moment before trying again.");
    expect(safeMsg).not.toContain("deepseek");
    expect(safeMsg).not.toContain("429");
  });

  it("maps 402 payment required to a friendly quota message", () => {
    const error402 = new Error("402 Payment Required: Insufficient balance on account org_123");
    const safeMsg = mapSafeAiErrorMessage(error402);
    expect(safeMsg).toBe("The daily free AI quota is used up. It resets at 5:30 AM IST. Library-only assessments still work.");
    expect(safeMsg).not.toContain("org_123");
    expect(safeMsg).not.toContain("Payment");
  });

  it("maps 502/503/504 gateway errors to a safe temporary unavailability message", () => {
    const error503 = new Error("503 Service Unavailable: upstream openrouter cluster timeout");
    const safeMsg = mapSafeAiErrorMessage(error503);
    expect(safeMsg).toBe("The AI service is temporarily unavailable. Please try again in a few moments.");
    expect(safeMsg).not.toContain("openrouter");
    expect(safeMsg).not.toContain("upstream");
  });

  it("maps daily quota exhaustion specifically and cleanly", () => {
    const dailyQuotaErr = new Error("The daily free AI quota is used up. It resets at 5:30 AM IST. Library-only assessments still work.");
    const safeMsg = mapSafeAiErrorMessage(dailyQuotaErr);
    expect(safeMsg).toBe("The daily free AI quota is used up. It resets at 5:30 AM IST. Library-only assessments still work.");
  });

  it("maps generic unknown errors safely", () => {
    const secretLeakError = new Error("OpenRouter key sk-or-v1-abcdef12345 invalid bearer format");
    const safeMsg = mapSafeAiErrorMessage(secretLeakError);
    expect(safeMsg).toBe("An error occurred while generating questions. Please try again.");
    expect(safeMsg).not.toContain("sk-or-v1");
    expect(safeMsg).not.toContain("OpenRouter");
  });
});
