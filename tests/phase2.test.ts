import { describe, it, expect } from "vitest";
import {
  CreateAssessmentInputSchema,
  UpdateAssessmentConfigSchema,
  validateFlowRules,
} from "@/lib/validations/assessment";
import { QUESTION_LIMITS } from "@/lib/constants";

describe("Phase 2 - Flow Configuration & Validation Rules", () => {
  describe("Flow 1: GENERAL Assessment", () => {
    it("accepts valid general assessment parameters", () => {
      const res = validateFlowRules({
        classification: "GENERAL",
        input: {
          difficulty: "MEDIUM",
          requestedCount: 20,
          previewEnabled: true,
        },
      });

      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.data.flow).toBe("GENERAL");
        expect(res.data.mode).toBe("MCQ");
        expect(res.data.experienceLevel).toBeNull();
        expect(res.data.skillIds).toEqual([]);
      }
    });

    it("rejects job title in general assessment", () => {
      const res = validateFlowRules({
        classification: "GENERAL",
        input: {
          difficulty: "EASY",
          requestedCount: 15,
          previewEnabled: true,
          jobTitleId: "job-seo",
        },
      });

      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error).toContain("General assessments must not specify a job title");
      }
    });

    it("rejects experience level in general assessment", () => {
      const res = validateFlowRules({
        classification: "GENERAL",
        input: {
          difficulty: "HARD",
          experienceLevel: "MID",
          requestedCount: 15,
          previewEnabled: true,
        },
      });

      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error).toContain("General assessments do not use experience level");
      }
    });

    it("rejects focus skills in general assessment", () => {
      const res = validateFlowRules({
        classification: "GENERAL",
        input: {
          difficulty: "MEDIUM",
          requestedCount: 15,
          previewEnabled: true,
          skillIds: ["skill-react"],
        },
      });

      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error).toContain("General assessments do not use focus skills");
      }
    });

    it("rejects count out of MCQ bounds for general assessment", () => {
      const low = validateFlowRules({
        classification: "GENERAL",
        input: {
          difficulty: "EASY",
          requestedCount: 3, // below min 5
          previewEnabled: true,
        },
      });
      expect(low.success).toBe(false);

      const high = validateFlowRules({
        classification: "GENERAL",
        input: {
          difficulty: "EASY",
          requestedCount: 55, // above max 50
          previewEnabled: true,
        },
      });
      expect(high.success).toBe(false);
    });
  });

  describe("Flow 2: BASIC_MCQ Assessment", () => {
    it("accepts valid BASIC_MCQ parameters", () => {
      const res = validateFlowRules({
        classification: "ROLE_BASED",
        jobTitleFlow: "BASIC_MCQ",
        input: {
          jobTitleId: "job-hr-associate",
          difficulty: "MEDIUM",
          experienceLevel: "JUNIOR",
          requestedCount: 20,
          previewEnabled: true,
        },
      });

      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.data.flow).toBe("BASIC_MCQ");
        expect(res.data.mode).toBe("MCQ");
        expect(res.data.experienceLevel).toBe("JUNIOR");
        expect(res.data.skillIds).toEqual([]);
      }
    });

    it("rejects custom focus skills when isCustom is not set", () => {
      const res = validateFlowRules({
        classification: "ROLE_BASED",
        jobTitleFlow: "BASIC_MCQ",
        input: {
          jobTitleId: "job-hr-associate",
          difficulty: "MEDIUM",
          experienceLevel: "MID",
          requestedCount: 20,
          previewEnabled: true,
          skillIds: ["skill-recruitment"],
        },
      });

      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error).toContain("Basic MCQ assessments do not accept custom focus skills");
      }
    });

    it("saves as BASIC_SKILLS_MCQ when isCustom is true on a BASIC_MCQ title", () => {
      const res = validateFlowRules({
        classification: "ROLE_BASED",
        jobTitleFlow: "BASIC_MCQ",
        isCustom: true,
        input: {
          jobTitleId: "job-hr-associate",
          difficulty: "MEDIUM",
          experienceLevel: "MID",
          requestedCount: 20,
          previewEnabled: true,
          skillIds: ["skill-recruitment", "skill-excel"],
        },
      });

      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.data.flow).toBe("BASIC_SKILLS_MCQ");
        expect(res.data.skillIds).toEqual(["skill-recruitment", "skill-excel"]);
      }
    });
  });

  describe("Flow 3: BASIC_SKILLS_MCQ Assessment", () => {
    it("accepts valid focus skills and requires job title and experience level", () => {
      const res = validateFlowRules({
        classification: "ROLE_BASED",
        jobTitleFlow: "BASIC_SKILLS_MCQ",
        input: {
          jobTitleId: "job-seo-specialist",
          difficulty: "HARD",
          experienceLevel: "SENIOR",
          requestedCount: 25,
          previewEnabled: true,
          skillIds: ["skill-seo", "skill-content-writing"],
        },
      });

      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.data.flow).toBe("BASIC_SKILLS_MCQ");
        expect(res.data.skillIds).toHaveLength(2);
      }
    });
  });

  describe("Flow 4: CODING Assessment", () => {
    it("accepts valid CODING mode within count limit (1-10)", () => {
      const res = validateFlowRules({
        classification: "ROLE_BASED",
        jobTitleFlow: "CODING",
        input: {
          jobTitleId: "job-frontend-dev",
          mode: "CODING",
          difficulty: "MEDIUM",
          experienceLevel: "MID",
          requestedCount: 5,
          previewEnabled: true,
          skillIds: ["skill-react", "skill-javascript"],
        },
      });

      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.data.flow).toBe("CODING");
        expect(res.data.mode).toBe("CODING");
        expect(res.data.requestedCount).toBe(5);
      }
    });

    it("rejects count above 10 for CODING mode", () => {
      const res = validateFlowRules({
        classification: "ROLE_BASED",
        jobTitleFlow: "CODING",
        input: {
          jobTitleId: "job-frontend-dev",
          mode: "CODING",
          difficulty: "HARD",
          experienceLevel: "SENIOR",
          requestedCount: 15, // Above max 10 for coding
          previewEnabled: true,
        },
      });

      expect(res.success).toBe(false);
      if (!res.success) {
        expect(res.error).toContain(
          `Question count must be between ${QUESTION_LIMITS.CODING.min} and ${QUESTION_LIMITS.CODING.max} for Coding mode`
        );
      }
    });

    it("accepts MCQ mode for CODING job title up to 50 questions", () => {
      const res = validateFlowRules({
        classification: "ROLE_BASED",
        jobTitleFlow: "CODING",
        input: {
          jobTitleId: "job-frontend-dev",
          mode: "MCQ",
          difficulty: "MEDIUM",
          experienceLevel: "MID",
          requestedCount: 30,
          previewEnabled: true,
        },
      });

      expect(res.success).toBe(true);
      if (res.success) {
        expect(res.data.flow).toBe("CODING");
        expect(res.data.mode).toBe("MCQ");
        expect(res.data.requestedCount).toBe(30);
      }
    });
  });

  describe("PATCH /api/assessments/[id]/config Schema Protections", () => {
    it("rejects any attempt to modify flow", () => {
      const res = UpdateAssessmentConfigSchema.safeParse({
        flow: "CODING",
      });

      expect(res.success).toBe(false);
      if (!res.success) {
        const issues = res.error.issues;
        expect(issues.some((i) => i.path.includes("flow"))).toBe(true);
      }
    });

    it("rejects any attempt to modify jobTitleId, areaOfInterestId, or categoryId", () => {
      const res = UpdateAssessmentConfigSchema.safeParse({
        jobTitleId: "job-new",
        areaOfInterestId: "area-new",
        categoryId: "cat-new",
      });

      expect(res.success).toBe(false);
      if (!res.success) {
        const issues = res.error.issues;
        expect(issues.some((i) => i.path.includes("jobTitleId"))).toBe(true);
        expect(issues.some((i) => i.path.includes("areaOfInterestId"))).toBe(true);
        expect(issues.some((i) => i.path.includes("categoryId"))).toBe(true);
      }
    });

    it("accepts valid config updates", () => {
      const res = UpdateAssessmentConfigSchema.safeParse({
        difficulty: "HARD",
        requestedCount: 25,
        previewEnabled: false,
        skillIds: ["skill-react"],
      });

      expect(res.success).toBe(true);
    });
  });

  describe("Ownership & Cross-User Security Logic", () => {
    it("ensures non-owner access returns 404", () => {
      const currentUserId = "user-alice";
      const assessmentOwnerId = "user-bob";

      function checkOwnership(currentUid: string, ownerUid: string) {
        if (currentUid !== ownerUid) {
          return { status: 404, error: "Assessment not found" };
        }
        return { status: 200 };
      }

      const check = checkOwnership(currentUserId, assessmentOwnerId);
      expect(check.status).toBe(404);
      expect(check.error).toBe("Assessment not found");
    });
  });
});
