import { describe, expect, it } from "vitest";
import {
  buildSmartImportPlan,
  normalizeCatalogToken,
  resolveCatalogItemName,
  resolveSkillName,
  tokenWordSet,
  type CatalogSnapshot,
  type ObservedTagUsage,
} from "@/lib/admin/imports/resolve";
import {
  CreateMcqQuestionSchema,
  hasCaseOnlyOptionDuplicates,
} from "@/lib/admin/validations/questions";
import { parseCsvBuffer } from "@/lib/admin/imports/csv";

const SAMPLE_SNAPSHOT: CatalogSnapshot = {
  categories: [
    {
      id: "cat-tech",
      name: "Technology & Engineering",
      kind: "JOB_TRACK",
      publishStatus: "LIVE",
      active: true,
      displayOrder: 0,
    },
    {
      id: "cat-gen",
      name: "General Aptitude",
      kind: "TOPIC_TRACK",
      publishStatus: "LIVE",
      active: true,
      displayOrder: 1,
    },
  ],
  areas: [
    {
      id: "area-sd",
      name: "Software Development",
      categoryId: "cat-tech",
      categoryName: "Technology & Engineering",
      categoryKind: "JOB_TRACK",
      classification: "ROLE_BASED",
      publishStatus: "LIVE",
      active: true,
      displayOrder: 0,
    },
    {
      id: "area-cd",
      name: "Cloud & DevOps",
      categoryId: "cat-tech",
      categoryName: "Technology & Engineering",
      categoryKind: "JOB_TRACK",
      classification: "ROLE_BASED",
      publishStatus: "LIVE",
      active: true,
      displayOrder: 1,
    },
    {
      id: "area-apt",
      name: "Aptitude",
      categoryId: "cat-gen",
      categoryName: "General Aptitude",
      categoryKind: "TOPIC_TRACK",
      classification: "GENERAL",
      publishStatus: "LIVE",
      active: true,
      displayOrder: 0,
    },
    {
      id: "area-arch",
      name: "Legacy QA",
      categoryId: "cat-tech",
      categoryName: "Technology & Engineering",
      categoryKind: "JOB_TRACK",
      classification: "ROLE_BASED",
      publishStatus: "DRAFT",
      active: false,
      displayOrder: 2,
    },
  ],
  jobTitles: [
    {
      id: "job-be",
      name: "Backend Developer",
      areaId: "area-sd",
      areaName: "Software Development",
      areaClassification: "ROLE_BASED",
      assessmentFlow: "BASIC_SKILLS_MCQ",
      publishStatus: "LIVE",
      active: true,
      createdBy: null,
    },
    {
      id: "job-de",
      name: "DevOps Engineer",
      areaId: "area-cd",
      areaName: "Cloud & DevOps",
      areaClassification: "ROLE_BASED",
      assessmentFlow: "BASIC_SKILLS_MCQ",
      publishStatus: "LIVE",
      active: true,
      createdBy: null,
    },
  ],
  skills: [
    {
      id: "sk-go",
      name: "Go",
      normalizedName: "go",
      publishStatus: "LIVE",
      active: true,
      groupName: "Backend",
    },
    {
      id: "sk-docker",
      name: "Docker",
      normalizedName: "docker",
      publishStatus: "LIVE",
      active: true,
      groupName: "DevOps",
    },
    {
      id: "sk-node",
      name: "Node.js",
      normalizedName: "node.js",
      publishStatus: "LIVE",
      active: true,
      groupName: "Backend",
    },
    {
      id: "sk-k8s",
      name: "Kubernetes",
      normalizedName: "kubernetes",
      publishStatus: "LIVE",
      active: true,
      groupName: "DevOps",
    },
    {
      id: "sk-arch",
      name: "Cobol",
      normalizedName: "cobol",
      publishStatus: "DRAFT",
      active: false,
      groupName: null,
    },
  ],
};

function makeObs(
  rawName: string,
  rowCount = 1,
  extras?: Partial<{
    coJobTitles: string[];
    coAreas: string[];
    coCategories: string[];
    coSkills: string[];
    coAssessmentTypes: string[];
  }>
): ObservedTagUsage {
  return {
    rawName,
    rowCount,
    coJobTitles: new Set(extras?.coJobTitles ?? []),
    coAreas: new Set(extras?.coAreas ?? []),
    coCategories: new Set(extras?.coCategories ?? []),
    coSkills: new Set(extras?.coSkills ?? []),
    coAssessmentTypes: new Set(extras?.coAssessmentTypes ?? []),
    coSkillGroups: new Set(),
  };
}

