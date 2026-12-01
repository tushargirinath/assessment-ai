import { describe, it, expect } from "vitest";
import {
  DIFFICULTIES,
  EXPERIENCE_LEVELS,
  ASSESSMENT_FLOWS,
  ASSESSMENT_STATUSES,
  ASSESSMENT_MODES,
} from "../lib/constants";
import {
  FLOW_LABELS,
  STATUS_LABELS,
  DIFFICULTY_LABELS,
  EXPERIENCE_LEVEL_LABELS,
  JD_SOURCE_LABELS,
  MODE_LABELS,
  getFlowLabel,
  getStatusLabel,
  getDifficultyLabel,
  getExperienceLabel,
  getJdSourceLabel,
  getModeLabel,
  formatQuestionCount,
  formatTimeLimit,
  formatDate,
} from "../lib/labels";

describe("Label System (lib/labels.ts)", () => {
  it("has a plain-language label for every ASSESSMENT_FLOWS value", () => {
    for (const flow of ASSESSMENT_FLOWS) {
      expect(FLOW_LABELS[flow]).toBeDefined();
      expect(FLOW_LABELS[flow].length).toBeGreaterThan(0);
      expect(getFlowLabel(flow)).toBe(FLOW_LABELS[flow]);
    }
    expect(FLOW_LABELS.GENERAL).toBe("General aptitude");
    expect(FLOW_LABELS.BASIC_MCQ).toBe("Role-based MCQ");
    expect(FLOW_LABELS.BASIC_SKILLS_MCQ).toBe("Skills-focused MCQ");
    expect(FLOW_LABELS.CODING).toBe("Coding");
  });

  it("has a plain-language label for every ASSESSMENT_STATUSES value", () => {
    for (const status of ASSESSMENT_STATUSES) {
      expect(STATUS_LABELS[status]).toBeDefined();
      expect(STATUS_LABELS[status].length).toBeGreaterThan(0);
      expect(getStatusLabel(status)).toBe(STATUS_LABELS[status]);
    }
    expect(STATUS_LABELS.CONFIGURING).toBe("Draft");
    expect(STATUS_LABELS.PREVIEW).toBe("Ready to review");
    expect(STATUS_LABELS.GENERATED).toBe("Ready to start");
    expect(STATUS_LABELS.IN_PROGRESS).toBe("In progress");
    expect(STATUS_LABELS.COMPLETED).toBe("Completed");
    expect(STATUS_LABELS.ABANDONED).toBe("Abandoned");
  });

  it("has a label for every DIFFICULTIES value", () => {
    for (const diff of DIFFICULTIES) {
      expect(DIFFICULTY_LABELS[diff]).toBeDefined();
      expect(getDifficultyLabel(diff)).toBe(DIFFICULTY_LABELS[diff]);
    }
    expect(DIFFICULTY_LABELS.EASY).toBe("Easy");
    expect(DIFFICULTY_LABELS.MEDIUM).toBe("Medium");
    expect(DIFFICULTY_LABELS.HARD).toBe("Hard");
  });

  it("has a label for every EXPERIENCE_LEVELS value", () => {
    for (const exp of EXPERIENCE_LEVELS) {
      expect(EXPERIENCE_LEVEL_LABELS[exp]).toBeDefined();
      expect(getExperienceLabel(exp)).toBe(EXPERIENCE_LEVEL_LABELS[exp]);
    }
    expect(EXPERIENCE_LEVEL_LABELS.JUNIOR).toBe("Junior");
    expect(EXPERIENCE_LEVEL_LABELS.MID).toBe("Mid-level");
    expect(EXPERIENCE_LEVEL_LABELS.SENIOR).toBe("Senior");
  });

  it("has a label for JD sources", () => {
    expect(getJdSourceLabel("LIBRARY")).toBe("Library");
    expect(getJdSourceLabel("AI_GENERATED")).toBe("AI-generated");
    expect(getJdSourceLabel("CUSTOM")).toBe("Pasted by you");
  });

  it("has a label for ASSESSMENT_MODES values", () => {
    for (const mode of ASSESSMENT_MODES) {
      expect(MODE_LABELS[mode]).toBeDefined();
      expect(getModeLabel(mode)).toBe(MODE_LABELS[mode]);
    }
  });

  it("formats question count consistently", () => {
    expect(formatQuestionCount(1)).toBe("1 question");
    expect(formatQuestionCount(20)).toBe("20 questions");
  });

  it("formats time limit consistently", () => {
    expect(formatTimeLimit(null)).toBe("No limit");
    expect(formatTimeLimit(1200)).toBe("20 minutes");
  });

  it("formats date cleanly in '30 Nov 2026' style", () => {
    const d = new Date("2026-11-30T10:00:00Z");
    expect(formatDate(d)).toBe("30 Nov 2026");
  });
});
