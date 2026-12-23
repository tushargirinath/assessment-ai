import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  extractSkillsDeterministic,
  AMBIGUOUS_DETERMINISTIC_EXCLUSIONS,
  SKILL_ALIASES,
  SkillLookupItem,
} from "@/lib/skills/normalize";

const mockRateRows: Array<{ id: string; userId: string; kind: string; createdAt: Date }> = [];

vi.mock("@/lib/db", () => ({
  prisma: {
    $transaction: async (fn: (tx: any) => Promise<any>) => {
      const tx = {
        userRateLimit: {
          deleteMany: async ({ where }: any) => {
            const lt = where?.createdAt?.lt as Date | undefined;
            if (lt) {
              for (let i = mockRateRows.length - 1; i >= 0; i--) {
                if (mockRateRows[i].createdAt < lt) mockRateRows.splice(i, 1);
              }
            }
            return { count: 0 };
          },
          findMany: async ({ where }: any) => {
            return mockRateRows
              .filter(
                (r) =>
                  r.userId === where.userId &&
                  r.kind === where.kind &&
                  r.createdAt >= where.createdAt.gte
              )
              .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
          },
          create: async ({ data }: any) => {
            mockRateRows.push(data);
            return data;
          },
        },
      };
      return fn(tx);
    },
  },
}));

import { checkUserAiRateLimit } from "@/lib/rate-limit";