describe("Smart Import Resolution Engine", () => {
  it("normalizes tokens and ignores stop words for SAME_WORDS", () => {
    expect(normalizeCatalogToken("DevOps & Cloud!")).toBe("devops and cloud");
    expect(Array.from(tokenWordSet("The Cloud of DevOps & SRE"))).toEqual([
      "cloud",
      "devops",
      "sre",
    ]);
  });

  it("classifies EXISTING, ALIAS, SAME_WORDS, SIMILAR, ARCHIVED_MATCH, and NEW", () => {
    expect(resolveSkillName("Go", SAMPLE_SNAPSHOT.skills).status).toBe("EXISTING");
    expect(resolveSkillName("NodeJS", SAMPLE_SNAPSHOT.skills).status).toBe("ALIAS");
    expect(resolveSkillName("Cobol", SAMPLE_SNAPSHOT.skills).status).toBe("ARCHIVED_MATCH");
    expect(resolveSkillName("Kubernetess", SAMPLE_SNAPSHOT.skills).status).toBe("SIMILAR");
    expect(resolveSkillName("GraphQL", SAMPLE_SNAPSHOT.skills).status).toBe("NEW");

    const areaSameWords = resolveCatalogItemName("DevOps & Cloud", SAMPLE_SNAPSHOT.areas);
    expect(areaSameWords.status).toBe("SAME_WORDS");
    expect(areaSameWords.match?.id).toBe("area-cd");

    const areaArchived = resolveCatalogItemName("Legacy QA", SAMPLE_SNAPSHOT.areas);
    expect(areaArchived.status).toBe("ARCHIVED_MATCH");
  });

  it("blocks silent creation of a skill colliding on compactSkillKey", () => {
    const res = resolveSkillName("No.de.js", SAMPLE_SNAPSHOT.skills);
    expect(res.compactCollision?.id).toBe("sk-node");
  });

  it("resolves Go-shaped plan automatically using job title's real area", () => {
    const plan = buildSmartImportPlan({
      snapshot: SAMPLE_SNAPSHOT,
      observed: {
        skills: new Map([["Go", makeObs("Go", 100)]]),
        areas: new Map([
          [
            "Backend Development",
            makeObs("Backend Development", 100, { coJobTitles: ["Backend Developer"] }),
          ],
        ]),
        jobTitles: new Map([
          [
            "Backend Developer",
            makeObs("Backend Developer", 100, { coAreas: ["Backend Development"] }),
          ],
        ]),
        categories: new Map(),
        hasStatusLive: true,
      },
      options: { skipDuplicates: true, createMissingSkills: true },
      adminRole: "ADMIN_FULL",
      adminUserId: "adm-1",
    });

    expect(plan.isAllAutomatic).toBe(true);
    expect(plan.statusLivePreselectsPublish).toBe(true);
    const areaItem = plan.items.find((i) => i.entityKind === "AREA");
    expect(areaItem?.selectedAction).toBe("USE_JOB_TITLE_AREA");
    expect(areaItem?.targetId).toBe("area-sd");
  });

  it("resolves Docker-shaped plan with SAME_WORDS area auto-mapped", () => {
    const plan = buildSmartImportPlan({
      snapshot: SAMPLE_SNAPSHOT,
      observed: {
        skills: new Map([["Docker", makeObs("Docker", 100)]]),
        areas: new Map([
          [
            "DevOps & Cloud",
            makeObs("DevOps & Cloud", 100, { coJobTitles: ["DevOps Engineer"] }),
          ],
        ]),
        jobTitles: new Map([
          [
            "DevOps Engineer",
            makeObs("DevOps Engineer", 100, { coAreas: ["DevOps & Cloud"] }),
          ],
        ]),
        categories: new Map(),
        hasStatusLive: true,
      },
      options: { skipDuplicates: true, createMissingSkills: true },
      adminRole: "ADMIN_FULL",
      adminUserId: "adm-1",
    });

    expect(plan.isAllAutomatic).toBe(true);
    const areaItem = plan.items.find((i) => i.entityKind === "AREA");
    expect(areaItem?.resolutionStatus).toBe("SAME_WORDS");
    expect(areaItem?.targetId).toBe("area-cd");
  });

  it("flags NEW job title under GENERAL area as NEEDS_DECISION instead of failing", () => {
    const plan = buildSmartImportPlan({
      snapshot: SAMPLE_SNAPSHOT,
      observed: {
        skills: new Map([["Go", makeObs("Go", 5)]]),
        areas: new Map([["Aptitude", makeObs("Aptitude", 5)]]),
        jobTitles: new Map([
          ["New Role", makeObs("New Role", 5, { coAreas: ["Aptitude"] })],
        ]),
        categories: new Map(),
        hasStatusLive: false,
      },
      options: { skipDuplicates: true, createMissingSkills: true },
      adminRole: "ADMIN_FULL",
      adminUserId: "adm-1",
    });

    expect(plan.needsDecisionCount).toBe(1);
    const jtItem = plan.items.find((i) => i.entityKind === "JOB_TITLE");
    expect(jtItem?.needsDecisionKind).toBe("GENERAL_AREA_FOR_NEW_JOB_TITLE");
  });

  it("prevents CODING flow for unsupported languages and blocks ADD_ONLY linking to LIVE job title", () => {
    const plan = buildSmartImportPlan({
      snapshot: SAMPLE_SNAPSHOT,
      observed: {
        skills: new Map([["Go", makeObs("Go", 5)]]),
        areas: new Map([["Software Development", makeObs("Software Development", 5)]]),
        jobTitles: new Map([
          [
            "Go Architect",
            makeObs("Go Architect", 5, {
              coAreas: ["Software Development"],
              coSkills: ["Go"],
              coAssessmentTypes: ["Coding"],
            }),
          ],
          ["Backend Developer", makeObs("Backend Developer", 5)],
        ]),
        categories: new Map(),
        hasStatusLive: false,
      },
      options: { skipDuplicates: true, createMissingSkills: true },
      adminRole: "ADMIN_ADD_ONLY",
      adminUserId: "adm-add",
    });

    const newJt = plan.items.find(
      (i) => i.entityKind === "JOB_TITLE" && i.rawName === "Go Architect"
    );
    expect(newJt?.assessmentFlow).toBe("BASIC_SKILLS_MCQ");
    expect(plan.canLinkSkillsToSelectedJobTitles).toBe(false);
    expect(plan.linkSkillsToJobTitles).toBe(false);
  });

  it("enforces entity creation caps", () => {
    const skills = new Map<string, ObservedTagUsage>();
    for (let i = 1; i <= 22; i++) {
      skills.set(`UniqueSkill${i}`, makeObs(`UniqueSkill${i}`, 1));
    }
    const plan = buildSmartImportPlan({
      snapshot: SAMPLE_SNAPSHOT,
      observed: {
        skills,
        areas: new Map(),
        jobTitles: new Map(),
        categories: new Map(),
        hasStatusLive: false,
      },
      options: { skipDuplicates: true, createMissingSkills: true },
      adminRole: "ADMIN_FULL",
      adminUserId: "adm-1",
      caps: { skills: 20, jobTitles: 10, areas: 5, categories: 1 },
    });

    const capped = plan.items.filter((i) => i.needsDecisionKind === "CAP_EXCEEDED");
    expect(capped).toHaveLength(2);
  });
});

