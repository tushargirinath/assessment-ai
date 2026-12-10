import { describe, it, expect } from "vitest";
import seedSkills from "./fixtures/seed-skills.json";
import {
  SKILL_ALIASES,
  compactSkillKey,
  extractSkillsDeterministic,
  normalizeSkillName,
  resolveSkillAlias,
} from "@/lib/skills/normalize";

describe("Skill Normalizer & SKILL_ALIASES Integrity", () => {
  const seedNormSet = new Set(seedSkills.map((s) => s.normalizedName));

  it("every target in SKILL_ALIASES matches a real seed skill normalizedName", () => {
    const missingTargets: Array<{ alias: string; target: string }> = [];
    for (const [alias, target] of Object.entries(SKILL_ALIASES)) {
      if (!seedNormSet.has(target)) {
        missingTargets.push({ alias, target });
      }
    }
    expect(missingTargets).toEqual([]);
  });

  it("every one of the 362 seed skills has normalizedName equal to normalizeSkillName(name)", () => {
    expect(seedSkills.length).toBe(362);
    const mismatches = seedSkills.filter(
      (s) => s.normalizedName !== normalizeSkillName(s.name)
    );
    expect(mismatches).toEqual([]);
  });

  it("resolves NodeJS, Node.js, node js, VueJS, Vue.js, Next.js, ExpressJS, Tailwind CSS, and Spring Boot to their real seed skills", () => {
    const cases: Array<{ text: string; expectedId: string; expectedNorm: string }> = [
      { text: "Experience with NodeJS", expectedId: "skill-node-js", expectedNorm: "node.js" },
      { text: "Experience with Node.js", expectedId: "skill-node-js", expectedNorm: "node.js" },
      { text: "Experience with node js", expectedId: "skill-node-js", expectedNorm: "node.js" },
      { text: "Built apps with VueJS", expectedId: "skill-vue-js", expectedNorm: "vue.js" },
      { text: "Built apps with Vue.js", expectedId: "skill-vue-js", expectedNorm: "vue.js" },
      { text: "SSR using Next.js", expectedId: "skill-next-js", expectedNorm: "next.js" },
      { text: "API layer in ExpressJS", expectedId: "skill-express-js", expectedNorm: "express.js" },
      { text: "Styled with Tailwind CSS", expectedId: "skill-tailwind-css", expectedNorm: "tailwind css" },
      { text: "Microservices in Spring Boot", expectedId: "skill-spring-boot", expectedNorm: "spring boot" },
    ];

    for (const c of cases) {
      const result = extractSkillsDeterministic(c.text, seedSkills);
      expect(result.matchedSkillIds).toContain(c.expectedId);
    }

    expect(resolveSkillAlias("NodeJS")).toBe("node.js");
    expect(resolveSkillAlias("Node.js")).toBe("node.js");
    expect(compactSkillKey("C++")).toBe("c++");
    expect(compactSkillKey("C#")).toBe("c#");
    expect(compactSkillKey(".NET")).toBe("net");
  });

  it("does not deterministically match removed aliases 'sem' or 'vitest'", () => {
    expect(SKILL_ALIASES["sem"]).toBeUndefined();
    expect(SKILL_ALIASES["search engine marketing"]).toBeUndefined();
    expect(SKILL_ALIASES["vitest"]).toBeUndefined();

    const semRes = extractSkillsDeterministic(
      "Looking for sem and search engine marketing expertise",
      seedSkills
    );
    expect(semRes.matchedSkillIds).toEqual([]);

    const vitestRes = extractSkillsDeterministic(
      "Unit testing with vitest runner",
      seedSkills
    );
    expect(vitestRes.matchedSkillIds).toEqual([]);
  });
});