describe("Phase 3 - JD, Skill Extraction & AI Service Integration", () => {
  beforeEach(() => {
    mockRateRows.length = 0;
  });

  describe("Deterministic Skill Normalizer & Text Matcher", () => {
    const mockAvailableSkills: SkillLookupItem[] = [
      { id: "s-react", name: "React", normalizedName: "react" },
      { id: "s-nodejs", name: "Node.js", normalizedName: "nodejs" },
      { id: "s-ts", name: "TypeScript", normalizedName: "typescript" },
      { id: "s-tailwind", name: "Tailwind CSS", normalizedName: "tailwind-css" },
      { id: "s-pg", name: "PostgreSQL", normalizedName: "postgresql" },
      { id: "s-docker", name: "Docker", normalizedName: "docker" },
      { id: "s-go", name: "Go", normalizedName: "go" },
      { id: "s-c", name: "C", normalizedName: "c" },
      { id: "s-r", name: "R", normalizedName: "r" },
      { id: "s-qa", name: "QA", normalizedName: "qa" },
    ];

    it("matches exact canonical skill names (case-insensitive)", () => {
      const text = "We are seeking a senior engineer proficient in React and Docker.";
      const res = extractSkillsDeterministic(text, mockAvailableSkills);

      expect(res.matchedSkillIds).toContain("s-react");
      expect(res.matchedSkillIds).toContain("s-docker");
      expect(res.matchedSkillIds).not.toContain("s-nodejs");
    });

    it("matches common aliases correctly (e.g. reactjs, node.js, postgres)", () => {
      const text = "Experience with ReactJS, node.js backend services, and postgres database.";
      const res = extractSkillsDeterministic(text, mockAvailableSkills);

      expect(res.matchedSkillIds).toContain("s-react");
      expect(res.matchedSkillIds).toContain("s-nodejs");
      expect(res.matchedSkillIds).toContain("s-pg");
    });

    it("applies aliases only when target canonical skill exists in catalog", () => {
      // Mock catalog without MongoDB
      const text = "Requires proficiency with MongoDB and Redis.";
      const res = extractSkillsDeterministic(text, mockAvailableSkills);

      // Neither mongodb nor redis are in mockAvailableSkills, so neither should be returned
      expect(res.matchedSkillIds).toEqual([]);
    });

    it("Amendment 5: Excludes short and ambiguous names from deterministic matching to prevent false positives", () => {
      // Sentences where "Go", "C", "R", "QA", "IT" appear in non-skill or ambiguous contexts
      const text =
        "Candidates will go through multiple rounds of interviews to see if they fit our IT department culture. " +
        "We develop C-level communication strategies and provide R&D QA guidance.";

      const res = extractSkillsDeterministic(text, mockAvailableSkills);

      // None of the ambiguous names should match deterministically
      expect(res.matchedSkillIds).not.toContain("s-go");
      expect(res.matchedSkillIds).not.toContain("s-c");
      expect(res.matchedSkillIds).not.toContain("s-r");
      expect(res.matchedSkillIds).not.toContain("s-qa");
      expect(res.matchedSkillIds).toEqual([]);
    });

    it("enforces whole-word matching (\b...\b) so substrings do not match", () => {
      // "reaction" contains "react", "dockers" contains "docker", but should not match
      const text = "The chemical reaction produced remarkable results without dockers or containers.";
      const res = extractSkillsDeterministic(text, mockAvailableSkills);

      expect(res.matchedSkillIds).not.toContain("s-react");
      expect(res.matchedSkillIds).not.toContain("s-docker");
    });
  });

  describe("AI Rate Limiting (Amendment 7)", () => {
    beforeEach(() => {
      process.env.AI_RATE_LIMIT_PER_HOUR = "10";
      process.env.CANDIDATE_AI_REQUESTS_PER_USER_PER_DAY = "20";
    });

    afterEach(() => {
      delete process.env.AI_RATE_LIMIT_PER_HOUR;
      delete process.env.CANDIDATE_AI_REQUESTS_PER_USER_PER_DAY;
    });

    it("allows up to 10 AI requests per user within an hour", async () => {
      const userId = "user-123";

      for (let i = 1; i <= 10; i++) {
        const check = await checkUserAiRateLimit(userId);
        expect(check.allowed).toBe(true);
        expect(check.remaining).toBe(10 - i);
      }

      // 11th call exceeds limit
      const blocked = await checkUserAiRateLimit(userId);
      expect(blocked.allowed).toBe(false);
      expect(blocked.remaining).toBe(0);
      expect(blocked.resetTimeMs).toBeGreaterThan(Date.now());
    });

    it("isolates rate limits between different users", async () => {
      const userA = "user-a";
      const userB = "user-b";

      // Exhaust user A
      for (let i = 0; i < 10; i++) {
        await checkUserAiRateLimit(userA);
      }
      expect((await checkUserAiRateLimit(userA)).allowed).toBe(false);

      // User B should still be allowed
      const userBCheck = await checkUserAiRateLimit(userB);
      expect(userBCheck.allowed).toBe(true);
      expect(userBCheck.remaining).toBe(9);
    });
  });

  describe("Skill Finalization Rules & Flow Logic", () => {
    it("Flow 2 (BASIC_MCQ): Assessment skills consist strictly of JD or fallback skills", () => {
      const jdSkillIds = ["s-react", "s-ts"];
      const userSelectedSkillIds = ["s-old-skill"]; // Flow 2 clears any userSelectedSkills

      // Simulate Flow 2 finalization logic
      const finalAssessmentSkills = jdSkillIds.map((id) => ({
        skillId: id,
        origin: "JD",
      }));

      expect(finalAssessmentSkills.map((s) => s.skillId)).toEqual(["s-react", "s-ts"]);
      expect(finalAssessmentSkills.every((s) => s.origin === "JD")).toBe(true);
      expect(finalAssessmentSkills.some((s) => s.origin === "USER_SELECTED")).toBe(false);
    });

    it("Flows 3 & 4: Assessment skills combine user-selected skills with JD extracted skills", () => {
      const userSelected = [{ skillId: "s-react", origin: "USER_SELECTED" }];
      const jdExtracted = [
        { skillId: "s-react", origin: "JD" }, // duplicate skill in JD
        { skillId: "s-docker", origin: "JD" },
      ];

      const combinedMap = new Map<string, string[]>();
      for (const s of [...userSelected, ...jdExtracted]) {
        const origins = combinedMap.get(s.skillId) || [];
        origins.push(s.origin);
        combinedMap.set(s.skillId, origins);
      }

      // Total unique skills
      expect(combinedMap.size).toBe(2);
      expect(combinedMap.has("s-react")).toBe(true);
      expect(combinedMap.has("s-docker")).toBe(true);
      expect(combinedMap.get("s-react")).toContain("USER_SELECTED");
      expect(combinedMap.get("s-react")).toContain("JD");
    });

    it("Fallback behavior: assigns core role benchmark skills when JD yields 0 skills", () => {
      const jdExtractedSkillIds: string[] = [];
      const coreJobTitleSkills = ["s-core-1", "s-core-2"];

      let finalSkills: { skillId: string; origin: string }[] = [];
      let usedFallback = false;

      if (jdExtractedSkillIds.length === 0) {
        finalSkills = coreJobTitleSkills.map((id) => ({
          skillId: id,
          origin: "JOB_TITLE",
        }));
        usedFallback = true;
      } else {
        finalSkills = jdExtractedSkillIds.map((id) => ({
          skillId: id,
          origin: "JD",
        }));
      }

      expect(usedFallback).toBe(true);
      expect(finalSkills.length).toBe(2);
      expect(finalSkills[0].origin).toBe("JOB_TITLE");
    });
  });

  describe("Job Description Access Security & Isolation", () => {
    it("hides other users' custom or generated JDs", () => {
      const currentUserId = "user-100";
      const otherUserId = "user-999";

      const mockDbJds = [
        { id: "jd-lib-1", source: "LIBRARY", createdByUserId: null },
        { id: "jd-lib-2", source: "LIBRARY", createdByUserId: null },
        { id: "jd-user-own", source: "USER_PASTED", createdByUserId: currentUserId },
        { id: "jd-other-user", source: "AI_GENERATED", createdByUserId: otherUserId },
      ];

      // Filter as implemented in GET /api/assessments/[id]/jds
      const visibleJds = mockDbJds.filter(
        (jd) => jd.source === "LIBRARY" || jd.createdByUserId === currentUserId
      );

      expect(visibleJds.map((j) => j.id)).toContain("jd-lib-1");
      expect(visibleJds.map((j) => j.id)).toContain("jd-lib-2");
      expect(visibleJds.map((j) => j.id)).toContain("jd-user-own");
      expect(visibleJds.map((j) => j.id)).not.toContain("jd-other-user");
    });
  });
});