describe("MCQ Options Case-Sensitive Uniqueness & Blank Rows", () => {
  it("allows options differing only by case and flags hasCaseOnlyOptionDuplicates warning", () => {
    const opts = [
      { optionKey: "A" as const, text: "func getUser()", isCorrect: true },
      { optionKey: "B" as const, text: "func GetUser()", isCorrect: false },
      { optionKey: "C" as const, text: "func fetchUser()", isCorrect: false },
      { optionKey: "D" as const, text: "func loadUser()", isCorrect: false },
    ];
    const res = CreateMcqQuestionSchema.safeParse({
      kind: "MCQ",
      questionText: "Which exported Go function signature is visible outside its package?",
      difficulty: "EASY",
      explanation: null,
      options: opts,
      skillIds: ["sk-go"],
      areaIds: [],
      jobTitleIds: [],
      origin: "MANUAL",
    });
    expect(res.success).toBe(true);
    expect(hasCaseOnlyOptionDuplicates(opts)).toBe(true);
  });

  it("rejects exact duplicate options after trimming and collapsing whitespace", () => {
    const res = CreateMcqQuestionSchema.safeParse({
      kind: "MCQ",
      questionText: "Which option is identical after whitespace collapse?",
      difficulty: "EASY",
      explanation: null,
      options: [
        { optionKey: "A", text: "func   getUser()", isCorrect: true },
        { optionKey: "B", text: "func getUser()", isCorrect: false },
        { optionKey: "C", text: "func fetchUser()", isCorrect: false },
        { optionKey: "D", text: "func loadUser()", isCorrect: false },
      ],
      skillIds: ["sk-go"],
      areaIds: [],
      jobTitleIds: [],
      origin: "MANUAL",
    });
    expect(res.success).toBe(false);
  });

  it("skips blank and whitespace-only rows silently in CSV parser", () => {
    const csv =
      "Question,OptionA,OptionB,OptionC,OptionD,Answer,Difficulty,SkillTags\n" +
      "   , , , , , , , \n" +
      '"What is a goroutine in Go?",Lightweight thread,OS process,Kernel lock,Heap frame,A,Easy,Go\n' +
      "\n";
    const parsed = parseCsvBuffer(Buffer.from(csv, "utf8"), 500);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].rowNumber).toBe(3);
  });
});
